// The Repository of the project in real repositories: one state of a branch after another.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../src/application';
import type { CreateSpecificationTarget } from '../src/specs/create/input';
import { assertBranchWritable, type BranchRemoteError } from '../src/specs/branch-remote';
import { integrationScratchRoot } from '../src/specs/lifecycle/git/scratch-directories';
import { closeJournalPath } from '../src/specs/lifecycle/journal/store';
import {
  readContainment,
  readProjectBranchHeads,
  readProjectRepository,
  REPOSITORY_BRANCHES_MAX,
} from '../src/specs/project-repository';
import { countFrom, readCommitGraph } from '../src/specs/project-repository/commit-graph';
import {
  bootstrapProjectHome,
  closeSpecification,
  closeWorkspace,
  createSpecificationForTesting,
} from '../src/testing';

let directory: string;
/** The remote of a project, copied for every test. */
let remote: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const SETTINGS = [
  'core.autocrlf=false',
  'user.name=Test',
  'user.email=test@example.org',
  'maintenance.auto=false',
].flatMap((setting) => ['-c', setting]);

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-project-repository-')));
  remote = join(directory, 'origin.git');
  git(directory, 'init', '-q', '--bare', '-b', 'main', remote);
  const first = join(directory, 'first');
  git(directory, 'clone', '-q', ...SETTINGS, remote, first);
  git(first, 'checkout', '-q', '-B', 'main');
  await writeFile(join(first, '.gitignore'), '.nevo/local/\n');
  await mkdir(join(first, '.nevo'));
  await writeFile(
    join(first, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integration: local\n  integrationTargetBranch: main\n',
  );
  git(first, 'add', '.');
  git(first, 'commit', '-q', '-m', 'initial');
  git(first, 'push', '-q', 'origin', 'main');
}, 60_000);

afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

async function open() {
  const sandbox = await mkdtemp(join(directory, 'case-'));
  const bare = join(sandbox, 'origin.git');
  await cp(remote, bare, { recursive: true });
  const work = join(sandbox, 'work');
  git(sandbox, 'clone', '-q', ...SETTINGS, bare, work);
  const engine = await bootstrapProjectHome(work);
  const read = () => readProjectRepository(engine);
  let minute = 0;

  return {
    engine,
    sandbox,
    work,
    read,
    /** Commits on top of `from`, each a minute newer than the last one, without a checkout. */
    commits: (from: string, ...subjects: string[]) =>
      subjects.reduce((parent, subject) => {
        minute += 1;
        const date = new Date(Date.UTC(2040, 0, 1, 0, minute)).toISOString();

        return execFileSync(
          'git',
          ['commit-tree', `${parent}^{tree}`, '-p', parent, '-m', subject],
          { cwd: work, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date } },
        ).trim();
      }, from),
    branch: async (name: string) =>
      (await read()).branches.entries.find((entry) => entry.name === name),
  };
}

async function countGit(action: () => Promise<unknown>): Promise<number> {
  let processes = 0;
  const count = () => {
    processes += 1;
  };

  subscribe('nevo.specflow.engine.git-process', count);
  try {
    await action();
  } finally {
    unsubscribe('nevo.specflow.engine.git-process', count);
  }

  return processes;
}

