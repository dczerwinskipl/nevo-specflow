// The Repository of the project in real repositories: one state of a branch after another.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../src/application';
import { integrationScratchRoot } from '../src/specs/lifecycle/git/scratch-directories';
import { readProjectRepository, REPOSITORY_BRANCHES_MAX } from '../src/specs/project-repository';
import { countFrom, readCommitGraph } from '../src/specs/project-repository/commit-graph';
import {
  bootstrapProjectHome,
  closeSpecification,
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

async function countGit(engine: SpecFlowEngine): Promise<number> {
  let processes = 0;
  const count = () => {
    processes += 1;
  };

  subscribe('nevo.specflow.engine.git-process', count);
  try {
    await readProjectRepository(engine);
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
    git(work, 'branch', 'zażółć', commits('main', 'gęślą'));

    const state = await read();
    const facts = state.branches.entries.map(({ name, notOnRemote, upstream, remoteHead }) => [
      name,
      notOnRemote?.count,
      upstream,
      remoteHead !== undefined,
    ]);
    // The newest commit first.
    expect(facts).toEqual([
      ['zażółć', 1, undefined, false],
      ['deleted-there', 1, { ref: 'origin/deleted-there', gone: true }, false],
      ['ahead', 1, { ref: 'origin/ahead' }, true],
      ['pushed', 0, { ref: 'origin/pushed' }, true],
      ['same-commit', 0, undefined, false],
      ['on-top', 3, undefined, false],
      ['never-pushed', 2, undefined, false],
      ['main', 0, { ref: 'origin/main' }, true],
    ]);
    expect(state.branches.total).toBe(8);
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

  it('names the worktree of a branch, also one SpecFlow does not know or whose folder is gone', async () => {
    const { work, sandbox, branch } = await open();
    git(work, 'worktree', 'add', '-q', '-b', 'by-hand', join(sandbox, 'hand'));
    git(work, 'worktree', 'add', '-q', '-b', 'folder-gone', join(sandbox, 'gone'));
    await rm(join(sandbox, 'gone'), { recursive: true });

    expect((await branch('by-hand'))?.worktree).toEqual({
      name: 'hand',
      kind: 'linked',
      managed: false,
    });
    expect((await branch('folder-gone'))?.worktree).toMatchObject({ name: 'gone', missing: true });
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

describe('the Specification of a branch', () => {
  it('is known while it is active, without its checkout, and after its Close', async () => {
    const { engine, work, branch, read } = await open();
    const create = async (title: string) => {
      const { specId, slug, workspaceRoot } = await createSpecificationForTesting(engine, {
        operationId: randomUUID(),
        title,
        created: '2026-10-18',
        archetype: { id: 'minimal', version: 1 },
        target: { kind: 'new-worktree', baseRef: 'HEAD' },
      });

      return { specId, slug, workspaceRoot, name: git(workspaceRoot, 'branch', '--show-current') };
    };

    const closed = await create('Closed later');
    const lost = await create('Folder removed');
    const { specId, slug } = closed;

    const active = await branch(closed.name);
    expect(active?.specifications).toEqual([
      { specId, record: { slug, title: 'Closed later', location: 'active' } },
    ]);
    expect(active?.worktree).toMatchObject({ kind: 'linked', managed: true });
    expect((await branch('main'))?.specifications).toEqual([]);

    await closeSpecification(engine, { operationId: randomUUID(), specId });
    const archived = await branch(closed.name);
    expect(archived?.specifications).toEqual([
      { specId, record: { slug, title: 'Closed later', location: 'archive' } },
    ]);
    expect(archived).not.toHaveProperty('worktree');

    const { head } = (await branch(lost.name))!;
    await rm(lost.workspaceRoot, { recursive: true, maxRetries: 6, retryDelay: 100 });
    git(work, 'worktree', 'prune');
    expect(await branch(lost.name)).toMatchObject({
      head,
      specifications: [{ specId: lost.specId }],
    });
    expect((await read()).branches.total).toBe(3);
  }, 120_000);
});

describe('a large repository', () => {
  it('asks Git as often for many branches as for a few, and lists the newest ones', async () => {
    const { engine, work, sandbox, commits, read } = await open();
    const [first, second] = [commits('main', 'first'), commits('main', 'second')];
    git(work, 'branch', 'few', first);
    git(work, 'update-ref', 'refs/heads/main', second);
    git(work, 'worktree', 'add', '-q', '--detach', join(sandbox, 'one'), commits('main', 'a'));
    const few = await countGit(engine);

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

    expect(await countGit(engine)).toBe(few);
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
    const tip = commits('main', 'one', 'two', 'three');
    const base = git(work, 'rev-parse', 'main');

    expect(countFrom(await readCommitGraph(work, [tip], [base], 3), tip)).toEqual({ count: 3 });
    expect(countFrom(await readCommitGraph(work, [tip], [base], 2), tip)).toEqual({
      count: 2,
      partial: true,
    });
  });
});
