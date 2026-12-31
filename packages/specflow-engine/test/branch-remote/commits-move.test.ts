// The commits of local main moved to a new branch in real repositories: what stops it, and what is left
// and finished when it stops in the middle.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { admitWorkspaceExecution } from '../../src/execution';
import {
  moveCommitsToBranch,
  previewCommitsMove,
  pullIntegrationBranch,
  resumeCommitsMove,
  type CommitsMoveRequest,
} from '../../src/specs/branch-remote';
import { discoverSpecifications } from '../../src/specs/discovery';
import {
  bootstrapProjectHome,
  closeSpecification,
  createSpecificationForTesting,
  installDefinitionsForTesting,
} from '../../src/testing';

type Step =
  | 'keepCommit'
  | 'containsCommit'
  | 'resolve refs/heads/main'
  | 'awaitedGitRefLocks'
  | 'moveCheckedOutBranch';

/** What happens right before a step in the repository of this path: a throw is a stop of SpecFlow. */
const before = vi.hoisted(() => new Map<string, () => unknown>());
const stepIn = vi.hoisted(() => (step: string, root: string) => {
  const action = before.get(`${step} ${root}`);
  before.delete(`${step} ${root}`);

  return action?.();
});

vi.mock('../../src/version-control/git/checked-out-branch', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../src/version-control/git/checked-out-branch')>();

  return {
    ...original,
    moveCheckedOutBranch: async (move: Parameters<typeof original.moveCheckedOutBranch>[0]) => {
      await stepIn('moveCheckedOutBranch', move.root);

      return original.moveCheckedOutBranch(move);
    },
  };
});
vi.mock('../../src/version-control/git/ref-locks', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/version-control/git/ref-locks')>();

  return {
    ...original,
    awaitGitRefLocks: async (...args: Parameters<typeof original.awaitGitRefLocks>) => {
      await original.awaitGitRefLocks(...args);
      await stepIn('awaitedGitRefLocks', args[0]);
    },
    retryOnGitLockContention: ((attempt, options) =>
      original.retryOnGitLockContention(attempt, {
        ...options,
        timeoutMs: 300,
      })) as typeof original.retryOnGitLockContention,
  };
});
vi.mock('../../src/specs/branch-update', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/specs/branch-update')>();

  return {
    ...original,
    keepCommit: async (...args: Parameters<typeof original.keepCommit>) => {
      await stepIn('keepCommit', args[0]);

      return original.keepCommit(...args);
    },
    containsCommit: async (...args: Parameters<typeof original.containsCommit>) => {
      await stepIn('containsCommit', args[0]);

      return original.containsCommit(...args);
    },
    resolveCommit: async (...args: Parameters<typeof original.resolveCommit>) => {
      await stepIn(`resolve ${args[1]}`, args[0]);

      return original.resolveCommit(...args);
    },
  };
});

let directory: string;
/** The remote of a project, copied for every test. */
let remote: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

async function commit(root: string, path: string, content = `${path}\n`): Promise<string> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '--force', '--', path);
  git(root, 'commit', '-q', '-m', `docs(readme): change ${path}`);

  return git(root, 'rev-parse', 'HEAD');
}

function clone(bare: string, root: string): string {
  const settings = ['core.autocrlf=false', 'user.name=Test', 'user.email=test@example.org'];
  git(directory, 'clone', '-q', ...settings.flatMap((setting) => ['-c', setting]), bare, root);

  return root;
}

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-commits-move-')));
  remote = join(directory, 'origin.git');
  git(directory, 'init', '-q', '--bare', '-b', 'main', remote);
  const first = clone(remote, join(directory, 'first'));
  git(first, 'checkout', '-q', '-B', 'main');
  await commit(first, '.gitignore', '.nevo/local/\nlocal.env\n');
  await commit(
    first,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(first, 'push', '-q', 'origin', 'main');
}, 60_000);

afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

/**
 * A project whose local main has two commits of its own, and whose remote has one that it has not.
 * `definitions`: both have the ones the project works by.
 */
