// The routes of a branch by its name over the Engine's reads (no Git): who may ask, the name at the
// boundary, what the answers leave out and the refusals. The reads: specflow-engine
// test/branch-by-name.test.ts.
import {
  assertNoSpecificationHere,
  BranchRemoteError,
  BranchUpdateError,
  DocumentError,
  fetchMergedHeads,
  previewNamedUpdate,
  readBranchCommits,
  readBranchComparison,
  readBranchPreview,
  readBranchRemoteState,
  readBranchWorktree,
  readChangeRequestBranch,
  readCheckoutSpecifications,
  readCommitChanges,
  readCommitsBehind,
  readNewChangeRequest,
  readProjectHosting,
  readProposedRanges,
  readProposedWork,
  readWorktreeChanges,
  SpecificationError,
  type BranchRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor, PROJECT } from '../hosting/app.test-support';
import { details, HEAD, list, pull, run } from '../hosting/github/answers.test-support';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  assertNoSpecificationHere: vi.fn(),
  fetchMergedHeads: vi.fn(),
  previewNamedUpdate: vi.fn(),
  readBranchCommits: vi.fn(),
  readBranchComparison: vi.fn(),
  readBranchPreview: vi.fn(),
  readBranchRemoteState: vi.fn(),
  readBranchWorktree: vi.fn(),
  readChangeRequestBranch: vi.fn(),
  readCheckoutSpecifications: vi.fn(),
  readCommitChanges: vi.fn(),
  readCommitsBehind: vi.fn(),
  readNewChangeRequest: vi.fn(),
  readProjectHosting: vi.fn(),
  readProposedRanges: vi.fn(),
  readProposedWork: vi.fn(),
  readWorktreeChanges: vi.fn(),
}));

const NAME = 'feature/a b&c=ż';
const ref = { branch: NAME };
const BASE = '/api/repository/branch';
const at = (path: string, more = '') => `${BASE}/${path}?branch=${encodeURIComponent(NAME)}${more}`;
const SHA = 'a'.repeat(40);
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
const VIEW = ['repository.view'];
const FILES = ['repository.view', 'repository.view-worktree'];
const WRITES = ['spec.push-branch', 'spec.update-branch', 'spec.merge-change-request'];
/** Whatever a caller may do with some Specifications gives nothing here. */
const OF_SPECIFICATIONS = ['spec.view', ...WRITES].map((one) => `${one}@specification`);
const appFor = (granted: readonly string[] = VIEW) => gitAppFor(granted, { engine });
const fetched = vi.fn<typeof fetch>();

const READS = [
  at('remote'),
  at('update'),
  at('commits', '&range=branch'),
  at('comparison'),
  at(`commits/${SHA}/changes`),
  at(`compare/${SHA}/${SHA}/changes`),
  at('worktree'),
  at('worktree/changes'),
  at('change-requests'),
  at('change-requests/540'),
  at('change-requests/540/squash-message'),
];
const readKey = 'c'.repeat(32);
const files = { readKey, files: [{ path: 'a.txt' }] };
const POSTS = [
  { url: at('comparison/conflict-patches'), payload: { head: SHA, tip: SHA, paths: ['a.txt'] } },
  { url: at(`commits/${SHA}/patches`), payload: files },
  { url: at(`compare/${SHA}/${SHA}/patches`), payload: files },
  { url: at('worktree/patches'), payload: files },
];
const every = (app: ReturnType<typeof appFor>) =>
  Promise.all([
    ...READS.map((url) => app.inject(url)),
    ...POSTS.map((post) => app.inject({ method: 'POST', ...post })),
  ]);

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  vi.stubEnv('TEST_TOKEN', 'token');
  vi.mocked(readProjectHosting).mockResolvedValue({
    enabled: true,
    settings: { tokenEnv: { 'github.com': 'TEST_TOKEN' } },
    repository: { host: 'github.com', path: 'team/app' },
  });
  vi.mocked(readChangeRequestBranch).mockResolvedValue({
    root: 'C:/none',
    branch: NAME,
    integration: 'main',
  });
  vi.mocked(readProposedRanges).mockResolvedValue([]);
  vi.mocked(readProposedWork).mockResolvedValue({
    ...{ state: 'not-integrated', reason: 'work-missing' },
  });
  vi.mocked(fetchMergedHeads).mockResolvedValue();
  vi.mocked(assertNoSpecificationHere).mockResolvedValue();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const answers = (body: object) =>
  fetched.mockImplementation(() => Promise.resolve(Response.json(body)));

