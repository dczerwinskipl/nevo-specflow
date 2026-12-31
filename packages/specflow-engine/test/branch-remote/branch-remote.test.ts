import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { supportsAttrSource } from '../../src/git/attr-source';
import { readBranchAgainstRemote } from '../../src/specs/branch-remote/state';
import {
  fetchProjectRemote,
  pullBranch,
  pullIntegrationBranch,
  pushBranch,
  readBranchRemoteState,
} from '../../src/specs/branch-remote';
import { REMOTE_STATE_RELATIVE_PATH } from '../../src/specs/branch-remote/store';
import {
  continueBranchUpdate,
  previewBranchUpdate,
  readBranchCommits,
  readContinueReadiness,
  readUpdateCommits,
  reviewedAsItIs,
  updateBranch,
} from '../../src/specs/branch-update';
import { readNewChangeRequest } from '../../src/specs/change-requests';
import { inspectCreateOptions } from '../../src/specs/create/inspect/options';
import {
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting,
  installDefinitionsForTesting,
  readRangeChanges,
} from '../../src/testing';
import { openVersionControl } from '../../src/version-control';
import { createGitRemotePort } from '../../src/version-control/remote/git-adapter';

const port = createGitRemotePort();
const origin = { name: 'origin' };
let directory: string;
/** The remote of a SpecFlow project with the shipped definitions, copied for every test. */
let projectRemote: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function commit(root: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '--', path);
  git(root, 'commit', '-m', `change ${path}`);
}

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-branch-remote-')));
  const { bare, work } = await openRepositories();
  await commit(work, '.gitignore', '.nevo/local/\n');
  await commit(
    work,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  await installDefinitionsForTesting(await bootstrapProjectHome(work));
  git(work, 'push', 'origin', 'main');
  projectRemote = bare;
}, 60_000);

afterAll(() => rm(directory, { recursive: true, force: true }));

/** A repository with a bare remote, by default a new one, and a colleague's clone of it. */
async function openRepositories(remote?: string) {
  const sandbox = await mkdtemp(join(directory, 'case-'));
  const bare = join(sandbox, 'origin.git');
  const work = join(sandbox, 'work');
  const colleague = join(sandbox, 'colleague');
  const hooks = join(sandbox, 'no-hooks');
  const configure = (root: string) => {
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'user.email', 'test@example.org');
    git(root, 'config', 'core.hooksPath', hooks);
    // The Engine's Git and this one can read different global settings.
    git(root, 'config', 'core.autocrlf', 'false');
  };

  git(sandbox, 'init', '-b', 'main', work);
  configure(work);
  git(work, 'remote', 'add', 'origin', bare);
  if (remote === undefined) {
    git(sandbox, 'init', '--bare', '-b', 'main', bare);
    await commit(work, 'app.txt', 'base\n');
    git(work, 'push', 'origin', 'main');
  } else {
    await cp(remote, bare, { recursive: true });
    git(work, 'fetch', 'origin');
    git(work, 'reset', '--hard', 'origin/main');
  }

  git(sandbox, 'clone', '-c', 'core.autocrlf=false', bare, colleague);
  configure(colleague);

  return { bare, work, colleague, hooks };
}

const readerOf = (work: string) => () =>
  readBranchAgainstRemote(work, 'origin', { integration: 'main', occupants: [], commits: true });