describe('the branches of a project', () => {
  it('counts what no branch of the remote has, and says whether the upstream is gone', async () => {
    const { work, commits, read, sandbox } = await open();
    const both = commits('main', 'one', 'two');
    git(work, 'branch', 'never-pushed', both);
    git(work, 'branch', 'on-top', commits(both, 'three'));
    const pushed = commits('main', 'pushed');
    git(work, 'branch', 'pushed', pushed);
    git(work, 'push', '-q', '-u', 'origin', 'pushed');
    // Under another name the commits are on the remote all the same.
    git(work, 'branch', 'same-commit', pushed);
    git(work, 'branch', 'ahead', commits('main', 'published'));
    git(work, 'push', '-q', '-u', 'origin', 'ahead');
    git(work, 'branch', '-f', 'ahead', commits('ahead', 'not published'));
    git(work, 'branch', 'deleted-there', commits('main', 'kept here only'));
    git(work, 'push', '-q', '-u', 'origin', 'deleted-there');
    git(work, 'push', '-q', 'origin', '--delete', 'deleted-there');
    // Git compares these two with another branch, and neither of them has the commits.
    git(work, 'branch', 'follows-main', commits('main', 'on a branch of main'));
    git(work, 'branch', '-q', '--set-upstream-to=origin/main', 'follows-main');
    git(work, 'branch', 'follows-local', commits(both, 'on a local branch'));
    git(work, 'branch', '-q', '--set-upstream-to=never-pushed', 'follows-local');
    git(work, 'branch', 'zażółć', commits('main', 'gęślą'));

    const state = await read();
    const facts = state.branches.entries.map(({ name, notOnRemote, upstream, remoteHead }) => [
      name,
      notOnRemote && 'count' in notOnRemote ? notOnRemote.count : undefined,
      upstream,
      remoteHead !== undefined,
    ]);
    // The newest commit first.
    expect(facts).toEqual([
      ['zażółć', 1, undefined, false],
      ['follows-local', 3, { ref: 'never-pushed' }, false],
      ['follows-main', 1, { ref: 'origin/main' }, false],
      ['deleted-there', 1, { ref: 'origin/deleted-there', gone: true }, false],
      ['ahead', 1, { ref: 'origin/ahead' }, true],
      ['pushed', 0, { ref: 'origin/pushed' }, true],
      ['same-commit', 0, undefined, false],
      ['on-top', 3, undefined, false],
      ['never-pushed', 2, undefined, false],
      ['main', 0, { ref: 'origin/main' }, true],
    ]);
    expect(state.branches.total).toBe(10);
    expect(state.branches.entries.find(({ name }) => name === 'never-pushed')).toEqual({
      name: 'never-pushed',
      head: both,
      committedAt: expect.stringMatching(/^2040-01-01T/u) as string,
      subject: 'two',
      notOnRemote: { count: 2 },
      specifications: [],
    });
    expect(
      state.branches.entries.filter(({ nameRefused }) => nameRefused).map(({ name }) => name),
    ).toEqual(['zażółć']);
    expect(state).toMatchObject({ remote: { name: 'origin' }, detached: [] });
    expect(JSON.stringify(state)).not.toContain(basename(sandbox));
  });

  it('counts a merge with both its sides, whatever another remote has, and lists no symbolic branch', async () => {
    const { work, commits, read } = await open();
    const [left, right] = [commits('main', 'left'), commits('main', 'right')];
    const merge = ['commit-tree', `${left}^{tree}`, '-p', left, '-p', right, '-m', 'both'];
    git(work, 'branch', 'merged', git(work, ...merge));
    git(work, 'remote', 'add', 'fork', 'https://example.org/fork.git');
    git(work, 'update-ref', 'refs/remotes/fork/merged', 'merged');
    git(work, 'symbolic-ref', 'refs/heads/master', 'refs/heads/main');
    git(work, 'branch', '--track=direct', 'on-master', 'main');
    git(work, 'config', 'branch.on-master.merge', 'refs/heads/master');

    const { total, entries } = (await read()).branches;
    expect(total).toBe(3);
    expect(entries.map(({ name }) => name).sort()).toEqual(['main', 'merged', 'on-master']);
    expect(entries.find(({ name }) => name === 'merged')?.notOnRemote).toEqual({ count: 3 });
    // Git itself says what the symbolic one stands for.
    expect(entries.find(({ name }) => name === 'on-master')?.upstream).toEqual({ ref: 'main' });
  });

  it('names the worktree of a branch, also one SpecFlow does not know or whose folder is gone', async () => {
    const { work, sandbox, branch } = await open();
    git(work, 'worktree', 'add', '-q', '-b', 'by-hand', join(sandbox, 'hand'));
    git(work, 'worktree', 'add', '-q', '-b', 'folder-gone', join(sandbox, 'gone'));
    await rm(join(sandbox, 'gone'), { recursive: true });
    git(work, 'worktree', 'add', '-q', '-b', 'locked', join(sandbox, 'locked'));
    git(work, 'worktree', 'lock', join(sandbox, 'locked'));
    await rm(join(sandbox, 'locked'), { recursive: true });
    git(work, 'worktree', 'add', '-q', '-b', 'twice', join(sandbox, 'first-gone'));
    git(work, 'worktree', 'add', '-q', '--force', join(sandbox, 'second'), 'twice');
    await rm(join(sandbox, 'first-gone'), { recursive: true });

    expect((await branch('by-hand'))?.worktree).toEqual({
      name: 'hand',
      kind: 'linked',
      managed: false,
    });
    expect((await branch('folder-gone'))?.worktree).toMatchObject({ name: 'gone', missing: true });
    expect((await branch('locked'))?.worktree).toMatchObject({ name: 'locked', missing: true });
    expect((await branch('twice'))?.worktree).toEqual({
      name: 'second',
      kind: 'linked',
      managed: false,
    });
    expect((await branch('main'))?.worktree).toMatchObject({
      name: 'work',
      kind: 'home',
      managed: false,
      workspaceId: expect.any(String) as string,
    });
  });

  it('makes no claim about a remote the project does not have', async () => {
    const { work, commits, read } = await open();
    git(work, 'remote', 'remove', 'origin');
    git(work, 'branch', 'feature', commits('main', 'one'));

    const state = await read();
    expect(state.remote).toBeNull();
    expect(state.integration).toEqual({
      branch: 'main',
      head: git(work, 'rev-parse', 'main'),
      worktree: expect.objectContaining({ kind: 'home' }) as object,
    });
    expect(state.branches.entries.map(({ name }) => name)).toEqual(['feature', 'main']);
    for (const entry of state.branches.entries) {
      expect(entry).not.toHaveProperty('notOnRemote');
      expect(entry).not.toHaveProperty('upstream');
    }
  });

  it('finds the commits that only a detached worktree holds', async () => {
    const { engine, work, sandbox, commits, read } = await open();
    const published = commits('main', 'published');
    git(work, 'push', '-q', 'origin', `${published}:refs/heads/elsewhere`);
    git(work, 'fetch', '-q', 'origin');
    const lost = commits(published, 'lost one', 'lost two');
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'lost'), lost);
    // Nothing is lost with these two: a branch here and a branch of the remote have the commit.
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'on-main'), 'main');
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'on-remote'), published);
    const scratch = join(integrationScratchRoot(engine.context.project.stateRoot), 'close');
    git(work, 'worktree', 'add', '-q', '--detach', scratch, commits('main', 'merge of a Close'));

    expect((await read()).detached).toEqual([
      {
        worktree: { name: 'lost', kind: 'linked', managed: false },
        head: lost,
        committedAt: expect.stringMatching(/^2040-01-01T/u) as string,
        subject: 'lost two',
        commits: { count: 2 },
        specifications: [],
      },
    ]);
  });

  it('is refused with Git off', async () => {
    const { work, read } = await open();
    await writeFile(join(work, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');

    await expect(read()).rejects.toMatchObject({ code: 'BRANCH_UPDATE_GIT_OFF' });
  });
});

