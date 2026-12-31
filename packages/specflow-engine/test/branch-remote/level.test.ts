// Local main brought to the remote's in real repositories: what is proved, what stops it, and what is
// left when it is interrupted.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { admitWorkspaceExecution } from '../../src/execution';
import { levelMain, type LevelMove, type LevelRequest } from '../../src/specs/branch-remote';
import type { MergedChange, MergedFacts } from '../../src/specs/branch-update';
import { bootstrapProjectHome } from '../../src/testing';

let directory: string;
/** The remote of a project, copied for every test. */
let remote: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const headOf = (root: string) => git(root, 'rev-parse', 'HEAD');

async function commit(root: string, path: string, content = `${path}\n`): Promise<string> {
  await writeFile(join(root, path), content);
  git(root, 'add', '--force', '--', path);
  git(root, 'commit', '-q', '-m', `change ${path}`);

  return headOf(root);
}

function clone(bare: string, root: string): string {
  const settings = ['core.autocrlf=false', 'user.name=Test', 'user.email=test@example.org'];
  git(directory, 'clone', '-q', ...settings.flatMap((setting) => ['-c', setting]), bare, root);

  return root;
}

/** `conflicting` and main then have a commit each that change the same file. */
async function conflictingBranch(root: string): Promise<void> {
  git(root, 'checkout', '-q', '-b', 'conflicting');
  await commit(root, 'same.txt', 'theirs\n');
  git(root, 'checkout', '-q', 'main');
  await commit(root, 'same.txt', 'ours\n');
}

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-level-')));
  remote = join(directory, 'origin.git');
  git(directory, 'init', '-q', '--bare', '-b', 'main', remote);
  const first = clone(remote, join(directory, 'first'));
  git(first, 'checkout', '-q', '-B', 'main');
  await commit(first, '.gitignore', '.nevo/local/\nlocal.env\n');
  await mkdir(join(first, '.nevo'));
  await commit(
    first,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(first, 'push', '-q', 'origin', 'main');
}, 60_000);

afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

async function open() {
  const sandbox = await mkdtemp(join(directory, 'case-'));
  const bare = join(sandbox, 'origin.git');
  await cp(remote, bare, { recursive: true });
  const work = clone(bare, join(sandbox, 'work'));
  const colleague = clone(bare, join(sandbox, 'colleague'));
  const engine = await bootstrapProjectHome(work);
  const moves: LevelMove[] = [];

  return {
    engine,
    bare,
    work,
    colleague,
    moves,
    /** The colleague's next commit on the main of the remote. */
    publish: async (path: string, content?: string) => {
      const to = await commit(colleague, path, content);
      git(colleague, 'push', '-q', 'origin', 'main');

      return to;
    },
    /** A branch with one commit, on the remote too. */
    branch: async (name: string) => {
      git(work, 'checkout', '-q', '-b', name);
      const head = await commit(work, `${name}.txt`);
      git(work, 'push', '-q', 'origin', name);
      git(work, 'checkout', '-q', 'main');

      return head;
    },
    /** The host squashes the branch into main, and main goes on. */
    squash: async (name: string): Promise<MergedChange> => {
      git(colleague, 'fetch', '-q', 'origin');
      const headCommit = git(colleague, 'rev-parse', `origin/${name}`);
      git(colleague, 'merge', '-q', '--squash', headCommit);
      git(colleague, 'commit', '-q', '-m', `${name} (#7)`);
      const mergeCommit = headOf(colleague);
      await commit(colleague, 'later.txt');
      git(colleague, 'push', '-q', 'origin', 'main');

      return { reference: '#7', headCommit, mergeCommit, base: 'main' };
    },
    level: (mergeCommit: string, request: Partial<LevelRequest> = {}) =>
      levelMain(engine, {
        branch: 'main',
        mergeCommit,
        self: { kind: 'close', operationId: randomUUID() },
        mergedChanges: () => Promise.resolve([]),
        beforeMove: (move) => {
          moves.push(move);

          return Promise.resolve();
        },
        ...request,
      }),
    kept: () => git(work, 'for-each-ref', '--format=%(objectname)', 'refs/nevo/main-before'),
    /** The main folder: its branch, its commit and what it has uncommitted. */
    state: () => [
      git(work, 'rev-parse', '--abbrev-ref', 'HEAD'),
      git(work, 'rev-parse', 'main'),
      git(work, 'status', '--porcelain'),
    ],
  };
}

type Project = Awaited<ReturnType<typeof open>>;