describe.concurrent('a branch against its remote', { timeout: 120_000 }, () => {
  it('goes from unpublished to in-sync, to-push, to-pull and diverged', async () => {
    const { work, colleague } = await openRepositories();
    const read = readerOf(work);
    git(work, 'switch', '-c', 'feature/a');
    await commit(work, 'specs/active/a/spec.md', 'record\n');
    await commit(work, 'app.txt', 'code\n');
    git(work, 'commit', '--allow-empty', '-m', 'nothing');
    git(work, 'switch', '-c', 'side', 'main');
    await commit(work, 'side.txt', 'side\n');
    git(work, 'switch', 'feature/a');
    git(work, 'merge', '--no-ff', '-m', 'merge side', 'side');

    // Two commits change code, one only a record, one nothing, one is a merge.
    const unpublished = await read();
    expect(unpublished.branch).toMatchObject({
      name: 'feature/a',
      head: git(work, 'rev-parse', 'HEAD'),
      state: 'unpublished',
      outgoing: { code: 4, records: 1 },
      incoming: { total: 0, commits: [] },
    });
    expect(unpublished.branch).not.toHaveProperty('ahead');
    expect(unpublished.branch).not.toHaveProperty('remoteHead');
    expect(unpublished.branch?.outgoing.commits?.[0]).toMatchObject({
      subject: 'merge side',
      merge: true,
    });
    const records = unpublished.branch?.outgoing.commits?.filter(({ recordsOnly }) => recordsOnly);
    expect(records?.map(({ subject }) => subject)).toEqual(['change specs/active/a/spec.md']);

    git(work, 'push', 'origin', 'feature/a');
    expect((await read()).branch).toMatchObject({
      state: 'in-sync',
      outgoing: { code: 0, records: 0, commits: [] },
    });

    const pushed = git(work, 'rev-parse', 'HEAD');
    await commit(work, 'app.txt', 'more\n');
    expect((await read()).branch).toMatchObject({
      state: 'to-push',
      remoteHead: pushed,
      outgoing: { code: 1 },
    });

    git(colleague, 'fetch', 'origin');
    git(colleague, 'switch', 'feature/a');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'push', 'origin', 'feature/a');
    expect(await port.fetch(work, origin)).toEqual({ ok: true });
    const diverged = await read();
    expect(diverged.branch).toMatchObject({
      state: 'diverged',
      remoteHead: git(colleague, 'rev-parse', 'HEAD'),
      incoming: { total: 1 },
    });
    expect(diverged.branch?.incoming.commits).toEqual([
      expect.objectContaining({ subject: 'change theirs.txt' }),
    ]);

    // On another branch of the remote the own commit is not outgoing, but the sides still differ.
    git(work, 'push', 'origin', 'feature/a:refs/heads/other');
    expect((await read()).branch).toMatchObject({
      state: 'diverged',
      ahead: 1,
      outgoing: { code: 0, records: 0, commits: [] },
      incoming: { total: 1 },
    });

    git(work, 'reset', '--hard', 'HEAD~1');
    expect((await read()).branch).toMatchObject({ state: 'to-pull', outgoing: { code: 0 } });
  });

  it('misses what only another branch of the remote has, and not what the integration branch has', async () => {
    const { work, colleague } = await openRepositories();
    const read = async () => (await readerOf(work)()).branch;
    git(work, 'switch', '-c', 'feature/a');
    await commit(work, 'app.txt', 'one\n');
    expect(await read()).not.toHaveProperty('missing');
    git(work, 'push', 'origin', 'feature/a');
    expect(await read()).toMatchObject({ missing: { code: 0, records: 0 } });

    await commit(work, 'app.txt', 'two\n');
    await commit(work, 'specs/active/a/spec.md', 'record\n');
    git(work, 'push', 'origin', 'feature/a:refs/heads/other');
    await commit(work, 'app.txt', 'three\n');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'push', 'origin', 'main');
    git(work, 'fetch', 'origin');
    git(work, 'merge', '--no-ff', '-m', 'merge main', 'origin/main');

    // The merge brought a commit of main, which `ahead` counts and a pull request does not lack.
    expect(await read()).toMatchObject({
      ahead: 5,
      outgoing: { code: 2, records: 0 },
      missing: { code: 3, records: 1 },
    });
  });

  it('has nothing to send again after the host squashed the branch and deleted it', async () => {
    const { work } = await openRepositories();
    git(work, 'switch', '-c', 'feature/a');
    await commit(work, 'app.txt', 'code\n');
    const change = {
      reference: '#1',
      headCommit: git(work, 'rev-parse', 'HEAD'),
      mergeCommit: git(work, 'rev-parse', 'main'),
      base: 'main',
    };
    // Merged from another checkout, and never fetched here.
    const unknown = { ...change, headCommit: 'a'.repeat(40) };
    const outgoing = async (...merged: (typeof change)[]) => {
      const input = { integration: 'main', occupants: [], commits: true, merged };
      const { branch } = await readBranchAgainstRemote(work, 'origin', input);
      expect(branch?.state).toBe('unpublished');

      return [branch?.outgoing.code, branch?.outgoing.commits?.length];
    };

    expect(await outgoing()).toEqual([1, 1]);
    expect(await outgoing(change, unknown)).toEqual([0, 0]);
    await commit(work, 'app.txt', 'more\n');
    expect(await outgoing(change)).toEqual([1, 1]);
  });

  it('fetches without moving a local branch or a file, whatever refspec is configured', async () => {
    const { work, colleague } = await openRepositories();
    const read = readerOf(work);
    git(work, 'config', 'remote.origin.fetch', '+refs/*:refs/*');
    git(work, 'config', 'branch.main.remote', 'origin');
    await commit(work, 'own.txt', 'own\n');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'tag', 'v1');
    git(colleague, 'push', 'origin', 'main', 'v1');
    const local = () => [
      git(work, 'for-each-ref', 'refs/heads', 'refs/tags'),
      git(work, 'status', '--porcelain'),
    ];
    const before = local();

    expect(await port.describe(work, 'main')).toEqual(origin);
    expect(await port.pushesElsewhere(work, origin)).toBe(false);
    git(work, 'config', '--add', 'remote.origin.url', colleague);
    expect(await port.pushesElsewhere(work, origin)).toBe(true);
    git(work, 'config', '--unset', 'remote.origin.url', 'colleague$');
    expect(await port.fetch(work, origin)).toEqual({ ok: true });

    expect(local()).toEqual(before);
    expect((await read()).integration).toEqual({
      branch: 'main',
      ref: 'origin/main',
      local: { ahead: 1, behind: 1 },
    });
  });

  it('forgets a branch deleted on the remote, and keeps the last state when it cannot fetch', async () => {
    const { work, bare } = await openRepositories();
    const read = readerOf(work);
    git(work, 'switch', '-c', 'feature/a');
    git(work, 'push', 'origin', 'feature/a');
    expect((await read()).branch?.state).toBe('in-sync');

    git(bare, 'update-ref', '-d', 'refs/heads/feature/a');
    await port.fetch(work, origin);
    expect((await read()).branch?.state).toBe('unpublished');

    await rename(bare, `${bare}.gone`);
    expect(await port.fetch(work, origin)).toMatchObject({
      ok: false,
      failure: { kind: 'other', detail: expect.stringContaining('origin.git') as string },
    });
    expect((await read()).integration).toMatchObject({ local: { ahead: 0, behind: 0 } });
  });
});