describe('the integration branch', () => {
  it('stands against the one of the remote, with its own commits and its checkout', async () => {
    const { work, sandbox, commits, read } = await open();
    const base = git(work, 'rev-parse', 'main');
    const comparison = async () => (await read()).integration?.comparison;
    expect(await comparison()).toEqual({ behind: 0, ahead: 0, commits: [] });

    git(work, 'push', '-q', 'origin', `${commits(base, 'theirs')}:refs/heads/main`);
    git(work, 'fetch', '-q', 'origin');
    expect(await comparison()).toEqual({ behind: 1, ahead: 0, commits: [] });

    const subjects = Array.from({ length: 21 }, (_, index) => `mine ${String(index)}`);
    const mine = commits(base, ...subjects);
    git(work, 'checkout', '-q', '--detach');
    git(work, 'branch', '-f', 'main', mine);
    const nowhere = (await read()).integration;
    expect(nowhere).toMatchObject({
      branch: 'main',
      head: mine,
      remote: { ref: 'origin/main', head: git(work, 'rev-parse', 'origin/main') },
      comparison: { behind: 1, ahead: 21 },
    });
    expect(nowhere).not.toHaveProperty('worktree');
    expect(nowhere?.comparison?.commits.map(({ subject }) => subject)).toEqual(
      subjects.reverse().slice(0, 20),
    );

    git(work, 'worktree', 'add', '-q', join(sandbox, 'elsewhere'), 'main');
    expect((await read()).integration?.worktree).toEqual({
      name: 'elsewhere',
      kind: 'linked',
      managed: false,
    });
  });

  it('is only on the remote when there is no local one', async () => {
    const { work, read } = await open();
    git(work, 'checkout', '-q', '-b', 'other');
    git(work, 'branch', '-D', 'main');

    expect((await read()).integration).toEqual({
      branch: 'main',
      remote: { ref: 'origin/main', head: git(work, 'rev-parse', 'origin/main') },
    });
  });
});