async function open({ definitions = false } = {}) {
  const sandbox = await mkdtemp(join(directory, 'case-'));
  const bare = join(sandbox, 'origin.git');
  await cp(remote, bare, { recursive: true });
  const work = clone(bare, join(sandbox, 'work'));
  const colleague = clone(bare, join(sandbox, 'colleague'));
  const engine = await bootstrapProjectHome(work);
  if (definitions) {
    await installDefinitionsForTesting(engine);
    git(work, 'push', '-q', 'origin', 'main');
    git(colleague, 'pull', '-q', '--ff-only');
  }

  await commit(work, 'one.txt');
  const from = await commit(work, 'two.txt');
  const publish = async (path: string, content?: string) => {
    const head = await commit(colleague, path, content);
    git(colleague, 'push', '-q', 'origin', 'main');
    git(work, 'fetch', '-q', 'origin');

    return head;
  };

  const to = await publish('theirs.txt');
  const seen: CommitsMoveRequest = { branch: 'main', head: from, target: to, name: 'docs/mine' };

  return {
    engine,
    bare,
    work,
    colleague,
    linked: join(sandbox, 'linked'),
    from,
    to,
    publish,
    move: (request: Partial<CommitsMoveRequest> = {}) =>
      moveCommitsToBranch(engine, { ...seen, ...request }),
    preview: () => previewCommitsMove(engine),
    resume: () => resumeCommitsMove(engine),
    heads: () => git(work, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'),
    kept: () => git(work, 'for-each-ref', '--format=%(objectname)', 'refs/nevo/main-before'),
  };
}

type Project = Awaited<ReturnType<typeof open>>;

const stop = () => Promise.reject(new Error('SpecFlow was stopped'));
const at = (step: Step, root: string, action: () => unknown) =>
  before.set(`${step} ${root}`, action);
/** A lock that a Git command left when it was stopped a minute ago. */
async function leaveLock(root: string, file: string): Promise<string> {
  const lock = join(root, '.git', file);
  const at = new Date(Date.now() - 60_000);
  await mkdir(dirname(lock), { recursive: true });
  await writeFile(lock, '');
  await utimes(lock, at, at);

  return lock;
}

/** The branch, the commit and the uncommitted files of a checkout. */
const stateOf = (root: string) => [
  git(root, 'rev-parse', '--abbrev-ref', 'HEAD'),
  git(root, 'rev-parse', 'HEAD'),
  git(root, 'status', '--porcelain'),
];

describe.concurrent('the commits of local main', { timeout: 60_000 }, () => {
  it('go to a new branch, and main to the commit of the remote', async () => {
    const { work, from, to, move, preview, heads, kept } = await open();
    await writeFile(join(work, 'local.env'), 'mine\n');

    const shown = await preview();
    expect(shown).toMatchObject({
      branch: 'main',
      head: from,
      target: { ref: 'origin/main', head: to },
      ahead: 2,
      behind: 1,
      name: 'docs/change-two-txt',
    });
    expect(shown.commits.map(({ subject }) => subject)).toEqual([
      'docs(readme): change two.txt',
      'docs(readme): change one.txt',
    ]);
    expect(shown).not.toHaveProperty('obstacle');
    expect(shown).not.toHaveProperty('interrupted');

    const moved = { moved: true, branch: 'main', name: 'docs/mine', from, to };
    expect(await move()).toEqual(moved);
    expect(stateOf(work)).toEqual(['main', to, '']);
    expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
    expect(kept()).toBe(from);
    expect(await readFile(join(work, 'local.env'), 'utf8')).toBe('mine\n');

    // The answer was lost, and the person asks again.
    expect(await move()).toEqual(moved);
    expect(await preview()).toMatchObject({ ahead: 0, obstacle: { reason: 'nothing-to-move' } });
    expect(await move({ head: to, name: 'docs/none' })).toEqual({
      moved: false,
      obstacle: { reason: 'nothing-to-move' },
    });
  });

  it('go when main is in a locked worktree SpecFlow does not know, and when it is in none', async () => {
    const project = await open();
    const { work, linked, from, to, move, heads } = project;
    elsewhere(project);
    const main = stateOf(work);
    git(work, 'worktree', 'lock', linked);

    expect(await move()).toMatchObject({ moved: true });
    expect(stateOf(linked)).toEqual(['main', to, '']);
    expect(stateOf(work)).toEqual(main);

    git(work, 'worktree', 'unlock', linked);
    git(work, 'worktree', 'remove', linked);
    git(work, 'branch', '-f', 'main', from);
    expect(await move({ name: 'docs/again' })).toMatchObject({ moved: true });
    expect(heads()).toBe(`docs/again ${from}\ndocs/mine ${from}\nfeature ${from}\nmain ${to}`);
    expect(stateOf(work)).toEqual(main);
  });
});

/** Main and `conflicting` change the same file, and a rebase of main in `root` stops there. */
async function stopRebase(root: string): Promise<void> {
  git(root, 'checkout', '-q', '-b', 'conflicting', 'main~1');
  await commit(root, 'two.txt', 'theirs\n');
  git(root, 'checkout', '-q', 'main');
  expect(() => git(root, 'rebase', '-q', 'conflicting')).toThrow();
}

const elsewhere = ({ work, linked }: Project) => {
  git(work, 'checkout', '-q', '-b', 'feature');
  git(work, 'worktree', 'add', '-q', linked, 'main');
};

describe.concurrent('a refusal changes nothing', { timeout: 60_000 }, () => {
  it.each<[string, object, (project: Project) => unknown, { inPreview?: boolean; name?: string }?]>(
    [
      [
        'files are not committed',
        { reason: 'dirty', paths: ['one.txt', 'new.txt'] },
        async ({ work }) => {
          await writeFile(join(work, 'one.txt'), 'changed\n');
          await writeFile(join(work, 'new.txt'), 'mine\n');
        },
      ],
      [
        'an ignored file is in the way',
        { reason: 'ignored-file-in-the-way', paths: ['local.env'], count: 1 },
        ({ work }) => writeFile(join(work, 'local.env'), 'mine\n'),
        { inPreview: false },
      ],
      [
        'a rebase of main is not finished',
        { reason: 'unfinished-operation' },
        ({ work }) => stopRebase(work),
      ],
      [
        'a rebase of main in another worktree is not finished',
        { reason: 'unfinished-operation' },
        async (project) => {
          elsewhere(project);
          await stopRebase(project.linked);
        },
      ],
      [
        'a bisect is not finished',
        { reason: 'unfinished-operation' },
        ({ work }) => git(work, 'bisect', 'start', 'main', 'main~2'),
      ],
      [
        'the folder of the worktree of main is gone, and Git keeps it',
        { reason: 'checkout-unavailable', cause: 'locked' },
        async (project) => {
          elsewhere(project);
          git(project.work, 'worktree', 'lock', project.linked);
          await rm(project.linked, { recursive: true });
        },
      ],
      [
        'the folder of the worktree of main is gone',
        { reason: 'checkout-unavailable', cause: 'missing' },
        async (project) => {
          elsewhere(project);
          await rm(project.linked, { recursive: true });
        },
      ],
      [
        'another Git command works in the main folder',
        { reason: 'busy' },
        ({ work }) => writeFile(join(work, '.git/index.lock'), ''),
      ],
      [
        'Git left the lock of the index',
        { reason: 'git-lock', file: 'index.lock' },
        ({ work }) => leaveLock(work, 'index.lock'),
      ],
      [
        'Git left the lock of the new branch',
        { reason: 'git-lock', file: 'refs/heads/docs/mine.lock' },
        ({ work }) => leaveLock(work, 'refs/heads/docs/mine.lock'),
        { inPreview: false },
      ],
      [
        'Git left the lock of the index of another worktree',
        { reason: 'git-lock', file: 'worktrees/linked/index.lock' },
        (project) => {
          elsewhere(project);

          return leaveLock(project.work, 'worktrees/linked/index.lock');
        },
      ],
      [
        'Git left the lock of the refs',
        { reason: 'git-lock', file: 'packed-refs.lock' },
        ({ work }) => leaveLock(work, 'packed-refs.lock'),
      ],
      [
        'an agent works in the main folder',
        { reason: 'busy' },
        async ({ engine }) => {
          const { workspaces } = await engine.readRegistry();
          const { workspaceId } = workspaces.find(({ kind }) => kind === 'primary')!;
          await admitWorkspaceExecution(
            engine,
            { operationId: randomUUID(), ownerId: 'session-1', binding: 'b'.repeat(64) },
            { workspaceId },
          );
        },
      ],
      [
        'the name is taken here',
        { reason: 'name-taken', where: 'local' },
        ({ work }) => git(work, 'branch', 'Docs/Mine', 'main~1'),
        { inPreview: false },
      ],
      [
        'the name is taken on the remote',
        { reason: 'name-taken', where: 'remote' },
        // Only a fetch can bring it.
        ({ colleague }) => git(colleague, 'push', '-q', 'origin', 'main:docs/mine/other'),
        { inPreview: false },
      ],
      [
        'the name is not one of a branch',
        { reason: 'name-refused' },
        () => undefined,
        { inPreview: false, name: 'docs/mine.lock' },
      ],
      [
        'the name is not one Git can be asked about',
        { reason: 'name-refused' },
        () => undefined,
        { inPreview: false, name: 'docs/mi\0ne' },
      ],
      [
        'the folder of the name is there in other letter case',
        { reason: 'name-taken', where: 'local' },
        ({ work }) => git(work, 'branch', 'Docs/other', 'main~1'),
        { inPreview: false },
      ],
      [
        'another Git process holds main, which is checked out nowhere',
        { reason: 'busy' },
        ({ work }) => {
          git(work, 'checkout', '-q', '-b', 'feature');
          at('awaitedGitRefLocks', work, () =>
            writeFile(join(work, '.git/refs/heads/main.lock'), ''),
          );
        },
        { inPreview: false },
      ],
      [
        'main got a commit since it was shown',
        { reason: 'changed-meanwhile' },
        ({ work }) => commit(work, 'three.txt'),
        { inPreview: false },
      ],
      [
        'the remote has another commit than the one shown',
        { reason: 'changed-meanwhile' },
        async ({ colleague }) => {
          await commit(colleague, 'later.txt');
          git(colleague, 'push', '-q', 'origin', 'main');
        },
        { inPreview: false },
      ],
      [
        'there is no remote',
        { reason: 'not-on-remote' },
        ({ work }) => git(work, 'remote', 'remove', 'origin'),
      ],
    ],
  )('when %s', async (_name, obstacle, prepare, { inPreview = true, name } = {}) => {
    const project = await open();
    const { work, move, preview, resume, heads, publish } = project;
    const { target } =
      _name === 'an ignored file is in the way'
        ? { target: await publish('local.env', 'theirs\n') }
        : { target: project.to };
    await prepare(project);
    const was = [heads(), ...stateOf(work)];

    if (inPreview) {
      expect((await preview()).obstacle).toEqual(obstacle);
    } else {
      expect(await preview()).not.toHaveProperty('obstacle');
    }

    expect(await move({ target, ...(name !== undefined ? { name } : {}) })).toEqual({
      moved: false,
      obstacle,
    });
    expect([heads(), ...stateOf(work)]).toEqual(was);
    expect(await resume()).toBeUndefined();
  });

  it.each([
    ['no section for the Runtime', 'git:\n  enabled: true\n  integrationTargetBranch: main\n'],
    ['no Git', 'runtime: {}\n'],
    ['Git off', 'runtime: {}\ngit:\n  enabled: false\n  integrationTargetBranch: main\n'],
    ['no integration branch', 'runtime: {}\ngit:\n  enabled: true\n'],
    ['another one', 'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: develop\n'],
    ['Git settings that are not valid', 'runtime: {}\ngit: 1\n'],
  ])('when the configuration of the remote has %s', async (_name, theirs) => {
    const { work, from, publish, move, preview, heads } = await open();
    const target = await publish('.nevo/config.yaml', theirs);
    const was = [heads(), ...stateOf(work)];

    const obstacle = { reason: 'no-configuration-there' };
    expect((await preview()).obstacle).toEqual(obstacle);
    expect(await move({ target })).toEqual({ moved: false, obstacle });
    expect([heads(), ...stateOf(work)]).toEqual(was);
    expect(was[2]).toBe(from);
  });

  it('when they install the definitions the project works by', async () => {
    const { work, publish, move, preview, heads } = await open();
    const file = '.nevo/definitions/workflow/task.yaml';
    const head = await commit(work, file, 'id: task\n');
    const was = [heads(), ...stateOf(work)];

    const obstacle = { reason: 'no-configuration-there' };
    expect((await preview()).obstacle).toEqual(obstacle);
    expect(await move({ head })).toEqual({ moved: false, obstacle });
    expect([heads(), ...stateOf(work)]).toEqual(was);

    // Older ones there are enough: it is a change of them as any other.
    await publish(file, 'id: older\n');
    expect(await preview()).not.toHaveProperty('obstacle');
  });
});

// One after another: each starts hundreds of Git processes, and together they starved the reads of a CI runner.
describe('commits with a Specification', { timeout: 120_000 }, () => {
  async function specify({ engine, work }: Project, isInMain: boolean) {
    const { primaryWorkspaceId: workspaceId } = await engine.readRegistry();
    const { specId, workspaceRoot } = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: 'A page',
      created: '2026-10-18',
      archetype: { id: 'minimal', version: 1 },
      target: isInMain
        ? { kind: 'existing', workspaceId }
        : { kind: 'new-worktree', baseRef: 'HEAD' },
    });

    return { specId, workspaceRoot, head: () => git(work, 'rev-parse', 'main') };
  }

  /** Where the Specification is worked on, and whether it is active there. */
  const found = async ({ engine }: Project) =>
    (await discoverSpecifications(engine)).map((entry) =>
      entry.status === 'available'
        ? [entry.workspaceRoot, entry.specification.location]
        : [entry.status],
    );

  it('stay while it is worked on in the main folder, which can go to the new branch by hand', async () => {
    const project = await open({ definitions: true });
    const { work, move, preview } = project;
    const { head } = await specify(project, true);
    const obstacle = { reason: 'active-specifications', count: 1 };
    expect((await preview()).obstacle).toEqual(obstacle);
    expect(await move({ head: head() })).toEqual({ moved: false, obstacle });

    git(work, 'checkout', '-q', '-b', 'docs/by-hand');
    git(work, 'branch', '-q', '-f', 'main', 'origin/main');
    expect(await found(project)).toEqual([[work, 'active']]);
    expect((await preview()).obstacle).toEqual({ reason: 'nothing-to-move' });
  });

  it('go when it has a worktree of its own', async () => {
    const project = await open({ definitions: true });
    const { work, move, preview } = project;
    const { workspaceRoot, head } = await specify(project, false);
    git(work, 'merge', '-q', '--ff-only', git(workspaceRoot, 'branch', '--show-current'));

    const shown = await preview();
    expect(shown).not.toHaveProperty('obstacle');
    expect(shown).not.toHaveProperty('activeAgain');
    expect(await move({ head: head() })).toMatchObject({ moved: true });
    expect(await found(project)).toEqual([[workspaceRoot, 'active']]);
  });

  it('stay while main is in its worktree and SpecFlow cannot read a manifest there', async () => {
    const project = await open({ definitions: true });
    const { work, move, preview, heads } = project;
    const { workspaceRoot, head } = await specify(project, false);
    git(work, 'merge', '-q', '--ff-only', git(workspaceRoot, 'branch', '--show-current'));
    git(work, 'checkout', '-q', '-b', 'docs/other');
    git(workspaceRoot, 'checkout', '-q', 'main');
    await mkdir(join(workspaceRoot, 'specs/active/left-behind'));
    const was = [heads(), ...stateOf(workspaceRoot)];

    const invalid = { code: 'SPEC_SOURCE_INVALID' };
    await expect(preview()).rejects.toMatchObject(invalid);
    await expect(move({ head: head() })).rejects.toMatchObject(invalid);
    expect([heads(), ...stateOf(workspaceRoot)]).toEqual(was);
  });

  it('stay when they create and archive it, and nothing else has it', async () => {
    const project = await open({ definitions: true });
    const { engine, work, move, preview, heads, resume } = project;
    const { specId, head } = await specify(project, true);
    await closeSpecification(engine, { operationId: randomUUID(), specId });
    const was = [heads(), ...stateOf(work)];

    const obstacle = { reason: 'archived-specifications', count: 1 };
    expect((await preview()).obstacle).toEqual(obstacle);
    expect(await move({ head: head() })).toEqual({ moved: false, obstacle });
    expect([heads(), ...stateOf(work)]).toEqual(was);
    expect(await resume()).toBeUndefined();

    git(work, 'checkout', '-q', '-b', 'docs/by-hand');
    git(work, 'branch', '-q', '-f', 'main', 'origin/main');
    expect(await found(project)).toEqual([[work, 'archive']]);
  });

  it('go when they archive it, and it is active until they are merged', async () => {
    const project = await open({ definitions: true });
    const { engine, bare, work, colleague, move, preview } = project;
    const { specId, head } = await specify(project, true);
    git(work, 'merge', '-q', '--no-edit', 'origin/main');
    git(work, 'push', '-q', 'origin', 'main');
    const to = head();
    await closeSpecification(engine, { operationId: randomUUID(), specId });

    const shown = await preview();
    expect(shown).toMatchObject({ ahead: 1, activeAgain: 1 });
    expect(shown).not.toHaveProperty('obstacle');
    expect(await move({ head: head(), target: to })).toMatchObject({ moved: true });
    expect(await found(project)).toEqual([[work, 'active']]);

    git(work, 'push', '-q', 'origin', 'docs/mine');
    git(colleague, 'pull', '-q', '--ff-only', bare, 'docs/mine');
    git(colleague, 'push', '-q', 'origin', 'main');
    expect((await pullIntegrationBranch(engine, { branch: 'main' })).result).toMatchObject({
      moved: true,
    });
    expect(await found(project)).toEqual([[work, 'archive']]);
  });
});