/** {@link openRepositories}, with `work` as a SpecFlow project whose main is on the remote and in the colleague's clone. */
async function openProject() {
  const repositories = await openRepositories(projectRemote);
  const engine = await bootstrapProjectHome(repositories.work);
  const create = (
    title: string,
    into?: { readonly baseRef: string; readonly integrationTargetWorkspaceId: string },
  ) =>
    createSpecificationFromRequestForTesting(engine, {
      title,
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'new-worktree', ...into },
    });

  /** In the project's own checkout, on a new branch: half the Git processes of a worktree. */
  const createHere = async (title: string) => {
    git(repositories.work, 'switch', '-c', `feature/${title.toLowerCase()}`);
    const { workspaces } = await engine.readRegistry();
    const { workspaceId } = workspaces.find(({ kind }) => kind === 'primary')!;

    return createSpecificationFromRequestForTesting(engine, {
      title,
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'existing', workspaceId },
    });
  };

  return { ...repositories, engine, create, createHere };
}

/** A project with a Specification in its own checkout or a `worktree`, on the remote when `published`. */
async function openBranch(
  title: string,
  { published = false, worktree = false }: { published?: boolean; worktree?: boolean } = {},
) {
  const project = await openProject();
  const { engine, create, createHere, bare, work, colleague } = project;
  const { specId, workspaceRoot: root } = await (worktree ? create : createHere)(title);
  const branch = git(root, 'branch', '--show-current');
  const head = () => git(root, 'rev-parse', 'HEAD');
  if (published) {
    git(root, 'push', '--set-upstream', 'origin', branch);
    git(colleague, 'fetch', 'origin');
    git(colleague, 'switch', branch);
  }

  // Git forces every push to a mirror remote.
  git(work, 'config', 'remote.origin.mirror', 'true');

  return {
    ...project,
    specId,
    root,
    branch,
    head,
    remoteHead: () => git(bare, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`),
    push: (publish?: true) =>
      pushBranch(engine, { specId, branch, head: head(), ...(publish ? { publish } : {}) }),
    /** The colleague's next commit, on the remote. */
    publish: async (path: string, content: string) => {
      await commit(colleague, path, content);
      git(colleague, 'push', 'origin', branch);
    },
    upstream: () => previewBranchUpdate(engine, specId, 'upstream'),
    /** Merges the branch of the remote. */
    merge: async () => {
      const operationId = randomUUID();
      const { fingerprint: previewFingerprint } = await previewBranchUpdate(
        engine,
        specId,
        'upstream',
      );
      const request = { specId, operationId, base: 'git' as const, previewFingerprint };

      const result = await updateBranch(engine, { ...request, from: 'upstream' });
      if (result.kind !== 'operation') {
        throw new Error('There was nothing to merge.');
      }

      return result.operation;
    },
  };
}

describe.concurrent('push and pull', { timeout: 120_000 }, () => {
  it('publishes and pushes a branch, unless the caller, a hook or the remote refuses', async () => {
    const { specId, root, branch, head, remoteHead, push, ...project } =
      await openBranch('Published');
    const { engine, bare, work, hooks } = project;

    await expect(push()).rejects.toMatchObject({
      code: 'PUSH_CONFIRMATION_REQUIRED',
      details: { state: { branch: { state: 'unpublished' }, blockers: [] } },
    });
    await expect(
      pushBranch(engine, { specId, branch, head: git(work, 'rev-parse', 'main'), publish: true }),
    ).rejects.toMatchObject({ code: 'PUSH_STALE' });
    expect(remoteHead()).toBe('');

    expect(await push(true)).toMatchObject({
      pushed: true,
      commit: head(),
      state: { branch: { state: 'in-sync' } },
    });
    expect(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(`origin/${branch}`);
    expect(await push()).toMatchObject({ pushed: false });

    await commit(root, 'mine.txt', 'mine\n');
    const published = remoteHead();
    const hook = async (path: string, text: string) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `#!/bin/sh\necho "${text}" >&2\nexit 1\n`, { mode: 0o755 });
    };

    const local = join(hooks, 'pre-push');
    await hook(local, 'lint failed');
    await expect(push()).rejects.toMatchObject({
      code: 'PUSH_REFUSED',
      details: { refusedBy: 'pre-push-hook', detail: 'lint failed' },
    });
    await rm(local);
    await hook(join(bare, 'hooks', 'pre-receive'), 'frozen');
    await expect(push()).rejects.toMatchObject({
      code: 'PUSH_REFUSED',
      details: { refusedBy: 'remote', detail: expect.stringContaining('frozen') as string },
    });
    expect(remoteHead()).toBe(published);
  });

  it('lists all that a push and a pull move, page by page and by a search of the whole range', async () => {
    const { engine, specId, root, head, publish } = await openBranch('Listed', { published: true });
    for (const name of ['one', 'two', 'three']) {
      await commit(root, `${name}.txt`, `${name}\n`);
    }

    await commit(root, 'specs/active/listed/notes.md', 'one more\n');
    await publish('theirs.txt', 'theirs\n');
    await fetchProjectRemote(engine);
    const list = (input: Omit<Parameters<typeof readBranchCommits>[1], 'specId'>) =>
      readBranchCommits(engine, { specId, ...input });
    const subjects = ({ commits }: Awaited<ReturnType<typeof list>>) =>
      commits.map(({ subject, recordsOnly }) => [subject, recordsOnly]);

    const first = await list({ range: 'outgoing', limit: 2 });
    expect(first).toMatchObject({ range: 'outgoing', head: head(), total: 4 });
    expect(first).not.toHaveProperty('integration');
    expect(subjects(first)).toEqual([
      ['change specs/active/listed/notes.md', true],
      ['change three.txt', undefined],
    ]);
    const cursor = first.nextCursor!;
    const last = await list({ range: 'outgoing', limit: 2, cursor });
    expect(subjects(last).map(([subject]) => subject)).toEqual([
      'change two.txt',
      'change one.txt',
    ]);
    expect(last).not.toHaveProperty('nextCursor');

    // The search sees the commits after the first page, in any case, and has pages of its own.
    const found = await list({ range: 'outgoing', limit: 2, search: ' .TXT' });
    expect([found.total, found.commits.length]).toEqual([3, 2]);
    const rest = await list({
      range: 'outgoing',
      limit: 2,
      search: ' .TXT',
      cursor: found.nextCursor!,
    });
    expect(subjects(rest)).toEqual([['change one.txt', undefined]]);
    const byId = last.commits[0]!.sha.slice(0, 12).toUpperCase();
    expect(subjects(await list({ range: 'outgoing', search: byId }))).toEqual([
      ['change two.txt', undefined],
    ]);

    expect(await list({ range: 'origin' })).toMatchObject({
      total: 1,
      commits: [{ subject: 'change theirs.txt' }],
    });

    // What the host merged is not sent again: the list changed, also when the branch did not.
    const headCommit = git(root, 'rev-parse', 'HEAD~2');
    const merged = [{ reference: '#1', headCommit, mergeCommit: headCommit, base: 'main' }];
    await expect(list({ range: 'outgoing', cursor, merged })).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_STALE',
    });
    expect((await list({ range: 'outgoing', merged })).total).toBe(2);
  });

  it('fast-forwards a branch, and never overwrites the remote when both have commits', async () => {
    const { engine, specId, root, branch, head, remoteHead, push, publish } = await openBranch(
      'Pulled',
      { published: true, worktree: true },
    );
    const pull = () => pullBranch(engine, { specId, branch, head: head() });

    await publish('theirs.txt', 'theirs\n');
    await writeFile(join(root, 'notes.txt'), 'mine\n');
    expect(await pull()).toMatchObject({ result: { moved: false, reason: 'dirty' } });
    await rm(join(root, 'notes.txt'));
    expect(await pull()).toMatchObject({
      result: { moved: true, to: remoteHead() },
      state: { branch: { state: 'in-sync' } },
    });

    await publish('theirs.txt', 'more\n');
    await commit(root, 'mine.txt', 'mine\n');
    const theirs = remoteHead();
    await expect(push()).rejects.toMatchObject({
      code: 'PUSH_REJECTED',
      details: { state: { branch: { state: 'diverged', incoming: { total: 1 } } } },
    });
    expect(await port.push(root, origin, { commit: head(), branch })).toEqual({
      kind: 'non-fast-forward',
    });
    expect(remoteHead()).toBe(theirs);
    expect(await pull()).toMatchObject({ result: { moved: false, reason: 'own-commits' } });
  });

  it('merges a diverged branch, and says what that brought', async () => {
    const { specId, root, branch, remoteHead, push, publish, upstream, merge, ...project } =
      await openBranch('Diverged', { published: true });
    const { engine, work } = project;
    await publish('theirs.txt', 'theirs\n');
    await commit(root, 'mine.txt', 'mine\n');
    const theirs = remoteHead();
    await fetchProjectRemote(engine);

    const { relation } = await upstream();
    const incoming = () =>
      readRangeChanges(
        engine,
        specId,
        relation!.mergeBase!,
        theirs,
        () => Promise.resolve(() => false),
        'branch',
      );
    const compares = await supportsAttrSource(process.cwd());
    if (compares) {
      expect((await incoming()).files.map((file) => file.path)).toEqual(['theirs.txt']);
      // Without the remote's branch the same commits are unknown ones.
      git(work, 'update-ref', '-d', `refs/remotes/origin/${branch}`);
      await expect(incoming()).rejects.toMatchObject({ code: 'COMMIT_NOT_FOUND' });
      await fetchProjectRemote(engine);
    }

    const merged = await merge();
    expect(merged).toMatchObject({
      stage: 'completed',
      integration: { branch, source: 'upstream' },
    });
    // What the update brought in, although the branch has it by now.
    expect(await readUpdateCommits(engine, { ...merged, limit: 1 })).toMatchObject({
      total: 1,
      commits: [{ sha: theirs }],
    });
    expect(git(root, 'rev-parse', 'HEAD^2')).toBe(theirs);
    expect(git(root, 'log', '-1', '--format=%s')).toBe(
      `spec(update): merge origin/${branch} into ${branch}`,
    );
    expect((await push()).state).toMatchObject({ branch: { state: 'in-sync' } });
  });

  it('stops a merge at conflicts, and offers none of foreign records or without a remote', async () => {
    const { engine, work, specId, root, publish, upstream, merge } = await openBranch('Stopped', {
      published: true,
    });
    await publish('theirs.txt', 'theirs\n');
    await commit(root, 'theirs.txt', 'mine\n');
    await fetchProjectRemote(engine);
    const stopped = await merge();
    expect(stopped).toMatchObject({
      stage: 'conflicts',
      conflicts: [{ path: 'theirs.txt' }],
    });
    await writeFile(join(root, 'theirs.txt'), 'both\n');
    const id = { specId, operationId: stopped.operationId };
    const readiness = await readContinueReadiness(engine, id);
    const { reviewFingerprint } = readiness;
    const reviewed = reviewedAsItIs(readiness);
    expect(
      await continueBranchUpdate(engine, { ...id, reviewFingerprint, reviewed }),
    ).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
    });

    const [slug] = await readdir(join(root, 'specs', 'active'));
    const record = `specs/active/${slug!}/notes.md`;
    await publish(record, 'theirs\n');
    await fetchProjectRemote(engine);
    expect(await upstream()).toMatchObject({
      blockers: [{ kind: 'spec-records-changed', paths: [record] }],
    });

    git(work, 'remote', 'remove', 'origin');
    expect(await upstream()).toMatchObject({
      blockers: [{ kind: 'not-on-remote', summary: 'The project has no Git remote.' }],
    });
  });

  it('merges the branch of the remote that a rebase replaced, and keeps its own records', async () => {
    const { engine, create, work, colleague } = await openProject();
    const { specId, workspaceRoot: root } = await create('Rebased');
    const branch = git(root, 'branch', '--show-current');
    const head = () => git(root, 'rev-parse', 'HEAD');
    const [slug] = await readdir(join(root, 'specs', 'active'));
    const record = `specs/active/${slug!}/notes.md`;
    git(root, 'add', '-A');
    git(root, 'commit', '--allow-empty', '-m', 'spec records');
    await commit(root, record, 'first\n');
    await commit(root, 'mine.txt', 'mine\n');
    const push = () => pushBranch(engine, { specId, branch, head: head(), publish: true });
    await push();
    const published = head();

    // The host squashes it and keeps the branch, which is rebased here before anything is fetched.
    git(colleague, 'fetch', 'origin');
    git(colleague, 'merge', '--squash', `origin/${branch}`);
    git(colleague, 'commit', '-m', 'Rebased (#1)');
    const mergeCommit = git(colleague, 'rev-parse', 'HEAD');
    const merged = [{ reference: '#1', headCommit: published, mergeCommit, base: 'main' }];
    await commit(work, 'other.txt', 'other\n');
    git(root, 'rebase', '--force-rebase', '--reset-author-date', 'main');
    await commit(root, record, 'second\n');
    await commit(root, 'more.txt', 'more\n');
    git(colleague, 'push', 'origin', 'main');
    await fetchProjectRemote(engine);
    const rebased = head();

    const update = async (from: 'upstream' | 'integration') => {
      const facts = from === 'upstream' ? [] : merged;
      const preview = await previewBranchUpdate(engine, specId, from, facts);
      expect(preview.blockers).toEqual([]);

      return updateBranch(engine, {
        specId,
        operationId: randomUUID(),
        base: 'git',
        previewFingerprint: preview.fingerprint,
        from,
        merged: facts,
      });
    };

    const completed = { operation: { stage: 'completed', outcome: 'merged' } };
    const upstream = () => previewBranchUpdate(engine, specId, 'upstream');

    expect(await readNewChangeRequest(engine, specId, merged)).not.toBe('available');
    expect(await upstream()).toMatchObject({ replacedHere: true });
    expect(await update('upstream')).toMatchObject(completed);
    expect(git(root, 'diff', '--name-only', rebased, 'HEAD')).toBe('');
    expect(git(root, 'merge-base', 'HEAD', published)).toBe(published);
    expect(await update('integration')).toMatchObject(completed);
    expect(await readNewChangeRequest(engine, specId, merged)).toBe('available');
    const { state } = await push();
    expect(state).toMatchObject({ branch: { state: 'in-sync' } });
    expect(state).not.toHaveProperty('closesLocally');

    // Put back by somebody else, a version this branch once had is not its own.
    git(colleague, 'fetch', 'origin');
    git(colleague, 'switch', branch);
    await commit(colleague, record, 'first\n');
    git(colleague, 'push', 'origin', branch);
    git(root, 'commit', '--amend', '--reset-author', '--no-edit');
    expect(await upstream()).toMatchObject({ blockers: [], replacedHere: true });
    await fetchProjectRemote(engine);
    const theirs = await upstream();
    expect(theirs).toMatchObject({
      blockers: [{ kind: 'spec-records-changed', paths: [record] }],
    });
    expect(theirs).not.toHaveProperty('replacedHere');
  });

  it('moves only the branch the caller saw', async () => {
    const { engine, create, createHere, bare, work, colleague } = await openProject();
    const parent = await createHere('Parent');
    const feature = git(parent.workspaceRoot, 'branch', '--show-current');
    git(work, 'push', 'origin', feature);
    git(colleague, 'fetch', 'origin');
    for (const branch of [feature, 'main']) {
      git(colleague, 'switch', branch);
      await commit(colleague, 'theirs.txt', branch);
      git(colleague, 'push', 'origin', branch);
    }

    // Merges into its parent's branch, not into the project's main.
    const { specId, workspaceRoot: root } = await create('Child', {
      baseRef: `refs/heads/${feature}`,
      integrationTargetWorkspaceId: parent.workspaceId,
    });
    const branch = git(root, 'branch', '--show-current');
    const head = git(root, 'rev-parse', 'HEAD');
    git(root, 'push', 'origin', branch);
    git(colleague, 'fetch', 'origin');
    git(colleague, 'switch', branch);
    await commit(colleague, 'more.txt', 'more');
    git(colleague, 'push', 'origin', branch);
    // A second branch at the same commit.
    git(root, 'switch', '-c', 'twin');
    const refs = () => [git(work, 'for-each-ref', 'refs/heads'), git(bare, 'for-each-ref')];
    const before = refs();

    await fetchProjectRemote(engine);
    expect(await readBranchRemoteState(engine, specId, { commits: false })).toMatchObject({
      integration: { branch: feature, pinned: true, local: { ahead: 0, behind: 1 } },
      closesLocally: true,
    });
    await expect(pullIntegrationBranch(engine, { branch: feature })).rejects.toMatchObject({
      code: 'PULL_STALE',
    });
    const seen = { specId, branch, head };
    await expect(pullBranch(engine, seen)).rejects.toMatchObject({ code: 'PULL_STALE' });
    await expect(pushBranch(engine, { ...seen, publish: true })).rejects.toMatchObject({
      code: 'PUSH_STALE',
      details: { state: { branch: { name: 'twin', head } } },
    });
    expect(refs()).toEqual(before);

    const own = await readBranchRemoteState(engine, parent.specId, { commits: false });
    // In the main folder, so a Close has no branch to propose.
    expect(own).toMatchObject({
      integration: { branch: 'main', local: { behind: 1 } },
      closesLocally: true,
    });
    expect(own).not.toHaveProperty('integration.pinned');
  });

  it('fast-forwards the local integration branch, checked out or not', async () => {
    const { engine, bare, work, colleague } = await openProject();
    const main = () => git(work, 'rev-parse', 'main');
    const publish = async (content: string) => {
      await commit(colleague, 'theirs.txt', content);
      git(colleague, 'push', 'origin', 'main');

      return git(colleague, 'rev-parse', 'HEAD');
    };

    const pull = async () => (await pullIntegrationBranch(engine, { branch: 'main' })).result;

    expect(await pull()).toEqual({ moved: false, reason: 'up-to-date' });
    const from = main();
    const first = await publish('one\n');
    expect(await pull()).toEqual({ moved: true, from, to: first });
    expect(git(work, 'status', '--porcelain')).toBe('');

    git(work, 'switch', '-c', 'elsewhere');
    const second = await publish('two\n');
    expect(await pull()).toEqual({ moved: true, from: first, to: second });
    expect([main(), git(work, 'rev-parse', 'HEAD')]).toEqual([second, first]);

    git(work, 'switch', 'main');
    await commit(work, 'own.txt', 'own\n');
    await publish('three\n');
    expect(await pull()).toEqual({ moved: false, reason: 'own-commits' });

    // The remote has main from before the project had a configuration.
    git(bare, 'update-ref', 'refs/heads/main', git(work, 'rev-list', '--max-parents=0', 'main'));
    await fetchProjectRemote(engine);
    await expect(
      openVersionControl(engine).worktrees.plan({ slug: 'a', shortId: '12345678', key: 'nevo-9' }),
    ).rejects.toMatchObject({
      code: 'GIT_BASE_CONFIG_MISSING',
      message:
        'origin/main has no .nevo/config.yaml. Push it, or start from a local branch with --base-ref main.',
    });

    git(work, 'switch', 'elsewhere');
    git(work, 'branch', '-D', 'main');
    expect(await pull()).toEqual({ moved: false, reason: 'no-local-branch' });

    // A remote without the integration branch: the local one is all there is.
    git(work, 'branch', 'main');
    git(bare, 'update-ref', '-d', 'refs/heads/main');
    expect(await pull()).toEqual({ moved: false, reason: 'not-on-remote' });
    expect(await inspectCreateOptions(engine)).toMatchObject({ defaultBaseRef: 'HEAD' });
  });

  it('does not move the integration branch under a worktree that Git still keeps for it', async () => {
    const { engine, work, colleague } = await openProject();
    const from = git(work, 'rev-parse', 'main');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'push', 'origin', 'main');
    git(work, 'switch', '-c', 'elsewhere');
    const linked = join(work, '../linked');
    git(work, 'worktree', 'add', linked, 'main');
    const pull = async () => (await pullIntegrationBranch(engine, { branch: 'main' })).result;

    git(linked, 'bisect', 'start', 'main', 'main~1');
    expect(await pull()).toEqual({ moved: false, reason: 'dirty' });
    git(linked, 'bisect', 'reset');

    git(work, 'worktree', 'lock', linked);
    await rm(linked, { recursive: true });
    expect(await pull()).toEqual({ moved: false, reason: 'busy' });
    expect(git(work, 'rev-parse', 'main')).toBe(from);

    git(work, 'worktree', 'unlock', linked);
    expect(await pull()).toMatchObject({ moved: true, from });
  });

  it('leaves an ignored file alone that the integration branch of the remote now has', async () => {
    const { engine, work, colleague } = await openProject();
    const from = git(work, 'rev-parse', 'main');
    await writeFile(join(work, '.git', 'info', 'exclude'), 'local.env\n');
    await writeFile(join(work, 'local.env'), 'mine\n');
    await commit(colleague, 'local.env', 'theirs\n');
    git(colleague, 'push', 'origin', 'main');
    const pull = async () => (await pullIntegrationBranch(engine, { branch: 'main' })).result;

    const refused = {
      moved: false,
      reason: 'ignored-file-in-the-way',
      paths: ['local.env'],
      count: 1,
    };
    expect(await pull()).toEqual(refused);
    expect(await readFile(join(work, 'local.env'), 'utf8')).toBe('mine\n');
    expect(git(work, 'rev-parse', 'HEAD')).toBe(from);
    expect(git(work, 'status', '--porcelain')).toBe('');

    await rm(join(work, 'local.env'));
    expect(await pull()).toMatchObject({ moved: true, from });
  });
});