/** A host that knows these merges, with the branches it was asked for. */
function host(...merged: MergedChange[]) {
  const asked: (readonly string[])[] = [];

  return {
    asked,
    mergedChanges: (branches: readonly string[]): Promise<MergedFacts> => {
      asked.push(branches);

      return Promise.resolve(merged);
    },
  };
}

describe.concurrent('local main without commits of its own', { timeout: 60_000 }, () => {
  it('goes forward, and asks nobody when it is there', async () => {
    const { work, publish, level, moves, kept, state } = await open();
    const from = headOf(work);
    const mergeCommit = await publish('archive.txt');
    const to = await publish('later.txt');
    const { asked, mergedChanges } = host();

    expect(await level(mergeCommit, { mergedChanges })).toEqual({ level: true, commit: to });
    expect(state()).toEqual(['main', to, '']);
    expect(await level(mergeCommit, { mergedChanges })).toEqual({ level: true, commit: to });
    expect(moves).toEqual([{ from, to }]);
    expect(asked).toEqual([]);
    expect(kept()).toBe('');
  });

  it('waits until a fetch brings the merge', async () => {
    const { bare, colleague, level, publish, moves } = await open();
    const unpublished = await commit(colleague, 'archive.txt');
    expect(await level(unpublished)).toEqual({ level: false, reason: 'not-on-remote' });

    const mergeCommit = await publish('later.txt');
    await rename(bare, `${bare}.gone`);
    expect(await level(mergeCommit)).toMatchObject({ level: false, reason: 'not-fetched' });
    expect(moves).toEqual([]);
  });

  it('keeps a commit made between the check and the move', async () => {
    const { work, publish, level, state } = await open();
    const mergeCommit = await publish('archive.txt');
    let own = '';
    const beforeMove = async () => {
      own = await commit(work, 'own.txt');
    };

    expect(await level(mergeCommit, { beforeMove })).toEqual({
      level: false,
      reason: 'changed-meanwhile',
    });
    expect(state()).toEqual(['main', own, '']);
  });

  it('moves nothing when the move cannot be recorded', async () => {
    const { work, publish, level, state } = await open();
    const before = state();
    const beforeMove = () => Promise.reject(new Error('disk full'));

    await expect(level(await publish('archive.txt'), { beforeMove })).rejects.toThrow('disk full');
    expect(state()).toEqual(before);
    expect(headOf(work)).toBe(before[1]);
  });
});

describe.concurrent('what stops local main', { timeout: 60_000 }, () => {
  it.each<
    [string, object, (project: Project) => Promise<unknown>, ((project: Project) => unknown)?]
  >([
    [
      'the main folder is on another branch',
      { reason: 'main-folder-elsewhere' },
      ({ work }) => Promise.resolve(git(work, 'checkout', '-q', '-b', 'feature')),
    ],
    [
      'main is checked out in another worktree',
      { reason: 'main-folder-elsewhere' },
      ({ work }) => {
        git(work, 'checkout', '-q', '-b', 'feature');

        return Promise.resolve(git(work, 'worktree', 'add', '-q', '../main-worktree', 'main'));
      },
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
      'another Git process writes the index',
      { reason: 'busy' },
      ({ work }) => writeFile(join(work, '.git', 'index.lock'), ''),
    ],
    [
      'a merge is not finished',
      { reason: 'unfinished-operation' },
      ({ work }) => writeFile(join(work, '.git', 'MERGE_HEAD'), `${headOf(work)}\n`),
    ],
    [
      'a rebase of main is not finished',
      { reason: 'unfinished-operation' },
      async ({ work }) => {
        await conflictingBranch(work);
        expect(() => git(work, 'rebase', '-q', 'conflicting')).toThrow();
      },
    ],
    [
      'a bisect of main is not finished',
      { reason: 'unfinished-operation' },
      ({ work }) => Promise.resolve(git(work, 'bisect', 'start', 'main', 'main~1')),
    ],
    [
      'another worktree rebases main',
      { reason: 'main-folder-elsewhere' },
      async ({ work }) => {
        await conflictingBranch(work);
        git(work, 'checkout', '-q', '-b', 'feature');
        git(work, 'worktree', 'add', '-q', '../rebasing', 'main');
        const cwd = join(work, '../rebasing');
        expect(() => git(cwd, 'rebase', '-q', 'conflicting')).toThrow();
      },
    ],
    [
      'files are not committed',
      { reason: 'dirty', paths: ['.gitignore', 'new.txt'] },
      async ({ work }) => {
        await writeFile(join(work, '.gitignore'), 'local.env\n.nevo/local/\n');
        await writeFile(join(work, 'new.txt'), 'mine\n');
      },
    ],
    [
      'an ignored file is in the way',
      { reason: 'ignored-file-in-the-way', paths: ['local.env'], count: 1 },
      async ({ work, publish }) => {
        await writeFile(join(work, 'local.env'), 'mine\n');
        await publish('local.env', 'theirs\n');
      },
      async ({ work }) => expect(await readFile(join(work, 'local.env'), 'utf8')).toBe('mine\n'),
    ],
  ])('%s', async (_name, obstacle, prepare, then) => {
    const project = await open();
    const { work, publish, level } = project;
    const mergeCommit = await publish('archive.txt');
    await prepare(project);
    const main = git(work, 'rev-parse', 'main');

    expect(await level(mergeCommit)).toEqual({ level: false, ...obstacle });
    expect(git(work, 'rev-parse', 'main')).toBe(main);
    await then?.(project);
  });
});

