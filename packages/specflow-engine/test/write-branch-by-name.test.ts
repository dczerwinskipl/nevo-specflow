// Push, pull and the push of a new change request for a branch by its name, in a real repository with a
// local remote. The reads: branch-by-name.test.ts. Which branch has a Specification:
// project-repository.test.ts.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../src/application';
import { abandonWorkspaceExecutionAdmission, admitWorkspaceExecution } from '../src/execution';
import {
  assertBranchWritable,
  assertNoSpecificationHere,
  previewNamedUpdate,
  pullBranch,
  pushBranch,
  readBranchRemoteState,
  updateNamedBranch,
  type NamedUpdateRequest,
} from '../src/specs/branch-remote';
import type { MergedChange } from '../src/specs/branch-update';
import type { NamedUpdateHooks } from '../src/specs/branch-remote/update';
import {
  publishChangeRequestBranch,
  readChangeRequestDraft,
  readNewChangeRequest,
} from '../src/specs/change-requests';
import {
  bootstrapProjectHome,
  closeJournalPath,
  createSpecificationForTesting,
  createSpecificationScaffold,
  seedCatalogueForTesting,
} from '../src/testing';

vi.setConfig({ testTimeout: 60_000 });

const catalogue = await seedCatalogueForTesting();

let sandbox: string;
let work: string;
let remote: string;
let engine: SpecFlowEngine;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** A commit with `files` on top of `from`, on no branch and in no folder. */
function commit(from: string, subject: string, files: Readonly<Record<string, string>>): string {
  const env = { ...process.env, GIT_INDEX_FILE: join(sandbox, 'index') };
  const plumb = (args: string[], input = '') =>
    execFileSync('git', args, { cwd: work, encoding: 'utf8', input, env }).trim();
  plumb(['read-tree', from]);
  for (const [path, content] of Object.entries(files)) {
    const blob = plumb(['hash-object', '-w', '--stdin'], content);
    plumb(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
  }

  return git(work, 'commit-tree', plumb(['write-tree']), '-p', from, '-m', subject);
}

/** The manifest of a Specification with this slug. */
const recordsOf = (slug: string, location: 'active' | 'archive' = 'active') => {
  const [manifest] = createSpecificationScaffold({
    ...{ catalogue, archetypeId: 'minimal', specId: randomUUID(), title: slug },
    created: '2026-12-31',
  }).files;

  return { [`specs/${location}/${slug}/specification.yaml`]: manifest!.content };
};

const headOf = (branch: string) => git(work, 'rev-parse', `refs/heads/${branch}`);
const remoteHeadOf = (branch: string) =>
  git(remote, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);

/** The branch with one commit of its own, and a second one that only the remote has. */
function behindRemote(
  branch: string,
  from = 'main',
): { readonly head: string; readonly theirs: string } {
  const head = commit(from, 'mine', { [`${branch}.txt`]: 'one\n' });
  const theirs = commit(head, 'theirs', { [`${branch}.txt`]: 'two\n' });
  git(work, 'branch', branch, head);
  git(work, 'push', '-q', 'origin', `${theirs}:refs/heads/${branch}`);

  return { head, theirs };
}

function worktree(branch: string): string {
  const folder = join(sandbox, `of-${branch.replaceAll('/', '-')}`);
  git(work, 'worktree', 'add', '-q', folder, branch);

  return folder;
}

const kindsOf = (refusal: unknown) =>
  (refusal as { details?: { blockers?: { kind: string }[] } }).details?.blockers?.map(
    ({ kind }) => kind,
  );

/** The code of what an action says of the branch as it is now, and its blockers. */
const refused = async (action: Promise<unknown>) =>
  action.then(
    () => ['done'],
    (error: { code: string }) => [error.code, ...(kindsOf(error) ?? [])],
  );

const push = (branch: string) =>
  refused(pushBranch(engine, { branch, head: headOf(branch), publish: true }));
/** Whether a merge and the end of a draft are for the host alone: nothing else is asked first. */
const settle = (branch: string) => refused(assertNoSpecificationHere(engine, { branch }));
const pull = (branch: string, head = headOf(branch)) => pullBranch(engine, { branch, head });

beforeAll(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nevo-write-by-name-')));
  remote = join(sandbox, 'origin.git');
  work = join(sandbox, 'work');
  git(sandbox, 'init', '-q', '--bare', '-b', 'main', remote);
  git(sandbox, 'init', '-q', '-b', 'main', work);
  for (const [name, value] of [
    ['core.autocrlf', 'false'],
    ['core.hooksPath', join(sandbox, 'hooks')],
    ['user.name', 'Test'],
    ['user.email', 'test@example.org'],
    ['maintenance.auto', 'false'],
  ] as const) {
    git(work, 'config', name, value);
  }

  await mkdir(join(sandbox, 'hooks'));
  await mkdir(join(work, '.nevo'));
  await writeFile(join(work, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(work, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n  commits:\n    protectedBranches: [main, "release/*"]\n',
  );
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'initial');
  // A Specification that a branch only inherits, and one that is over.
  const records = { ...recordsOf('of-main'), ...recordsOf('over', 'archive') };
  git(work, 'reset', '-q', '--hard', commit('main', 'records', records));
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', 'origin', 'main');
  engine = await bootstrapProjectHome(work);
}, 60_000);

afterAll(() => rm(sandbox, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

describe('a push', () => {
  it('publishes a branch that is checked out nowhere, and sends what came later', async () => {
    const branch = 'fix/nowhere';
    const head = commit('main', 'one', { 'one.txt': 'one\n' });
    git(work, 'branch', branch, head);
    const main = headOf('main');

    await expect(pushBranch(engine, { branch, head })).rejects.toMatchObject({
      code: 'PUSH_CONFIRMATION_REQUIRED',
      details: { state: { branch: { name: branch, state: 'unpublished' } } },
    });
    expect(remoteHeadOf(branch)).toBe('');
    expect(await pushBranch(engine, { branch, head, publish: true })).toMatchObject({
      pushed: true,
      commit: head,
      state: { branch: { name: branch, state: 'in-sync' }, blockers: [] },
    });
    expect(remoteHeadOf(branch)).toBe(head);
    expect(git(work, 'config', `branch.${branch}.merge`)).toBe(`refs/heads/${branch}`);

    // Somebody committed since the page was read.
    const later = commit(head, 'two', { 'one.txt': 'two\n' });
    git(work, 'update-ref', `refs/heads/${branch}`, later);
    await expect(pushBranch(engine, { branch, head })).rejects.toMatchObject({
      code: 'PUSH_STALE',
      details: { state: { branch: { head: later, state: 'to-push' } } },
    });
    expect(remoteHeadOf(branch)).toBe(head);
    // Whichever comes to it first is the one that pushes.
    const both = [1, 2].map(() => refused(pushBranch(engine, { branch, head: later })));
    expect((await Promise.all(both)).flat().sort()).toEqual(['PUSH_BUSY', 'done']);
    expect(remoteHeadOf(branch)).toBe(later);
    expect([headOf('main'), git(work, 'status', '--porcelain')]).toEqual([main, '']);
  });

  it('shows the pre-push hook the files of the branch, and leaves the uncommitted ones', async () => {
    git(work, 'branch', 'hooked', commit('main', 'hooked', { 'hooked.txt': 'committed\n' }));
    const folder = worktree('hooked');
    await writeFile(join(folder, 'hooked.txt'), 'changed\n');
    const seen = join(sandbox, 'seen').replaceAll('\\', '/');
    await writeFile(join(sandbox, 'hooks/pre-push'), `#!/bin/sh\ncat hooked.txt > "${seen}"\n`, {
      mode: 0o755,
    });
    try {
      expect(await push('hooked')).toEqual(['done']);
    } finally {
      await rm(join(sandbox, 'hooks/pre-push'));
    }

    expect(await readFile(seen, 'utf8')).toBe('changed\n');
    expect(git(remote, 'show', 'hooked:hooked.txt')).toBe('committed');
    expect(git(folder, 'status', '--porcelain')).toBe('M hooked.txt');
  });
});

describe('a branch SpecFlow does not write to', () => {
  it.each<[string, string, Readonly<Record<string, string>>]>([
    ['is protected', 'release/1', {}],
    ['has a name it does not take', 'zażółć', {}],
    ['has a Specification that was never here', 'from-elsewhere', recordsOf('from-elsewhere')],
    ['changed the records of one of the integration branch', 'for-main', recordsOf('of-main')],
  ])('%s', async (_why, branch, files) => {
    const kind = {
      'release/1': 'branch-protected',
      zażółć: 'branch-name-refused',
    }[branch];
    git(work, 'branch', branch, commit('main', 'work', { 'a.txt': 'a\n', ...files }));
    const [head, before] = [headOf(branch), git(remote, 'for-each-ref')];
    const blocked = ['BRANCH_BLOCKED', kind ?? 'specification-branch'];

    expect(await push(branch)).toEqual(['PUSH_BLOCKED', ...blocked.slice(1)]);
    expect(await refused(pull(branch))).toEqual(blocked);
    expect(await refused(assertBranchWritable(engine, { branch }))).toEqual(blocked);
    expect(await readNewChangeRequest(engine, { branch }, [])).toBeUndefined();
    expect(
      await refused(
        publishChangeRequestBranch(engine, {
          ...{ branch, head, base: 'main', push: 'new-branch', merged: [] },
        }),
      ),
    ).toEqual(blocked);
    expect(await readBranchRemoteState(engine, { branch }, { commits: false })).toMatchObject({
      blockers: [{ kind: blocked[1] }],
    });
    expect([headOf(branch), git(remote, 'for-each-ref')]).toEqual([head, before]);
    // A merge of its change request sends nothing from here, and none of them has a page here.
    expect(await settle(branch)).toEqual(['done']);
  });

  it('says of one with files of a Specification that is not here how to go on', async () => {
    git(work, 'branch', 'not-here', commit('main', 'work', recordsOf('not-here')));
    await expect(assertBranchWritable(engine, { branch: 'not-here' })).rejects.toMatchObject({
      details: {
        blockers: [
          {
            kind: 'specification-branch',
            summary: 'The branch changes files of an active specification.',
            remedy: 'Use Git, or work on it through that specification.',
          },
        ],
      },
    });
  });

  it('is every one while a manifest or the record of a Close cannot be read', async () => {
    git(work, 'branch', 'any', commit('main', 'work', { 'any.txt': 'a\n' }));
    const unknown = ['BRANCH_BLOCKED', 'specifications-unknown'];
    const check = async (path: string) => {
      const was = await readFile(path, 'utf8').catch(() => undefined);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, '{');
      try {
        expect(await refused(assertBranchWritable(engine, { branch: 'any' }))).toEqual(unknown);
        expect(await settle('any')).toEqual(['done']);
      } finally {
        await (was === undefined ? rm(path) : writeFile(path, was));
      }
    };

    await check(join(work, 'specs/active/of-main/specification.yaml'));
    await check(closeJournalPath(engine.context, randomUUID()));
    expect(await refused(assertBranchWritable(engine, { branch: 'any' }))).toEqual(['done']);
  });

  it('is the integration branch', async () => {
    expect(await push('main')).toEqual([
      'PUSH_BLOCKED',
      'on-integration-branch',
      'branch-protected',
    ]);
    expect(await refused(pull('main'))).toEqual(['BRANCH_BLOCKED', 'on-integration-branch']);
    // The main folder is on it with an active Specification, whose page has no change requests of it.
    expect(await settle('main')).toEqual(['done']);
  });

  it('is not one with old records of a Specification that is over', async () => {
    git(work, 'branch', 'old', commit('main~1', 'old', recordsOf('over')));
    expect(await refused(assertBranchWritable(engine, { branch: 'old' }))).toEqual(['done']);
  });

  it('is one that was deleted meanwhile', async () => {
    const gone = { branch: 'gone', head: headOf('main') };
    expect(await refused(pushBranch(engine, gone))).toEqual(['BRANCH_UPDATE_NOT_FOUND']);
    expect(await refused(pullBranch(engine, gone))).toEqual(['BRANCH_UPDATE_NOT_FOUND']);
  });
});

describe('a pull', () => {
  it('moves a branch that is checked out nowhere, and only forward', async () => {
    const { head, theirs } = behindRemote('to-pull');
    const files = git(work, 'status', '--porcelain');
    await expect(pull('to-pull', theirs)).rejects.toMatchObject({ code: 'PULL_STALE' });
    expect(headOf('to-pull')).toBe(head);
    expect(await pull('to-pull')).toMatchObject({
      result: { moved: true, from: head, to: theirs },
      state: { branch: { head: theirs, state: 'in-sync' } },
    });
    expect([headOf('to-pull'), git(work, 'status', '--porcelain')]).toEqual([theirs, files]);
    expect((await pull('to-pull')).result).toEqual({ moved: false, reason: 'up-to-date' });

    const mine = behindRemote('both').head;
    const both = commit(mine, 'also mine', { 'both.txt': 'x\n' });
    git(work, 'update-ref', 'refs/heads/both', both);
    expect((await pull('both')).result).toEqual({ moved: false, reason: 'own-commits' });
    expect(headOf('both')).toBe(both);
  });

  it('brings the files of the main folder, unless they changed or an agent works there', async () => {
    const { head, theirs } = behindRemote('in-main-folder', 'main~1');
    git(work, 'checkout', '-q', 'in-main-folder');
    const file = join(work, 'in-main-folder.txt');
    const { primaryWorkspaceId: workspaceId } = await engine.readRegistry();
    const turn = { operationId: randomUUID(), ownerId: 'session-1', binding: 'b'.repeat(64) };
    try {
      await writeFile(file, 'changed\n');
      expect((await pull('in-main-folder')).result).toEqual({ moved: false, reason: 'dirty' });
      expect(await readFile(file, 'utf8')).toBe('changed\n');
      git(work, 'checkout', '-q', '--', '.');

      await admitWorkspaceExecution(engine, turn, { workspaceId });
      expect((await pull('in-main-folder')).result).toEqual({ moved: false, reason: 'busy' });
      expect(await push('in-main-folder')).toEqual(['PUSH_BLOCKED', 'agent-turn']);
      const state = await readBranchRemoteState(
        engine,
        { branch: 'in-main-folder' },
        { commits: false },
      );
      expect(state).not.toHaveProperty('blockers.0.holder');
      expect(headOf('in-main-folder')).toBe(head);
      await abandonWorkspaceExecutionAdmission(engine, turn, { workspaceId });

      expect((await pull('in-main-folder')).result).toMatchObject({ moved: true, to: theirs });
      expect(await readFile(file, 'utf8')).toBe('two\n');
      expect(git(work, 'status', '--porcelain')).toBe('');

      // The active Specifications of the main folder are of the branch it is on.
      git(work, 'branch', 'with-records', 'main');
      git(work, 'checkout', '-q', 'with-records');
      expect(await push('with-records')).toEqual(['PUSH_BLOCKED', 'specification-branch']);
      expect(await settle('with-records')).toEqual(['BRANCH_BLOCKED', 'specification-branch']);
      const own = { branch: 'with-records' };
      await expect(assertBranchWritable(engine, own)).rejects.toMatchObject({
        details: { blockers: [{ remedy: 'Open the specification.' }] },
      });
    } finally {
      git(work, 'checkout', '-q', '-f', 'main');
    }
  });

  it('writes nothing in a worktree SpecFlow does not know', async () => {
    const { head } = behindRemote('by-hand');
    const folder = worktree('by-hand');
    expect(await refused(pull('by-hand'))).toEqual(['BRANCH_BLOCKED', 'worktree-unmanaged']);
    expect([headOf('by-hand'), git(folder, 'status', '--porcelain')]).toEqual([head, '']);
  });
});

describe('an update from the integration branch', () => {
  const TEXT = Array.from({ length: 9 }, (_, index) => `line ${String(index)}\n`);
  const textWith = (line: number, text: string) => TEXT.with(line, `${text}\n`).join('');
  let base: string;
  let tip: string;

  /** A branch from before the newest commit of the integration branch. */
  function behind(branch: string, files: Readonly<Record<string, string>>, from = base): string {
    const head = commit(from, 'mine', files);
    git(work, 'branch', branch, head);

    return head;
  }

  async function update(
    branch: string,
    request: Partial<NamedUpdateRequest> = {},
    hooks?: NamedUpdateHooks,
  ) {
    const { merged = [] } = request;
    const { fingerprint } = await previewNamedUpdate(engine, { branch }, () =>
      Promise.resolve(merged),
    );

    return updateNamedBranch(
      engine,
      { branch, previewFingerprint: fingerprint, ...request },
      hooks,
    );
  }

  /** What an update must leave alone: every ref and worktree, and the files of `folder`. */
  const stateOf = (folder = work) => [
    git(work, 'for-each-ref'),
    git(work, 'worktree', 'list', '--porcelain'),
    git(folder, 'status', '--porcelain'),
    existsSync(git(folder, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD')),
  ];

  beforeAll(() => {
    base = commit(headOf('main'), 'a text', { 'text.txt': TEXT.join(''), 'moved.txt': 'm\n' });
    tip = commit(base, 'theirs', { 'text.txt': textWith(0, 'theirs'), 'new.txt': 'new\n' });
    git(work, 'push', '-q', 'origin', `${tip}:refs/heads/main`);
    git(work, 'fetch', '-q', 'origin');
  });

  it('merges into a branch that is checked out nowhere as Git does in a checkout', async () => {
    const branch = 'update/nowhere';
    const head = behind(branch, { 'text.txt': textWith(8, 'mine') });
    const before = stateOf().slice(1);
    const result = await update(branch);
    expect(result).toEqual({ updated: true, from: head, to: headOf(branch) });
    expect(stateOf().slice(1)).toEqual(before);
    expect(git(work, 'log', '-1', '--format=%P|%an|%ae|%cn|%s', branch)).toBe(
      `${head} ${tip}|Test|test@example.org|Nevo SpecFlow Engine|spec(update): merge origin/main into ${branch}`,
    );
    expect(git(work, 'log', '-1', '--format=%(trailers:only)', branch)).toContain(
      `Nevo-Integration-Commit: ${tip}`,
    );
    expect(git(work, 'reflog', '-1', '--format=%gs', branch)).toContain('commit (merge): ');

    const folder = join(sandbox, 'plain-merge');
    git(work, 'worktree', 'add', '-q', '--detach', folder, head);
    git(folder, 'merge', '-q', '--no-ff', '--no-edit', tip);
    expect(git(work, 'rev-parse', `${branch}^{tree}`)).toBe(
      git(folder, 'rev-parse', 'HEAD^{tree}'),
    );
    git(work, 'worktree', 'remove', '--force', folder);

    expect(await update(branch)).toEqual({ updated: false, reason: 'up-to-date' });
  });

  it('leaves nothing behind when it stops before the branch moves', async () => {
    behind('update/stopped', { 'text.txt': textWith(8, 'mine') });
    const before = stateOf();
    const afterMerged = () => Promise.reject(new Error('stopped'));
    await expect(update('update/stopped', {}, { afterMerged })).rejects.toThrow('stopped');
    expect(stateOf()).toEqual(before);
    expect(await update('update/stopped')).toMatchObject({ updated: true });
  });

  it.each(['nowhere', 'in the main folder'])(
    'leaves nothing of one with conflicts behind, checked out %s',
    async (where) => {
      const branch = `conflicts-${String(where.length)}`;
      // The main folder gets no Specification with it.
      behind(branch, { 'text.txt': textWith(0, 'mine'), 'new.txt': 'also new\n' }, 'main~1');
      if (where !== 'nowhere') {
        git(work, 'checkout', '-q', branch);
      }

      try {
        const before = stateOf();
        expect(await update(branch)).toEqual({
          updated: false,
          reason: 'conflicts',
          paths: ['new.txt', 'text.txt'],
          total: 2,
        });
        expect(stateOf()).toEqual(before);
      } finally {
        git(work, 'checkout', '-q', 'main');
      }
    },
  );

  it('brings the files of the main folder, unless they changed or an agent works there', async () => {
    const branch = 'update/here';
    const head = behind(branch, { 'mine.txt': 'mine\n' }, 'main~1');
    git(work, 'checkout', '-q', branch);
    const { primaryWorkspaceId: workspaceId } = await engine.readRegistry();
    const turn = { operationId: randomUUID(), ownerId: 'session-2', binding: 'b'.repeat(64) };
    const during = (afterMerged: () => Promise<void>) => update(branch, {}, { afterMerged });
    const extra = join(work, 'extra.txt');
    try {
      await writeFile(extra, 'x\n');
      const uncommitted = ['BRANCH_UPDATE_BLOCKED', 'uncommitted-changes'];
      expect(await refused(update(branch))).toEqual(uncommitted);
      await rm(extra);
      // The same between the merge and the move.
      expect(await during(() => writeFile(extra, 'x\n'))).toEqual({
        updated: false,
        reason: 'dirty',
        paths: ['extra.txt'],
      });
      await rm(extra);
      expect(
        await during(async () => {
          await admitWorkspaceExecution(engine, turn, { workspaceId });
        }),
      ).toEqual({ updated: false, reason: 'busy' });
      expect(await refused(update(branch))).toEqual(['BRANCH_UPDATE_BLOCKED', 'agent-turn']);
      await abandonWorkspaceExecutionAdmission(engine, turn);
      expect([headOf(branch), git(work, 'status', '--porcelain')]).toEqual([head, '']);

      expect(await update(branch)).toMatchObject({ updated: true, from: head });
      expect([await readFile(join(work, 'new.txt'), 'utf8'), ...stateOf().slice(2)]).toEqual([
        'new\n',
        '',
        false,
      ]);
    } finally {
      git(work, 'checkout', '-q', '-f', 'main');
    }
  });

  it('is refused when the branch, what it merges or the folder is not what the user saw', async () => {
    const branch = 'update/moved';
    const head = behind(branch, { 'text.txt': textWith(8, 'mine') });
    const { fingerprint } = await previewNamedUpdate(engine, { branch });
    const later = commit(head, 'later', { 'later.txt': 'x\n' });
    const move = (ref: string, to: string) => git(work, 'update-ref', ref, to);
    const stale = ['BRANCH_UPDATE_STALE'];

    move(`refs/heads/${branch}`, later);
    expect(await refused(update(branch, { previewFingerprint: fingerprint }))).toEqual(stale);
    move(`refs/heads/${branch}`, head);
    for (const [ref, to] of [
      [`refs/heads/${branch}`, later],
      ['refs/remotes/origin/main', base],
    ] as const) {
      const was = git(work, 'rev-parse', ref);
      const afterMerged = () => Promise.resolve(void move(ref, to));
      expect(await refused(update(branch, {}, { afterMerged }))).toEqual(stale);
      move(ref, was);
    }

    let folder = '';
    const afterMerged = () => Promise.resolve(void (folder = worktree(branch)));
    expect(await refused(update(branch, {}, { afterMerged }))).toEqual([
      ...['BRANCH_UPDATE_BLOCKED', 'worktree-unmanaged'],
    ]);
    expect(await refused(update(branch))).toEqual(['BRANCH_UPDATE_BLOCKED', 'worktree-unmanaged']);
    expect([headOf(branch), git(folder, 'status', '--porcelain')]).toEqual([head, '']);
  });

  it('leaves branches SpecFlow does not write to alone', async () => {
    behind('release/2', { 'a.txt': 'a\n' });
    behind('update-records', recordsOf('update-records'));
    for (const [branch, kind] of [
      ['main', 'on-integration-branch'],
      ['release/2', 'branch-protected'],
      ['update-records', 'specification-branch'],
    ] as const) {
      const before = headOf(branch);
      expect((await refused(update(branch))).slice(0, 2)).toEqual(['BRANCH_UPDATE_BLOCKED', kind]);
      expect(headOf(branch)).toBe(before);
    }
  });

  it.each([
    ['branch.with-settings.mergeOptions', '-Xours'],
    ['merge.verifySignatures', 'true'],
    ['pull.twohead', 'ours'],
  ])('is refused with %s, which Git follows only in a checkout', async (name, value) => {
    const branch = 'with-settings';
    git(work, 'branch', '-f', branch, commit(base, 'mine', { 'text.txt': textWith(8, 'mine') }));
    git(work, 'config', name, value);
    try {
      expect((await previewNamedUpdate(engine, { branch })).blockers).toMatchObject([
        { kind: 'merge-settings', settings: [name.replace(/[^.]+$/u, (key) => key.toLowerCase())] },
      ]);
      expect(await refused(update(branch))).toEqual(['BRANCH_UPDATE_BLOCKED', 'merge-settings']);
    } finally {
      git(work, 'config', '--unset', name);
    }

    expect((await previewNamedUpdate(engine, { branch })).blockers).toEqual([]);
  });

  it('merges as Git does where a setting changes nothing, and with a driver no file uses', async () => {
    const branch = 'with-driver';
    const blockersOf = async () => (await previewNamedUpdate(engine, { branch })).blockers;
    const refusal = [{ kind: 'merge-settings', settings: ['merge.custom.driver'] }];
    const settings = [
      ['merge.custom.driver', 'false'],
      ['diff.algorithm', 'patience'],
      ['pull.twohead', 'ort'],
    ] as const;
    settings.forEach(([name, value]) => git(work, 'config', name, value));
    try {
      behind(branch, {
        'text.txt': textWith(8, 'mine'),
        '.gitattributes': 'text.txt merge=custom\n',
      });
      expect(await blockersOf()).toMatchObject(refusal);

      git(work, 'branch', '-D', branch);
      behind(branch, { 'text.txt': textWith(8, 'mine'), '.gitattributes': 'b.txt merge=custom\n' });
      expect(await blockersOf()).toEqual([]);
      git(work, 'config', 'merge.default', 'custom');
      expect(await blockersOf()).toMatchObject(refusal);
      git(work, 'config', '--unset', 'merge.default');
      expect(await update(branch)).toMatchObject({ updated: true });
    } finally {
      settings.forEach(([name]) => git(work, 'config', '--unset', name));
    }
  });

  it('follows the attributes of the branch, not of the main folder', async () => {
    const branch = 'with-attributes';
    const head = behind(branch, {
      'text.txt': textWith(8, 'mine'),
      '.gitattributes': 'text.txt merge=binary\n',
    });
    expect(await update(branch)).toMatchObject({ reason: 'conflicts', paths: ['text.txt'] });
    expect(headOf(branch)).toBe(head);
  });

  it('takes squash-merged work into account, and asks when it was taken back', async () => {
    const branch = 'squashed';
    const mine = behind(branch, { 'text.txt': textWith(4, 'mine') });
    const squash = commit(tip, 'squash (#7)', {
      'text.txt': TEXT.with(0, 'theirs\n').with(4, 'mine\n').join(''),
    });
    const revert = commit(squash, 'revert', { 'text.txt': textWith(0, 'theirs') });
    const merged: MergedChange[] = [
      { reference: '#7', headCommit: mine, mergeCommit: squash, base: 'main' },
    ];
    const head = commit(mine, 'more', { 'more.txt': 'x\n' });
    git(work, 'update-ref', `refs/heads/${branch}`, head);
    git(work, 'update-ref', 'refs/remotes/origin/main', revert);
    const line = () => git(work, 'show', `${branch}:text.txt`).split('\n')[4];
    try {
      expect(await refused(update(branch, { merged }))).toEqual([
        'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
      ]);
      expect(headOf(branch)).toBe(head);
      expect(await update(branch, { merged, takenBack: 'remove' })).toMatchObject({
        updated: true,
      });
      expect(line()).toBe('line 4');
      git(work, 'update-ref', `refs/heads/${branch}`, head);
      expect(await update(branch, { merged, takenBack: 'keep' })).toMatchObject({ updated: true });
      expect(line()).toBe('mine');
    } finally {
      git(work, 'update-ref', 'refs/remotes/origin/main', tip);
    }
  });
});

it('sends and moves nothing while the branch is rebased, or its folder is gone', async () => {
  const { head } = behindRemote('rebased');
  const folder = worktree('rebased');
  const onto = commit('main', 'onto', { 'rebased.txt': 'onto\n' });
  expect(() => git(folder, 'rebase', onto)).toThrow();
  const rebasing = 'git-operation-in-progress';
  expect(await push('rebased')).toEqual(['PUSH_BLOCKED', rebasing]);
  expect(await refused(pull('rebased'))).toEqual(['BRANCH_BLOCKED', rebasing]);

  git(folder, 'rebase', '--abort');
  await rm(folder, { recursive: true, maxRetries: 6, retryDelay: 100 });
  expect(await push('rebased')).toEqual(['PUSH_BLOCKED', 'worktree-missing']);
  expect(await refused(pull('rebased'))).toEqual(['BRANCH_BLOCKED', 'worktree-missing']);
  expect([headOf('rebased'), existsSync(folder)]).toEqual([head, false]);
});

describe('a new change request', () => {
  it('starts from the commits, counts every file, and pushes what the user saw', async () => {
    const branch = 'docs/records';
    const head = commit(commit('main', 'one more', { 'specs/readme.md': 'a\n' }), 'and another', {
      'specs/readme.md': 'b\n',
    });
    git(work, 'branch', branch, head);

    const draft = await readChangeRequestDraft(engine, { branch }, []);
    expect(draft).toEqual({
      ...{ branch, head, base: 'main', push: { kind: 'new-branch', commits: 2 } },
      ...{ tasks: [], commits: ['one more', 'and another'], next: false, typedTitles: false },
    });

    const seen = { branch, head, base: 'main', merged: [] };
    expect(await refused(publishChangeRequestBranch(engine, seen))).toEqual([
      'PUSH_CONFIRMATION_REQUIRED',
    ]);
    expect(
      await refused(
        publishChangeRequestBranch(engine, { ...seen, head: headOf('main'), push: 'new-branch' }),
      ),
    ).toEqual(['CHANGE_REQUEST_STALE']);
    expect(remoteHeadOf(branch)).toBe('');
    expect(await publishChangeRequestBranch(engine, { ...seen, push: 'new-branch' })).toEqual({
      pushed: true,
    });
    expect(remoteHeadOf(branch)).toBe(head);

    git(work, 'branch', 'nothing', 'main');
    expect(await readNewChangeRequest(engine, { branch: 'nothing' }, [])).toBe('nothing-new');
  });

  it('waits for the end of a rebase, also when the remote has every commit', async () => {
    const branch = 'in-sync';
    const head = commit('main', 'mine', { 'in-sync.txt': 'mine\n' });
    git(work, 'branch', branch, head);
    git(work, 'push', '-q', 'origin', branch);
    const folder = worktree(branch);
    const publication = { branch, head, base: 'main', merged: [] };
    expect(await publishChangeRequestBranch(engine, publication)).toEqual({ pushed: false });

    const onto = commit('main', 'onto', { 'in-sync.txt': 'onto\n' });
    expect(() => git(folder, 'rebase', onto)).toThrow();
    expect(await readNewChangeRequest(engine, { branch }, [])).toBeUndefined();
    expect(await refused(publishChangeRequestBranch(engine, publication))).toEqual([
      'PUSH_BLOCKED',
      'git-operation-in-progress',
    ]);
    expect(await settle(branch)).toEqual(['done']);
  });

  it('says why the push it needs is blocked', async () => {
    git(work, 'branch', 'folder-gone', commit('main', 'x', { 'gone.txt': 'x\n' }));
    await rm(worktree('folder-gone'), { recursive: true, maxRetries: 6, retryDelay: 100 });
    const publication = {
      ...{ branch: 'folder-gone', head: headOf('folder-gone'), base: 'main', merged: [] },
      push: 'new-branch' as const,
    };
    expect(await refused(publishChangeRequestBranch(engine, publication))).toEqual([
      'PUSH_BLOCKED',
      'worktree-missing',
    ]);
  });
});

it('leaves a merge to the host when the folder of a Specification is gone or on no branch', async () => {
  // It installs the definitions with a commit, which main does not take.
  git(work, 'checkout', '-q', '-b', 'with-definitions');
  const { workspaceRoot } = await createSpecificationForTesting(engine, {
    ...{ operationId: randomUUID(), title: 'Folder removed', created: '2026-12-31' },
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  }).finally(() => git(work, 'checkout', '-q', 'main'));
  const branch = git(workspaceRoot, 'symbolic-ref', '--short', 'HEAD');
  const refusal = ['BRANCH_BLOCKED', 'specification-branch'];
  expect(await settle(branch)).toEqual(refusal);

  git(workspaceRoot, 'checkout', '-q', '--detach');
  expect(await settle(branch)).toEqual(['done']);
  git(workspaceRoot, 'checkout', '-q', branch);
  expect(await settle(branch)).toEqual(refusal);
  git(workspaceRoot, 'bisect', 'start', 'HEAD', 'main~1');
  expect(git(workspaceRoot, 'branch', '--show-current')).toBe('');
  expect(await settle(branch)).toEqual(['done']);
  git(workspaceRoot, 'bisect', 'reset');
  expect(await settle(branch)).toEqual(refusal);

  await rm(workspaceRoot, { recursive: true, maxRetries: 6, retryDelay: 100 });
  expect(await settle(branch)).toEqual(['done']);
  // What sends or moves commits still leaves the branch to its Specification.
  expect(await refused(assertBranchWritable(engine, { branch }))).toEqual(refusal);
  expect(await push(branch)).toEqual(['PUSH_BLOCKED', 'specification-branch', 'worktree-missing']);
  expect(await refused(pull(branch))).toEqual(refusal);
  expect(await readNewChangeRequest(engine, { branch }, [])).toBeUndefined();
});