describe('the routes of a branch by its name', () => {
  it('all need the right to the repository, whatever the caller may do with Specifications', async () => {
    const refused = await every(appFor(OF_SPECIFICATIONS));
    expect(refused.map(({ statusCode }) => statusCode)).toEqual(refused.map(() => 403));
    expect(fetched).not.toHaveBeenCalled();
  });

  it('are unavailable without an Engine', async () => {
    const answered = await every(gitAppFor([...FILES, 'spec.view'], {}));
    expect(answered.map(({ statusCode }) => statusCode)).toEqual(answered.map(() => 503));
  });

  it('take one name of a bounded length', async () => {
    const app = appFor();
    for (const query of [
      '',
      '?branch=',
      `?branch=${'a'.repeat(1025)}`,
      '?branch=a&branch=b',
      '?branch=a&specId=b',
    ]) {
      expect([query, (await app.inject(`${BASE}/remote${query}`)).statusCode]).toEqual([
        query,
        400,
      ]);
    }

    expect(readBranchRemoteState).not.toHaveBeenCalled();
  });
});

describe('a branch by its name', () => {
  const state: BranchRemoteState = {
    remote: { name: 'origin' },
    fetch: { failure: { kind: 'other', detail: 'C:/work/app/.git is not there' } },
    integration: { branch: 'main', ref: 'origin/main' },
    branch: {
      name: NAME,
      head: SHA,
      state: 'unpublished',
      outgoing: { code: 1, records: 0, commits: [] },
      incoming: { total: 0, commits: [] },
    },
    blockers: [],
  };

  it('is offered what the caller may do at the project, and what Git printed to who may fetch', async () => {
    vi.mocked(readBranchRemoteState).mockResolvedValue(state);
    answers(list([]));

    const response = await appFor([...VIEW, ...OF_SPECIFICATIONS]).inject(at('remote'));
    expect(response.json()).toEqual({
      ...state,
      fetch: { failure: { kind: 'other' } },
      can: { fetch: false, push: false, pull: false, pullIntegration: false },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(vi.mocked(readBranchRemoteState).mock.lastCall?.slice(1)).toEqual([
      ref,
      { commits: true, merged: [] },
    ]);

    const more = [...VIEW, ...WRITES, 'repository.fetch', 'project-git.integrate'];
    expect((await appFor(more).inject(at('remote'))).json()).toMatchObject({
      fetch: state.fetch,
      can: { fetch: true, push: true, pull: true, pullIntegration: true },
    });
  });

  it('has a preview an update can use, unless it is the one against its own remote', async () => {
    const preview = {
      branch: NAME,
      head: SHA,
      integration: { branch: 'main', source: 'configured' as const, commit: SHA },
      blockers: [],
    };
    const update = { ...preview, fingerprint: 'f'.repeat(64) };
    vi.mocked(readBranchPreview).mockResolvedValue(preview);
    vi.mocked(previewNamedUpdate).mockImplementation(async (_engine, _ref, merged) => {
      await merged?.();

      return update;
    });
    answers(list([]));

    const app = appFor([...VIEW, ...WRITES]);
    expect((await app.inject(at('update', '&from=upstream'))).json()).toEqual({
      kind: 'preview',
      preview,
      canUpdate: false,
      canCompare: true,
    });
    // Its own counterpart on the remote knows nothing of a merge into another branch.
    expect(fetched).not.toHaveBeenCalled();
    const shown = { kind: 'preview', preview: update, canCompare: true };
    expect((await app.inject(at('update'))).json()).toEqual({ ...shown, canUpdate: true });
    expect(fetched).toHaveBeenCalledOnce();
    expect(vi.mocked(readBranchPreview).mock.calls.map((call) => call.slice(1))).toEqual([
      [ref, 'upstream'],
    ]);
    expect((await appFor().inject(at('update'))).json()).toEqual({ ...shown, canUpdate: false });
  });

  it('lists its commits as asked, with what was merged only for what a push sends', async () => {
    const page = { range: 'outgoing' as const, head: SHA, total: 0, commits: [] };
    vi.mocked(readBranchCommits).mockResolvedValue(page);
    answers(list([]));
    const app = appFor();

    const response = await app.inject(at('commits', '&range=outgoing&q=fix&limit=20'));
    expect(response.json()).toEqual({ ...page, canViewChanges: true });
    await app.inject(at('commits', '&range=branch'));
    expect(vi.mocked(readBranchCommits).mock.calls.map(([, asked]) => asked)).toEqual([
      { ...ref, range: 'outgoing', search: 'fix', limit: 20, merged: [] },
      { ...ref, range: 'branch' },
    ]);
  });

  it('is compared strictly: a host that does not answer is not "nothing was merged"', async () => {
    vi.mocked(readBranchComparison).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_BLOCKED', 'There is no integration branch.'),
    );
    fetched.mockRejectedValue(new Error('offline'));

    const response = await appFor().inject(at('comparison'));
    expect(response.statusCode).toBe(409);
    expect(vi.mocked(readBranchComparison).mock.lastCall?.slice(1)).toEqual([ref, 'unknown']);
  });

  it.each([
    ['BRANCH_UPDATE_INVALID', 400],
    ['BRANCH_UPDATE_NOT_FOUND', 404],
    ['BRANCH_UPDATE_UNAVAILABLE', 422],
    ['BRANCH_UPDATE_GIT_OFF', 422],
  ] as const)('that is refused as %s is %d', async (code, status) => {
    const refusal = new BranchUpdateError(code, 'Why.');
    for (const read of [readBranchRemoteState, previewNamedUpdate, readChangeRequestBranch]) {
      vi.mocked(read).mockRejectedValue(refusal);
    }

    const app = appFor();
    for (const path of ['remote', 'update', 'change-requests']) {
      const response = await app.inject(at(path));
      expect([path, response.statusCode, response.json<{ code: string }>().code]).toEqual([
        path,
        status,
        code,
      ]);
    }
  });
});

describe('the files of a branch by its name', () => {
  const worktree = { name: 'by-hand', kind: 'linked', managed: false } as const;
  const changes = {
    repository: 'repo-1',
    readKey,
    readAt: '2026-12-31T10:00:00.000Z',
    totals: { files: 0, additions: 0, deletions: 0 },
    files: [],
  };

  it('that are committed are opened with the access to the repository alone', async () => {
    vi.mocked(readCommitChanges).mockRejectedValue(
      new DocumentError('COMMIT_NOT_FOUND', 'There is no such commit.'),
    );
    const response = await appFor().inject(at(`commits/${SHA}/changes`));
    expect(response.statusCode).toBe(404);
    const [, attempts, asked, sha, , access] = vi.mocked(readCommitChanges).mock.lastCall!;
    expect([attempts, asked, sha, access]).toEqual([undefined, ref, SHA, 'branch']);
  });

  it('that are not committed are counted for everybody and opened only with the right to them', async () => {
    vi.mocked(readBranchWorktree).mockResolvedValue({
      state: 'present',
      worktree,
      uncommittedFiles: 3,
    });
    vi.mocked(readCheckoutSpecifications).mockResolvedValue([]);
    vi.mocked(readWorktreeChanges).mockResolvedValue(changes);

    const viewer = appFor();
    const fact = { state: 'present', worktree, uncommittedFiles: 3 };
    expect((await viewer.inject(at('worktree'))).json()).toEqual({
      ...fact,
      canViewWorktree: false,
    });
    expect((await viewer.inject(at('worktree/changes'))).statusCode).toBe(403);
    expect(readWorktreeChanges).not.toHaveBeenCalled();

    const reader = appFor(FILES);
    expect((await reader.inject(at('worktree'))).json()).toEqual({
      ...fact,
      canViewWorktree: true,
    });
    expect((await reader.inject(at('worktree/changes'))).json()).toEqual(changes);
    expect(vi.mocked(readWorktreeChanges).mock.lastCall?.[1]).toEqual(ref);
  });

  it('that can be the work of a Specification the caller may not see stay closed', async () => {
    vi.mocked(readBranchWorktree).mockResolvedValue({
      state: 'present',
      worktree: { ...worktree, managed: true },
      uncommittedFiles: 1,
    });
    vi.mocked(readCheckoutSpecifications).mockResolvedValue([FOREIGN]);
    const app = appFor([...FILES, 'spec.view']);

    const fact = await app.inject(at('worktree'));
    expect(fact.json()).toMatchObject({ uncommittedFiles: 1, canViewWorktree: false });
    expect(fact.body).not.toContain(FOREIGN);
    const [read, post] = await Promise.all([
      app.inject(at('worktree/changes')),
      app.inject({ method: 'POST', ...POSTS[3]! }),
    ]);
    expect([read.statusCode, post.statusCode]).toEqual([403, 403]);
    expect(read.body).not.toContain(FOREIGN);
  });

  it('stay closed when it cannot be read whose work they are, and are still counted', async () => {
    vi.mocked(readBranchWorktree).mockResolvedValue({
      ...{ state: 'present', worktree, uncommittedFiles: 2 },
    });
    vi.mocked(readCheckoutSpecifications).mockRejectedValue(
      new SpecificationError('SPEC_VALIDATION_ERROR', 'A manifest cannot be read.'),
    );
    const app = appFor([...FILES, 'spec.view']);
    const fact = await app.inject(at('worktree'));
    expect([fact.statusCode, fact.json()]).toEqual([
      200,
      { state: 'present', worktree, uncommittedFiles: 2, canViewWorktree: false },
    ]);
    const answered = await Promise.all([
      app.inject(at('worktree/changes')),
      app.inject({ method: 'POST', ...POSTS[3]! }),
    ]);
    expect(answered.every(({ statusCode }) => statusCode >= 400)).toBe(true);
    expect(readWorktreeChanges).not.toHaveBeenCalled();
  });

  it('are none without a folder', async () => {
    vi.mocked(readBranchWorktree).mockResolvedValue({ state: 'none' });
    expect((await appFor().inject(at('worktree'))).json()).toEqual({ state: 'none' });
    const gone = { ...worktree, missing: true as const };
    vi.mocked(readBranchWorktree).mockResolvedValue({ state: 'missing', worktree: gone });
    expect((await appFor().inject(at('worktree'))).json()).toEqual({
      state: 'missing',
      worktree: gone,
    });
  });
});

describe('the pull requests of a branch by its name', () => {
  it('are answered as those of a Specification, with what the caller may do at the project', async () => {
    answers(list([pull([run('build')])]));
    const range = { base: 'd'.repeat(40), head: HEAD };
    vi.mocked(readProposedRanges).mockResolvedValue([range]);
    vi.mocked(readCommitsBehind).mockResolvedValue(2);

    const response = await appFor([...VIEW, ...OF_SPECIFICATIONS]).inject(at('change-requests'));
    // Whose branch it is does not matter for a caller who may do nothing with it.
    expect(assertNoSpecificationHere).not.toHaveBeenCalled();
    expect(response.json()).toMatchObject({
      status: 'available',
      integration: 'main',
      behind: 2,
      can: { push: false, merge: false },
      changeRequests: [{ number: 540, headCommit: HEAD, range }],
    });
    expect(response.json()).not.toHaveProperty('create');
    expect(vi.mocked(readCommitsBehind).mock.lastCall?.[1]).toEqual(ref);
    expect(vi.mocked(readProposedRanges).mock.lastCall?.[1]).toEqual(ref);
    expect(fetched.mock.lastCall?.[1]?.body).toContain(JSON.stringify(NAME));

    const merger = appFor([...VIEW, 'spec.merge-change-request']);
    expect((await merger.inject(at('change-requests'))).json()).toMatchObject({
      can: { push: false, merge: true },
    });
    expect(readNewChangeRequest).not.toHaveBeenCalled();
  });

  it('say which open one can be closed because its work is in the integration branch', async () => {
    answers(list([pull([run('build')])]));
    const shown = async () =>
      (await appFor().inject(at('change-requests'))).json<{ changeRequests: object[] }>()
        .changeRequests[0];
    const integrated = { state: 'integrated', headCommit: HEAD, tip: SHA } as const;
    vi.mocked(readProposedWork).mockResolvedValueOnce({ ...integrated, localCommits: 2 });
    expect(await shown()).toMatchObject({ integrated: { headCommit: HEAD, localCommits: 2 } });
    expect(vi.mocked(readProposedWork).mock.lastCall?.slice(1)).toMatchObject([
      ...[ref, { headCommit: HEAD }, []],
    ]);
    // Nothing more is asked at the host for it.
    expect(fetched).toHaveBeenCalledOnce();
    vi.mocked(readProposedWork).mockResolvedValueOnce({ ...integrated, localCommits: 0 });
    expect(await shown()).toMatchObject({ integrated: { headCommit: HEAD } });

    vi.mocked(readProposedWork).mockResolvedValueOnce({
      ...{ state: 'not-integrated', reason: 'unknown' },
    });
    expect(await shown()).not.toHaveProperty('integrated');
    vi.mocked(readProposedWork).mockRejectedValueOnce(new Error('Git'));
    expect(await shown()).not.toHaveProperty('integrated');
  });

  it('are offered a new one, and nothing for the branch of a Specification', async () => {
    answers(list([]));
    vi.mocked(readNewChangeRequest).mockResolvedValue('available');
    const app = appFor([...VIEW, ...WRITES]);
    expect((await app.inject(at('change-requests'))).json()).toMatchObject({
      create: 'available',
      can: { push: true, merge: true },
    });
    expect(vi.mocked(readNewChangeRequest).mock.lastCall?.slice(1)).toEqual([ref, []]);

    // It takes no new one here, as a protected one does not. The ones it has are for the host.
    vi.mocked(readNewChangeRequest).mockResolvedValue(undefined);
    const other = (await app.inject(at('change-requests'))).json<object>();
    expect(other).toMatchObject({ can: { push: true, merge: true } });
    expect(other).not.toHaveProperty('create');

    vi.mocked(assertNoSpecificationHere).mockRejectedValue(
      new BranchRemoteError('BRANCH_BLOCKED', ''),
    );
    const blocked = (await app.inject(at('change-requests'))).json<object>();
    expect(blocked).toMatchObject({
      can: { push: false, merge: false, withheld: 'specification' },
    });
    expect(blocked).not.toHaveProperty('create');
  });

  it('have their checks, and none has a number of another branch', async () => {
    const pullOf = (headRefName: string) => details(pull([run('build')], { headRefName }));
    answers(pullOf(NAME));
    const found = await appFor().inject(at('change-requests/540'));
    expect(found.json()).toMatchObject({
      changeRequest: { number: 540 },
      checks: [{ name: 'build' }],
    });

    answers(pullOf('another'));
    const other = await appFor().inject(at('change-requests/540'));
    expect([other.statusCode, other.json<{ code: string }>().code]).toEqual([
      404,
      'CHANGE_REQUEST_NOT_FOUND',
    ]);
  });

  it('are not asked for without a supported host', async () => {
    vi.mocked(readProjectHosting).mockResolvedValue({
      enabled: true,
      settings: { tokenEnv: {} },
      repository: { host: 'git.example.org', path: 'team/app' },
    });
    expect((await appFor().inject(at('change-requests'))).json()).toMatchObject({
      status: 'unavailable',
    });
    expect(fetched).not.toHaveBeenCalled();
  });
});