describe('a move that stops in the middle', { timeout: 60_000 }, () => {
  /** Leaves the files on the commit of the remote, on no branch. */
  const moveFiles = ({ work, to }: Project) => git(work, 'checkout', '-q', '--detach', to);

  it.each<[string, Step, (project: Project) => unknown, string[]]>([
    ['after the new branch', 'keepCommit', stop, ['main', 'from', '']],
    ['after the kept ref', 'moveCheckedOutBranch', stop, ['main', 'from', '']],
    [
      'after the files',
      'moveCheckedOutBranch',
      (project) => {
        moveFiles(project);

        return stop();
      },
      ['HEAD', 'to', ''],
    ],
    [
      'after main',
      'moveCheckedOutBranch',
      (project) => {
        moveFiles(project);
        git(project.work, 'update-ref', 'refs/heads/main', project.to);

        return stop();
      },
      ['HEAD', 'to', ''],
    ],
    [
      'after HEAD',
      'moveCheckedOutBranch',
      (project) => {
        moveFiles(project);
        git(project.work, 'update-ref', 'refs/heads/main', project.to);
        git(project.work, 'checkout', '-q', 'main');

        return stop();
      },
      ['main', 'to', ''],
    ],
  ])('%s has every commit on a branch, and is finished', async (_name, step, action, left) => {
    const project = await open();
    const { work, from, to, move, preview, resume, heads } = project;
    const stopped = async () => {
      at(step, work, () => action(project));
      await expect(move()).rejects.toThrow('SpecFlow was stopped');
      const [branch, head, files] = left;
      expect(stateOf(work)).toEqual([branch, head === 'from' ? from : to, files]);
      expect(git(work, 'rev-parse', 'docs/mine')).toBe(from);
      expect(await preview()).toMatchObject({
        interrupted: true,
        name: 'docs/mine',
        head: from,
        target: { head: to },
        ahead: 2,
      });
    };

    await stopped();
    expect(await resume()).toEqual({ moved: true, branch: 'main', name: 'docs/mine', from, to });
    expect(stateOf(work)).toEqual(['main', to, '']);
    expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
    expect(await resume()).toBeUndefined();

    // The same request does it as well.
    git(work, 'branch', '-D', 'docs/mine');
    git(work, 'reset', '-q', '--hard', from);
    await stopped();
    expect(await move()).toMatchObject({ moved: true });
    expect(stateOf(work)).toEqual(['main', to, '']);
    expect(await preview()).not.toHaveProperty('interrupted');
  });

  it('is finished when only its record was made', async () => {
    const { work, from, to, move, resume, heads } = await open();
    at('keepCommit', work, () => {
      git(work, 'branch', '-D', 'docs/mine');

      return stop();
    });
    await expect(move()).rejects.toThrow('SpecFlow was stopped');
    expect(heads()).toBe(`main ${from}`);

    expect(await resume()).toMatchObject({ moved: true });
    expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
  });

  const deleteNew = ({ work }: Project) => git(work, 'branch', '-D', 'docs/mine');
  const finish = {
    'the next start': ({ resume }: Project) => resume(),
    'the same request': ({ move }: Project) => move(),
  };

  describe.each(Object.keys(finish) as (keyof typeof finish)[])('at %s', (by) => {
    it.each<[string, Step, (project: Project) => unknown]>([
      [
        'its record was made and the person went to the commit of the remote',
        'keepCommit',
        (project) => {
          deleteNew(project);
          moveFiles(project);
        },
      ],
      [
        'the files moved and the new branch was deleted',
        'moveCheckedOutBranch',
        (project) => {
          moveFiles(project);
          deleteNew(project);
        },
      ],
      [
        'main moved and the new branch was deleted',
        'moveCheckedOutBranch',
        (project) => {
          moveFiles(project);
          git(project.work, 'update-ref', 'refs/heads/main', project.to);
          deleteNew(project);
        },
      ],
    ])('makes the new branch again when %s', async (_name, step, action) => {
      const project = await open();
      const { work, from, to, move, heads, kept } = project;
      at(step, work, () => {
        action(project);

        return stop();
      });
      await expect(move()).rejects.toThrow('SpecFlow was stopped');
      expect(git(work, 'branch', '--contains', from)).not.toContain('docs/mine');

      expect(await finish[by](project)).toMatchObject({ moved: true, name: 'docs/mine' });
      expect(git(work, 'branch', '--contains', from)).toBe('docs/mine');
      expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(kept()).toBe(from);
    });

    it('leaves main while the new branch cannot be made again', async () => {
      const project = await open();
      const { work, from, to, move, preview } = project;
      at('moveCheckedOutBranch', work, () => {
        moveFiles(project);
        git(work, 'branch', '-f', 'docs/mine', to);

        return stop();
      });
      await expect(move()).rejects.toThrow('SpecFlow was stopped');

      const obstacle = { reason: 'name-taken', where: 'local' };
      expect(await finish[by](project)).toEqual({ moved: false, obstacle });
      expect(git(work, 'branch', '--contains', from)).toBe('main');
      expect(await preview()).toMatchObject({ interrupted: true });

      deleteNew(project);
      expect(await finish[by](project)).toMatchObject({ moved: true });
      expect(git(work, 'branch', '--contains', from)).toBe('docs/mine');
    });

    it('does nothing with other settings of Git', async () => {
      const project = await open();
      const { work, from, to, move, preview, heads } = project;
      at('moveCheckedOutBranch', work, () => {
        moveFiles(project);

        return stop();
      });
      await expect(move()).rejects.toThrow('SpecFlow was stopped');
      const config = join(work, '.nevo/config.yaml');
      const settings = await readFile(config, 'utf8');
      const left = [`docs/mine ${from}\nmain ${from}`, 'HEAD', to];
      const now = () => [heads(), ...stateOf(work).slice(0, 2)];

      await writeFile(config, settings.replace('enabled: true', 'enabled: false'));
      await expect(finish[by](project)).rejects.toMatchObject({ code: 'BRANCH_UPDATE_GIT_OFF' });
      expect(now()).toEqual(left);

      await writeFile(config, settings.replace('Branch: main', 'Branch: develop'));
      const obstacle = { reason: 'changed-meanwhile' };
      expect(await finish[by](project)).toEqual({ moved: false, obstacle });
      expect(await move({ branch: 'develop' })).toEqual({ moved: false, obstacle });
      expect(await preview()).toMatchObject({ interrupted: true, branch: 'main', obstacle });
      expect(now()).toEqual(left);

      await writeFile(config, settings);
      expect(await finish[by](project)).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
    });
  });

  it('is forgotten for a move from another integration branch when it has touched nothing', async () => {
    const project = await open();
    const { work, colleague, from, move, preview, heads } = project;
    at('moveCheckedOutBranch', work, stop);
    await expect(move()).rejects.toThrow('SpecFlow was stopped');

    // The project goes on with `develop`, on the remote as well.
    const settings = await readFile(join(work, '.nevo/config.yaml'), 'utf8');
    const config = settings.replace('Branch: main', 'Branch: develop');
    git(colleague, 'checkout', '-q', '-b', 'develop');
    const target = await commit(colleague, '.nevo/config.yaml', config);
    git(colleague, 'push', '-q', 'origin', 'develop');
    git(work, 'fetch', '-q', 'origin');
    git(work, 'checkout', '-q', '-b', 'develop', 'origin/develop');
    const head = await commit(work, 'ours.txt');

    // Not while the Git command of the first move can still go on.
    const lock = await leaveLock(work, 'index.lock');
    const request = { branch: 'develop', head, target, name: 'docs/ours' };
    const obstacle = { reason: 'git-lock', file: 'index.lock' };
    expect(await preview()).toMatchObject({ branch: 'main', interrupted: true, obstacle });
    expect(await move(request)).toEqual({ moved: false, obstacle });
    await rm(lock);

    const shown = await preview();
    expect(shown).toMatchObject({ branch: 'develop', head, ahead: 1 });
    expect(shown).not.toHaveProperty('interrupted');
    expect(shown).not.toHaveProperty('obstacle');
    // One for the old branch still changes nothing.
    expect(await move()).toEqual({ moved: false, obstacle: { reason: 'changed-meanwhile' } });
    expect(heads()).toContain(`docs/mine ${from}`);

    expect(await move(request)).toMatchObject({ moved: true });
    expect(heads()).toBe(`develop ${target}\ndocs/ours ${head}\nmain ${from}`);
  });

  it('gives way to another name when Git does not know the worktree any more', async () => {
    const project = await open();
    const { work, linked, from, to, move, preview, resume, heads } = project;
    elsewhere(project);
    at('moveCheckedOutBranch', linked, stop);
    await expect(move()).rejects.toThrow('SpecFlow was stopped');
    // Its folder stays, with a `.git` that leads nowhere.
    await rm(join(work, '.git/worktrees/linked'), { recursive: true });

    expect(await preview()).toMatchObject({ interrupted: true, name: 'docs/mine' });
    expect(await move({ name: 'docs/other' })).toMatchObject({ moved: true });
    expect(heads()).toBe(`docs/other ${from}\nfeature ${from}\nmain ${to}`);
    expect(await resume()).toBeUndefined();
  });

  describe('while its Git command goes on', () => {
    /** SpecFlow was stopped, and Git has not moved a file yet. `end`: Git comes to its end. */
    async function outlived() {
      const project = await open();
      const { work, from, to, move } = project;
      at('moveCheckedOutBranch', work, stop);
      await expect(move()).rejects.toThrow('SpecFlow was stopped');

      return {
        ...project,
        begun: `docs/mine ${from}\nmain ${from}`,
        done: `docs/mine ${from}\nmain ${to}`,
        end: () => git(work, 'checkout', '-q', '--detach', to),
      };
    }

    it.each([
      ['a slow one', leaveLock, { reason: 'git-lock', file: 'index.lock' }],
      [
        'one that just began',
        (root: string, file: string) => writeFile(join(root, '.git', file), ''),
        { reason: 'busy' },
      ],
    ])('stays on record and is finished after %s', async (_, lock, obstacle) => {
      const { work, to, move, preview, heads, begun, done, end } = await outlived();
      await lock(work, 'index.lock');

      const refused = { moved: false, obstacle };
      expect(await move()).toEqual(refused);
      expect(await move()).toEqual(refused);
      expect(await move({ name: 'docs/other' })).toEqual(refused);
      expect(heads()).toBe(begun);
      expect(await preview()).toMatchObject({ interrupted: true, name: 'docs/mine', obstacle });

      await rm(join(work, '.git/index.lock'));
      end();
      expect(await preview()).toMatchObject({ interrupted: true });
      expect(await move()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(heads()).toBe(done);
    });

    it('names the lock of HEAD that it left after the files', async () => {
      const { work, to, move, preview, done, heads, end } = await outlived();
      end();
      const lock = await leaveLock(work, 'HEAD.lock');

      const obstacle = { reason: 'git-lock', file: 'HEAD.lock' };
      expect(await preview()).toMatchObject({ interrupted: true, obstacle });
      expect(await move()).toEqual({ moved: false, obstacle });

      await rm(lock);
      expect(await move()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(heads()).toBe(done);
    });

    it('stays on record when Git ends while the move is taken back', async () => {
      const { work, from, to, move, preview, heads, done, end } = await outlived();
      const mine = join(work, 'mine.txt');
      await writeFile(mine, 'mine\n');
      at('containsCommit', work, end);

      const obstacle = { reason: 'dirty', paths: ['mine.txt'] };
      expect(await move()).toEqual({ moved: false, obstacle });
      expect(heads()).toBe(`main ${from}`);
      expect(await preview()).toMatchObject({ interrupted: true, name: 'docs/mine' });

      await rm(mine);
      expect(await move()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(heads()).toBe(done);
    });

    it('stays on record when Git ends after the look at the files', async () => {
      const { work, to, move, heads, begun, done, end } = await outlived();
      at('resolve refs/heads/main', work, end);

      expect(await move()).toEqual({ moved: false, obstacle: { reason: 'busy' } });
      expect(heads()).toBe(begun);
      expect(await move()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(heads()).toBe(done);
    });
  });

  describe('while Git moved the files', () => {
    const ours = 'ours\n';
    const theirs = 'theirs\n';

    /** Both sides have changed files, and Git is stopped after some of them, before its index. */
    async function stopped() {
      const project = await open();
      const { work, publish, move, resume, preview } = project;
      const both = ['a.txt', 'b.txt', 'c.txt'];
      for (const path of both) {
        await publish(path, theirs);
      }

      const to = await publish('folder/new.txt', theirs);
      for (const path of both) {
        await commit(work, path, ours);
      }

      const request = { head: git(work, 'rev-parse', 'HEAD'), target: to };
      at('moveCheckedOutBranch', work, async () => {
        await rm(join(work, 'one.txt'));
        await writeFile(join(work, 'a.txt'), theirs);
        // Git deletes a file before it writes the new one.
        await rm(join(work, 'b.txt'));
        await mkdir(join(work, 'folder'));
        await writeFile(join(work, 'folder/new.txt'), theirs);

        return stop();
      });
      await expect(move(request)).rejects.toThrow('SpecFlow was stopped');

      return {
        ...project,
        to,
        from: request.head,
        finish: { start: resume, request: () => move(request) },
        other: () => move({ ...request, name: 'docs/other' }),
        shown: preview,
      };
    }

    it.each(['start', 'request'] as const)('is finished by the next %s', async (by) => {
      const { work, from, to, finish, shown, heads } = await stopped();
      expect(await shown()).toMatchObject({ interrupted: true, name: 'docs/mine' });
      expect(await shown()).not.toHaveProperty('obstacle');

      expect(await finish[by]()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
      expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
      expect(await finish.start()).toBeUndefined();
    });

    it('names only the files of the person, and leaves all of them', async () => {
      const { work, from, to, finish, other, shown, heads } = await stopped();
      await writeFile(join(work, 'a.txt'), 'mine\n');
      await writeFile(join(work, 'mine.txt'), 'mine\n');
      const before = stateOf(work);
      const obstacle = { reason: 'dirty', paths: ['a.txt', 'mine.txt'] };

      expect(await shown()).toMatchObject({ interrupted: true, obstacle });
      expect(await finish.start()).toEqual({ moved: false, obstacle });
      expect(await finish.request()).toEqual({ moved: false, obstacle });
      expect(await other()).toEqual({ moved: false, obstacle: { reason: 'changed-meanwhile' } });
      expect(stateOf(work)).toEqual(before);
      expect(await readFile(join(work, 'a.txt'), 'utf8')).toBe('mine\n');
      expect(heads()).toBe(`docs/mine ${from}\nmain ${from}`);

      await rm(join(work, 'mine.txt'));
      await writeFile(join(work, 'a.txt'), ours);
      expect(await finish.request()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
    });

    it('takes a staged change for the work of a person', async () => {
      const { work, finish } = await stopped();
      await writeFile(join(work, 'a.txt'), 'mine\n');
      git(work, 'add', 'a.txt');
      await writeFile(join(work, 'a.txt'), theirs);

      const obstacle = { reason: 'dirty', paths: ['a.txt'] };
      expect(await finish.request()).toEqual({ moved: false, obstacle });
      expect(git(work, 'show', ':a.txt')).toBe('mine');
    });

    const dirty = { moved: false, obstacle: { reason: 'dirty', paths: ['a.txt'] } };

    it('takes a staged change of the mode alone for the work of a person', async () => {
      const { work, finish } = await stopped();
      git(work, 'add', 'a.txt');
      git(work, 'update-index', '--chmod=+x', 'a.txt');

      expect(await finish.request()).toEqual(dirty);
    });

    // Files have no such mode on Windows.
    it.skipIf(process.platform === 'win32')(
      'takes a change of the mode alone for the work of a person',
      async () => {
        const { work, finish } = await stopped();
        await chmod(join(work, 'a.txt'), 0o755);

        expect(await finish.request()).toEqual(dirty);
      },
    );

    it('waits for its lock to be deleted, and goes on', async () => {
      const { work, to, finish, shown } = await stopped();
      const lock = await leaveLock(work, 'index.lock');
      const obstacle = { reason: 'git-lock', file: 'index.lock' };

      expect(await shown()).toMatchObject({ interrupted: true, obstacle });
      expect(await finish.request()).toEqual({ moved: false, obstacle });
      expect(await shown()).toMatchObject({ interrupted: true, obstacle });

      await rm(lock);
      expect(await finish.request()).toMatchObject({ moved: true });
      expect(stateOf(work)).toEqual(['main', to, '']);
    });
  });

  it('stays on record while Git cannot delete the new branch', async () => {
    const { work, from, move, preview, heads } = await open();
    let lock = '';
    let own = '';
    at('moveCheckedOutBranch', work, async () => {
      own = await commit(work, 'own.txt');
      lock = await leaveLock(work, 'packed-refs.lock');
    });
    const changed = { moved: false, obstacle: { reason: 'changed-meanwhile' } };
    expect(await move()).toEqual(changed);
    expect(heads()).toBe(`docs/mine ${from}\nmain ${own}`);
    expect(await preview()).toMatchObject({
      interrupted: true,
      obstacle: { reason: 'git-lock', file: 'packed-refs.lock' },
    });
    expect(await move({ name: 'docs/other' })).toEqual({
      moved: false,
      obstacle: { reason: 'git-lock', file: 'packed-refs.lock' },
    });

    await rm(lock);
    expect(await move()).toEqual(changed);
    expect(heads()).toBe(`main ${own}`);
    expect(await preview()).not.toHaveProperty('interrupted');
  });

  it('has the commits on a branch when the new one is deleted during the move', async () => {
    const project = await open();
    const { work, from, to, move, heads } = project;
    at('moveCheckedOutBranch', work, () => deleteNew(project));

    expect(await move()).toMatchObject({ moved: true });
    expect(heads()).toBe(`docs/mine ${from}\nmain ${to}`);
  });

  it('is named while something is in its way, and gives way to another name', async () => {
    const { work, from, to, move, preview, resume, heads } = await open();
    at('keepCommit', work, stop);
    await expect(move()).rejects.toThrow();
    await writeFile(join(work, 'new.txt'), 'mine\n');

    const dirty = { reason: 'dirty', paths: ['new.txt'] };
    expect(await resume()).toEqual({ moved: false, obstacle: dirty });
    expect(await preview()).toMatchObject({ interrupted: true, obstacle: dirty });

    await rm(join(work, 'new.txt'));
    expect(await move({ name: 'docs/better' })).toMatchObject({ moved: true });
    expect(heads()).toBe(`docs/better ${from}\nmain ${to}`);
  });

  it('keeps the commits of the new branch and of main that came meanwhile', async () => {
    const { work, from, move, preview, resume } = await open();
    at('moveCheckedOutBranch', work, stop);
    await expect(move()).rejects.toThrow();
    git(work, 'checkout', '-q', 'docs/mine');
    const later = await commit(work, 'later.txt');
    git(work, 'checkout', '-q', 'main');
    const own = await commit(work, 'own.txt');

    expect(await resume()).toEqual({ moved: false, obstacle: { reason: 'changed-meanwhile' } });
    expect(stateOf(work)).toEqual(['main', own, '']);
    expect(git(work, 'rev-parse', 'docs/mine')).toBe(later);
    expect(git(work, 'merge-base', later, own)).toBe(from);
    expect(await preview()).toMatchObject({ ahead: 3, head: own });
    expect(await preview()).not.toHaveProperty('interrupted');
  });

  it('keeps a commit made between the check and the move', async () => {
    const { work, move, heads } = await open();
    let own = '';
    at('moveCheckedOutBranch', work, async () => {
      own = await commit(work, 'own.txt');
    });

    expect(await move()).toEqual({ moved: false, obstacle: { reason: 'changed-meanwhile' } });
    expect(stateOf(work)).toEqual(['main', own, '']);
    expect(heads()).toBe(`main ${own}`);
  });
});