async function create(
  engine: SpecFlowEngine,
  title: string,
  target: CreateSpecificationTarget = { kind: 'new-worktree', baseRef: 'HEAD' },
) {
  const { specId, slug, workspaceId, workspaceRoot } = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title,
    created: '2026-10-18',
    archetype: { id: 'minimal', version: 1 },
    target,
  });
  const name = git(workspaceRoot, 'branch', '--show-current');

  return { specId, slug, workspaceId, workspaceRoot, name };
}

/** Whether SpecFlow writes to the branch by its name, or what keeps it from that. */
const writableIn = (engine: SpecFlowEngine, branch: string) =>
  assertBranchWritable(engine, { branch }).then(
    () => true,
    (error: BranchRemoteError) => error.details.blockers![0]!.kind,
  );

describe('the Specification of a branch', () => {
  it('is known while it is active, without its checkout, and after its Close', async () => {
    const { engine, work, commits, branch, read } = await open();
    git(work, 'branch', 'before-the-archive', 'main');
    const closed = await create(engine, 'Closed later');
    const lost = await create(engine, 'Folder removed');
    const { specId, slug } = closed;

    const active = await branch(closed.name);
    expect(active?.specifications).toEqual([
      { specId, record: { slug, title: 'Closed later', location: 'active' } },
    ]);
    expect(active?.worktree).toMatchObject({ kind: 'linked', managed: true });
    expect((await branch('main'))?.specifications).toEqual([]);
    const writable = (name: string) => writableIn(engine, name);
    expect(await writable(closed.name)).toBe('specification-branch');

    // Two in one worktree: each is archived on the branch, and then the worktree is closed.
    const earlier = await create(engine, 'Closed first', {
      kind: 'existing',
      workspaceId: closed.workspaceId,
    });
    for (const each of [earlier.specId, specId]) {
      await closeSpecification(engine, {
        operationId: randomUUID(),
        specId: each,
        integrateToTargetBranch: false,
      });
    }

    await closeWorkspace(engine, { operationId: randomUUID(), workspaceId: closed.workspaceId });
    const archived = await branch(closed.name);
    expect(archived?.specifications).toHaveLength(2);
    expect(archived?.specifications).toEqual(
      expect.arrayContaining([
        { specId, record: { slug, title: 'Closed later', location: 'archive' } },
        {
          specId: earlier.specId,
          record: { slug: earlier.slug, title: 'Closed first', location: 'archive' },
        },
      ]),
    );
    expect(archived).not.toHaveProperty('worktree');
    expect(await writable(closed.name)).toBe(true);

    git(work, 'checkout', '-q', 'before-the-archive');
    expect((await branch(closed.name))?.specifications).toEqual(
      expect.arrayContaining([{ specId }, { specId: earlier.specId }]),
    );
    expect((await branch('before-the-archive'))?.specifications).toEqual([]);
    // No file says any more that it is closed, and its Close does.
    expect(await writable(closed.name)).toBe(true);
    git(work, 'checkout', '-q', 'main');
    git(work, 'branch', '-f', closed.name, commits('main', 'another branch of this name'));
    expect((await branch(closed.name))?.specifications).toEqual([]);

    const { head } = (await branch(lost.name))!;
    await rm(lost.workspaceRoot, { recursive: true, maxRetries: 6, retryDelay: 100 });
    git(work, 'worktree', 'prune');
    expect(await branch(lost.name)).toMatchObject({
      head,
      specifications: [{ specId: lost.specId }],
    });
    expect(await writable(lost.name)).toBe('specification-branch');
    const state = await read();
    expect(state.branches.total).toBe(4);
    expect(state).not.toHaveProperty('specificationsUnknown');
  }, 120_000);

  it('stays with its branch whatever its worktree is in the middle of', async () => {
    const { engine, work, sandbox, branch, read } = await open();
    const first = await create(engine, 'First of two');
    const { name, workspaceRoot: root, workspaceId } = first;
    const second = await create(engine, 'Second of two', { kind: 'existing', workspaceId });
    const other = await create(engine, 'In another worktree');
    const ids = [first.specId, second.specId].sort();
    const specIds = async (of = name) =>
      (await branch(of))?.specifications.map(({ specId }) => specId).sort();
    expect(await specIds()).toEqual(ids);

    const commit = async (cwd: string, text: string) => {
      await writeFile(join(cwd, 'file.txt'), text);
      git(cwd, 'add', 'file.txt');
      git(cwd, 'commit', '-q', '-m', text);
    };

    await commit(root, 'ours');
    await commit(work, 'theirs');
    const head = git(root, 'rev-parse', 'HEAD');
    expect(() => git(root, 'rebase', '-q', 'main')).toThrow();
    const rebased = await branch(name);
    expect(rebased).toMatchObject({ head, worktree: { managed: true, rebasing: true } });
    // Its commit is on no other branch, and still it is not a worktree without one.
    await commit(root, 'resolved');
    expect((await read()).detached).toEqual([]);
    expect(await specIds()).toEqual(ids);
    git(root, 'rebase', '--abort');
    expect((await branch(name))?.worktree).not.toHaveProperty('rebasing');

    git(root, 'checkout', '-q', '--detach');
    expect(await branch(name)).not.toHaveProperty('worktree');
    expect(await specIds()).toEqual(ids);
    git(root, 'checkout', '-q', name);

    // One that cannot be read hides neither the branches nor that something is missing.
    const manifest = join(root, 'specs/active', first.slug, 'specification.yaml');
    const text = await readFile(manifest, 'utf8');
    await writeFile(manifest, 'specId: [');
    const broken = await read();
    expect(broken.specificationsUnknown).toBe(true);
    expect(broken.branches.total).toBe(3);
    expect(await specIds()).toEqual(ids);
    // Another branch keeps its Specification with its title, and every write stays refused.
    expect((await branch(other.name))?.specifications).toMatchObject([
      { record: { title: 'In another worktree' } },
    ]);
    expect(await writableIn(engine, name)).toBe('specification-branch');
    git(work, 'branch', 'unrelated', 'main');
    expect(await writableIn(engine, 'unrelated')).toBe('specifications-unknown');
    git(work, 'branch', '-D', 'unrelated');
    expect(JSON.stringify(broken)).not.toContain(basename(sandbox));
    await writeFile(manifest, text);
    expect(await read()).not.toHaveProperty('specificationsUnknown');

    const journal = closeJournalPath(engine.context, randomUUID());
    await mkdir(dirname(journal), { recursive: true });
    await writeFile(journal, '{');
    expect((await read()).specificationsUnknown).toBe(true);
    expect((await branch(name))?.specifications[0]).toHaveProperty('record');
    expect(await writableIn(engine, name)).toBe('specification-branch');
    git(work, 'branch', 'of-nobody', 'main');
    expect(await writableIn(engine, 'of-nobody')).toBe('specifications-unknown');
    await rm(journal);
    expect(await writableIn(engine, 'of-nobody')).toBe(true);

    // Another worktree in the same folder is not the one SpecFlow made.
    git(work, 'worktree', 'remove', '--force', root);
    git(work, 'worktree', 'add', '-q', '-b', 'by-hand', root);
    expect((await branch('by-hand'))?.worktree).toEqual({
      name: basename(root),
      kind: 'linked',
      managed: false,
    });
    expect(await specIds('by-hand')).toEqual([]);
    expect(await specIds()).toEqual(ids);
  }, 120_000);
});