describe.concurrent(
  'a project whose local main has commits of its own (#465)',
  { timeout: 120_000 },
  () => {
    const openAhead = async () => {
      const project = await openProject();
      await commit(project.work, 'own.txt', 'own\n');
      git(project.work, 'switch', '-c', 'merged-feature');
      await commit(project.work, 'feature.txt', 'squash-merged before\n');

      return project;
    };

    it('creates and updates a Specification from the branch of the remote', async () => {
      const { engine, create, work, colleague } = await openAhead();
      // Only a fetch can bring this one.
      await commit(colleague, 'theirs.txt', 'theirs\n');
      git(colleague, 'push', 'origin', 'main');
      const published = git(colleague, 'rev-parse', 'HEAD');

      const spec = await create('From origin');
      const root = spec.workspaceRoot;
      // The Engine's own scaffold commit is all the branch has beyond the remote's main.
      expect(git(root, 'rev-parse', 'HEAD~1')).toBe(published);
      const { workspaces } = await engine.readRegistry();
      expect(workspaces.find((entry) => entry.workspaceId === spec.workspaceId)).toMatchObject({
        startedFrom: 'main',
      });
      expect(await inspectCreateOptions(engine)).toMatchObject({
        defaultBaseRef: 'refs/remotes/origin/main',
        defaultBaseConfig: { status: 'usable' },
      });
      const { worktrees } = openVersionControl(engine);
      const planned = { slug: 'planned', shortId: '12345678', key: 'nevo-9' };
      expect(await worktrees.plan({ ...planned, baseRefOverride: 'HEAD' })).toMatchObject({
        baseCommit: git(work, 'rev-parse', 'HEAD'),
        startedFrom: 'merged-feature',
      });
      await expect(
        worktrees.plan({ ...planned, baseRefOverride: 'refs/remotes/fork/main' }),
      ).rejects.toMatchObject({ code: 'BASE_REF_NOT_FOUND' });

      await commit(colleague, 'later.txt', 'later\n');
      git(colleague, 'push', 'origin', 'main');
      await fetchProjectRemote(engine);
      const tip = git(colleague, 'rev-parse', 'HEAD');
      const preview = await previewBranchUpdate(engine, spec.specId);
      expect(preview).toMatchObject({
        blockers: [],
        integration: { branch: 'main', remote: 'origin', commit: tip },
        relation: { ahead: 1, behind: 1 },
      });
      expect(
        await readBranchCommits(engine, { specId: spec.specId, range: 'incoming' }),
      ).toMatchObject({ total: 1, integration: { remote: 'origin', commit: tip } });
      if (await supportsAttrSource(process.cwd())) {
        const incoming = await readRangeChanges(
          engine,
          spec.specId,
          preview.relation!.mergeBase!,
          tip,
          () => Promise.resolve(() => false),
          'branch',
        );
        expect(incoming.files.map((file) => file.path)).toEqual(['later.txt']);
      }

      expect(
        await updateBranch(engine, {
          specId: spec.specId,
          operationId: randomUUID(),
          base: 'git',
          previewFingerprint: preview.fingerprint,
        }),
      ).toMatchObject({ operation: { stage: 'completed', integration: { remote: 'origin' } } });
      expect(git(root, 'log', '-1', '--format=%s %P')).toMatch(
        new RegExp(`^spec\\(update\\): merge origin/main into .* ${tip}$`, 'u'),
      );
    });

    it('starts one from the local main when asked, and offline from what was fetched last', async () => {
      const { engine, create, bare, colleague } = await openAhead();
      await commit(colleague, 'later.txt', 'later\n');
      git(colleague, 'push', 'origin', 'main');
      await fetchProjectRemote(engine);
      const tip = git(colleague, 'rev-parse', 'HEAD');

      const local = await createSpecificationFromRequestForTesting(engine, {
        title: 'From local main',
        archetype: { id: 'minimal', version: 1 },
        target: { kind: 'new-worktree', baseRef: 'main' },
      });
      expect((await previewBranchUpdate(engine, local.specId)).startPoint).toMatchObject({
        status: 'available',
        inLocalIntegration: true,
      });

      // Offline, with no recent attempt to excuse the fetch: the last fetched state is used.
      await rename(bare, `${bare}.gone`);
      await rm(join(engine.context.project.stateRoot, REMOTE_STATE_RELATIVE_PATH));
      const offline = await create('Offline');
      expect(git(offline.workspaceRoot, 'rev-parse', 'HEAD~1')).toBe(tip);
    });
  },
);