describe.concurrent('local main with commits of its own', { timeout: 60_000 }, () => {
  /** A branch merged into local main by hand and squashed by the host. */
  const merged = async (project: Project) => {
    const { work, branch, squash } = project;
    await branch('feature');
    git(work, 'merge', '-q', '--no-ff', '--no-edit', 'feature');
    const from = headOf(work);

    return { from, change: await squash('feature') };
  };

  it('moves when the host merged them, and keeps where main was', async () => {
    const project = await open();
    const { work, level, moves, kept, state } = project;
    const { from, change } = await merged(project);
    await writeFile(join(work, 'local.env'), 'mine\n');
    const to = git(project.bare, 'rev-parse', 'main');
    const { asked, mergedChanges } = host(change);

    expect(await level(change.mergeCommit, { mergedChanges })).toEqual({ level: true, commit: to });
    expect(asked).toEqual([['feature']]);
    expect(state()).toEqual(['main', to, '']);
    expect(moves).toEqual([{ from, to }]);
    expect(kept()).toBe(from);
    expect(await readFile(join(work, 'local.env'), 'utf8')).toBe('mine\n');
  });

  it('fetches a merged commit that only the host has', async () => {
    const project = await open();
    const { bare, work, colleague, branch, level } = project;
    const first = await branch('feature');
    git(work, 'merge', '-q', '--ff-only', 'feature');
    // Somebody adds a commit there, and the host deletes the branch after the merge.
    git(colleague, 'fetch', '-q', 'origin');
    git(colleague, 'checkout', '-q', '-b', 'feature', first);
    const headCommit = await commit(colleague, 'added.txt');
    git(colleague, 'push', '-q', 'origin', 'feature');
    git(colleague, 'checkout', '-q', 'main');
    const change = await project.squash('feature');
    git(bare, 'update-ref', 'refs/pull/7/head', headCommit);
    git(bare, 'update-ref', '-d', 'refs/heads/feature');

    const { mergedChanges: known } = host(change);
    expect(await level(change.mergeCommit, { mergedChanges: known })).toMatchObject({
      reason: 'own-commits',
      count: 1,
    });
    const { mergedChanges: fetched } = host({ ...change, headRef: 'refs/pull/7/head' });
    expect(await level(change.mergeCommit, { mergedChanges: fetched })).toMatchObject({
      level: true,
    });
  });

  it.each<[string, object, (project: Project, change: MergedChange) => Promise<MergedFacts>]>([
    [
      'the host does not answer',
      { reason: 'host-silent' },
      () => Promise.resolve<MergedFacts>('unknown'),
    ],
    [
      'the host knows of no merge',
      { reason: 'own-commits', count: 2 },
      () => Promise.resolve<MergedFacts>([]),
    ],
    [
      'the branch was merged into another one',
      { reason: 'own-commits', count: 2 },
      (_project, change) => Promise.resolve([{ ...change, base: 'release' }]),
    ],
    [
      'the merge is not in the main of the remote',
      { reason: 'own-commits', count: 2 },
      ({ work }, change) => Promise.resolve([{ ...change, mergeCommit: headOf(work) }]),
    ],
    [
      'one commit is only here',
      { reason: 'own-commits', count: 1 },
      async ({ work }, change) => {
        await commit(work, 'own.txt');

        return [change];
      },
    ],
    [
      'a commit here has the message and the files of the merged one',
      { reason: 'own-commits', count: 1 },
      ({ work }, change) => {
        git(work, 'reset', '-q', '--hard', 'feature^');
        git(work, 'cherry-pick', '--allow-empty', change.headCommit);
        git(work, 'commit', '-q', '--amend', '--no-edit', '--date=2020-01-01T00:00:00Z');

        return Promise.resolve([change]);
      },
    ],
    [
      'the merge here also changed something by hand',
      { reason: 'own-commits', count: 1 },
      async ({ work }, change) => {
        await writeFile(join(work, 'by-hand.txt'), 'mine\n');
        git(work, 'add', 'by-hand.txt');
        git(work, 'commit', '-q', '--amend', '--no-edit');

        return [change];
      },
    ],
  ])('stays when %s', async (_name, obstacle, prepare) => {
    const project = await open();
    const { change } = await merged(project);
    const facts = await prepare(project, change);
    const before = project.state();
    const mergedChanges = () => Promise.resolve(facts);

    expect(await project.level(change.mergeCommit, { mergedChanges })).toEqual({
      level: false,
      ...obstacle,
    });
    expect(project.state()).toEqual(before);
    expect(project.moves).toEqual([]);
  });

  it('keeps a commit made between the check and the move', async () => {
    const project = await open();
    const { work, level, state } = project;
    const { change } = await merged(project);
    let own = '';
    const beforeMove = async () => {
      own = await commit(work, 'own.txt');
    };

    const { mergedChanges } = host(change);
    expect(await level(change.mergeCommit, { mergedChanges, beforeMove })).toEqual({
      level: false,
      reason: 'changed-meanwhile',
    });
    expect(state()).toEqual(['main', own, '']);
    // The next look has a commit without a proof.
    expect(await level(change.mergeCommit, { mergedChanges })).toEqual({
      level: false,
      reason: 'own-commits',
      count: 1,
    });
  });

  it.each([
    ['after the files', false],
    ['after the branch', true],
  ])('finishes a move that stopped %s', async (_name, isMoved) => {
    const project = await open();
    const { work, publish, level, moves, state } = project;
    const { from, change } = await merged(project);
    const { mergedChanges } = host(change);
    git(work, 'fetch', '-q', 'origin');
    const interrupted = { from, to: git(work, 'rev-parse', 'origin/main') };
    git(work, 'checkout', '-q', '--detach', interrupted.to);
    if (isMoved) {
      git(work, 'update-ref', 'refs/heads/main', interrupted.to);
    }

    // Without the record it is a folder somebody left on no branch.
    expect(await level(change.mergeCommit, { mergedChanges })).toMatchObject({
      reason: 'main-folder-elsewhere',
    });

    // The remote went on meanwhile: the rest is an ordinary step forward.
    const to = await publish('newest.txt');
    expect(await level(change.mergeCommit, { mergedChanges, interrupted })).toEqual({
      level: true,
      commit: to,
    });
    expect(state()).toEqual(['main', to, '']);
    expect(moves).toEqual([{ from: interrupted.to, to }]);
  });

  it.each([
    [
      'main is checked out in another worktree meanwhile',
      'main-folder-elsewhere',
      (work: string) => git(work, 'worktree', 'add', '-q', '../main-worktree', 'main'),
    ],
    [
      'a merge is not finished there',
      'unfinished-operation',
      (work: string) => git(work, 'merge', '-q', '--no-ff', '--no-commit', 'side'),
    ],
    [
      'another worktree is in the middle of a rebase of main',
      'main-folder-elsewhere',
      (work: string) => {
        git(work, 'worktree', 'add', '-q', '../rebasing', 'main');
        const cwd = join(work, '../rebasing');
        expect(() => git(cwd, 'rebase', '-q', '--exec', 'false', 'main~1')).toThrow();
      },
    ],
  ])('does not finish a move when %s', async (_name, reason, meanwhile) => {
    const { work, publish, level } = await open();
    const from = git(work, 'rev-parse', 'main');
    git(work, 'branch', 'side', git(work, 'commit-tree', 'main^{tree}', '-p', from, '-m', 'side'));
    const to = await publish('archive.txt');
    git(work, 'fetch', '-q', 'origin');
    git(work, 'checkout', '-q', '--detach', to);
    meanwhile(work);

    expect(await level(to, { interrupted: { from, to } })).toEqual({ level: false, reason });
    expect(git(work, 'rev-parse', 'main')).toBe(from);
  });
});