describe('a large repository', () => {
  it('asks Git as often for many branches as for a few, and lists the newest ones', async () => {
    const { work, sandbox, commits, read } = await open();
    const [first, second] = [commits('main', 'first'), commits('main', 'second')];
    git(work, 'branch', 'few', first);
    git(work, 'update-ref', 'refs/heads/main', second);
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'one'), commits('main', 'a'));
    const few = await countGit(read);

    const names = Array.from(
      { length: REPOSITORY_BRANCHES_MAX },
      (_, index) => `b${String(index)}`,
    );
    execFileSync('git', ['update-ref', '--stdin'], {
      cwd: work,
      input: names.map((name) => `create refs/heads/${name} ${second}\n`).join(''),
    });
    git(work, 'pack-refs', '--all');
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'two'), commits('main', 'b'));

    expect(await countGit(read)).toBe(few);
    expect(few).toBeLessThanOrEqual(11);
    const { branches, integration } = await read();
    expect(branches.total).toBe(REPOSITORY_BRANCHES_MAX + 2);
    expect(branches.entries).toHaveLength(REPOSITORY_BRANCHES_MAX);
    // The oldest is the one left out, and the integration branch is there in any case.
    expect(branches.entries.some(({ name }) => name === 'few')).toBe(false);
    expect(integration?.comparison?.ahead).toBe(1);
  }, 60_000);

  it('says "at least" when it does not read every commit', async () => {
    const { work, commits } = await open();
    const older = commits('main', 'older');
    const tip = commits('main', 'one', 'two', 'three');
    const base = git(work, 'rev-parse', 'main');

    expect(countFrom(await readCommitGraph(work, [tip], [base], 3), tip)).toEqual({ count: 3 });
    const partial = await readCommitGraph(work, [tip, older], [base], 2);
    expect(countFrom(partial, tip)).toEqual({ count: 2, partial: true });
    expect(countFrom(partial, older)).toEqual({ unknown: true });
  });
});

describe('whether a commit of the host holds the one of a branch', () => {
  it('is answered for all branches at once, and not for a commit that is not here', async () => {
    const { engine, work, commits } = await open();
    const old = commits('main', 'old');
    const tip = commits('main', 'a', 'b');
    const further = commits(tip, 'c');
    const landed = commits('main', 'landed');
    const beyond = commits(landed, 'beyond');
    const shared = commits(landed, 'shared');
    const both = git(work, ...['commit-tree', `${old}^{tree}`, '-p', old, '-p', tip, '-m', 'both']);
    const missing = 'a'.repeat(40);
    const questions = [
      { commit: tip, head: tip },
      { commit: tip, head: further },
      { commit: further, head: tip },
      { commit: tip, head: missing },
      { commit: missing, head: tip },
      { commit: tip, head: '--all' },
      // What the integration branch already holds.
      { commit: landed, head: beyond },
      { commit: landed, head: old },
      // By either side of a merge.
      { commit: old, head: both },
      { commit: tip, head: both },
      // Whether the integration branch itself holds it.
      { commit: landed, head: shared },
      { commit: beyond, head: shared },
      { commit: missing, head: shared },
    ];
    const answers = [
      'contained',
      'contained',
      'not-contained',
      'unknown',
      'unknown',
      'unknown',
      'contained',
      'not-contained',
      'contained',
      'contained',
      'contained',
      'not-contained',
      'unknown',
    ];
    let read: readonly string[] = [];
    const processes = await countGit(async () => {
      read = await readContainment(engine, questions, shared);
    });

    expect(read).toEqual(answers);
    expect(processes).toBe(3);
    expect(await readContainment(engine, questions)).toEqual(answers);
    expect(await readContainment(engine, [{ commit: old, head: further }], undefined, 1)).toEqual([
      'unknown',
    ]);
    const held = [
      { commit: tip, head: further },
      { commit: landed, head: shared },
    ];
    expect(await readContainment(engine, held, shared, 1)).toEqual(['contained', 'unknown']);
    // The history of the integration branch is not read for it.
    expect(await readContainment(engine, [held[1]!], shared, 1)).toEqual(['contained']);
    expect(await readContainment(engine, [])).toEqual([]);

    // Without the commits before `main`, only what comes after a head is certain not to be in it.
    await writeFile(join(work, '.git/shallow'), git(work, 'rev-parse', 'main') + '\n');
    const cut = [
      { commit: tip, head: further },
      { commit: further, head: tip },
      { commit: tip, head: landed },
      { commit: landed, head: shared },
      { commit: beyond, head: shared },
      { commit: landed, head: old },
    ];
    expect(await readContainment(engine, cut, shared)).toEqual([
      ...['contained', 'not-contained', 'unknown', 'contained', 'unknown', 'unknown'],
    ]);
    await rm(join(work, '.git/shallow'));

    git(work, 'branch', 'feature', tip);
    git(work, 'branch', '-f', 'elsewhere', landed);
    git(work, 'update-ref', 'refs/remotes/origin/main', shared);
    expect(await readProjectBranchHeads(engine)).toEqual({
      integration: { branch: 'main', head: shared },
      branches: [
        { name: 'elsewhere', head: landed },
        { name: 'feature', head: tip },
        { name: 'main', head: git(work, 'rev-parse', 'main') },
      ],
    });
  });
});
