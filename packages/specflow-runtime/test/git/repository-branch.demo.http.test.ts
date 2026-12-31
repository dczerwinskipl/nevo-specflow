import {
  CommitChangesSchema,
  CommitPatchesSchema,
  RangeChangesSchema,
  WorktreeChangesSchema,
  WorktreePatchesSchema,
  type RangeChanges,
  type WorktreeChanges,
} from '@nevo/specflow-contracts/documents';
import {
  BranchCommitPageSchema,
  BranchComparisonSchema,
  BranchRemoteStateSchema,
  ChangeRequestDetailsSchema,
  ConflictPatchesSchema,
  RepositoryBranchUpdateSchema,
  RepositoryBranchWorktreeSchema,
  SpecChangeRequestsSchema,
  type BranchCommitPage,
  type BranchComparison,
  type BranchRemoteState,
  type ProjectChangeRequests,
  type ProjectRepository,
  type RepositoryBranchUpdate,
  type RepositoryBranchWorktree,
  type SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

let app: Awaited<ReturnType<typeof createRuntimeApp>>;
let repository: ProjectRepository;
let hosted: Extract<ProjectChangeRequests, { readonly status: 'available' }>;

beforeAll(async () => {
  const base = passwordConfig();
  app = await createRuntimeApp(
    {
      ...base,
      authentication: { ...base.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
    },
    { dataMode: 'demo' },
  );
  repository = (await app.inject('/api/repository')).json();
  hosted = (await app.inject('/api/repository/change-requests')).json();
});

afterAll(() => app.close());

const urlOf = (branch: string, path: string) => {
  const [route, query] = path.split('?');

  return `/api/repository/branch/${route}?branch=${encodeURIComponent(branch)}${query ? `&${query}` : ''}`;
};

async function read<T>(schema: TSchema, branch: string, path: string, payload?: object) {
  const url = urlOf(branch, path);
  const response = await app.inject(payload ? { method: 'POST', url, payload } : url);
  expect([url, response.statusCode, response.statusCode === 200 ? '' : response.body]).toEqual([
    url,
    200,
    '',
  ]);
  const body = response.json<T>();
  expect([url, Value.Errors(schema, body)]).toEqual([url, []]);

  return body;
}

const remoteOf = (name: string) =>
  read<Extract<BranchRemoteState, { readonly blockers: unknown }>>(
    BranchRemoteStateSchema,
    name,
    'remote',
  );
const updateOf = (name: string, more = '') =>
  read<RepositoryBranchUpdate>(RepositoryBranchUpdateSchema, name, `update${more}`);
const commitsOf = (name: string, query = 'range=branch') =>
  read<BranchCommitPage>(BranchCommitPageSchema, name, `commits?${query}`);
const comparisonOf = (name: string) =>
  read<BranchComparison>(BranchComparisonSchema, name, 'comparison');
const worktreeOf = (name: string) =>
  read<RepositoryBranchWorktree>(RepositoryBranchWorktreeSchema, name, 'worktree');
const pullsOf = (name: string) =>
  read<SpecChangeRequests>(SpecChangeRequestsSchema, name, 'change-requests');
const refusalOf = async (branch: string, path: string) => {
  const response = await app.inject(urlOf(branch, path));

  return [response.statusCode, response.json<{ code: string }>().code];
};

const kindsOf = ({ blockers }: { readonly blockers: readonly { readonly kind: string }[] }) =>
  blockers.map(({ kind }) => kind);

it('says of each branch what the Repository lists', async () => {
  // Those of a state of their own and a few of the many alike, below the limit of requests.
  const { entries } = repository.branches;
  for (const entry of [...entries.slice(0, 24), ...entries.slice(-2)]) {
    const { name, head, subject, notOnRemote, remoteHead, worktree } = entry;
    const [remote, update, commits, comparison, checkout, pulls] = await Promise.all([
      remoteOf(name),
      updateOf(name),
      commitsOf(name),
      comparisonOf(name),
      worktreeOf(name),
      pullsOf(name),
    ]);
    expect({ name, head: remote.branch?.head, remoteHead: remote.branch?.remoteHead }).toEqual({
      ...{ name, head },
      remoteHead,
    });
    expect([name, update.preview.head, commits.head, comparison.head]).toEqual([
      ...[name, head, head, head],
    ]);
    expect([name, commits.total]).toEqual([name, comparison.commits.total]);
    expect([name, update.preview.relation?.ahead]).toEqual([name, commits.total]);
    if (commits.commits[0]) {
      expect([name, commits.commits[0].subject]).toEqual([name, subject]);
    }

    if (remoteHead !== undefined && notOnRemote && 'count' in notOnRemote) {
      expect([name, remote.branch?.ahead]).toEqual([name, notOnRemote.count]);
    }

    expect([name, checkout.state]).toEqual([
      name,
      worktree ? (worktree.missing ? 'missing' : 'present') : 'none',
    ]);
    if (checkout.state !== 'none') {
      expect(checkout.worktree).toEqual(worktree);
    }

    if (checkout.state === 'present') {
      expect([name, checkout.head]).toEqual([name, worktree?.rebasing ? undefined : head]);
    }

    if (pulls.status !== 'available') {
      throw new Error(pulls.status);
    }

    expect([name, pulls.changeRequests.filter(({ state }) => state === 'open')]).toEqual([
      name,
      hosted.changeRequests
        .filter(({ fork, branch }) => !fork && branch === name)
        .map(({ number, title, base, draft, headCommit }): unknown =>
          expect.objectContaining({ number, title, base, draft, headCommit }),
        ),
    ]);
    for (const { number } of pulls.changeRequests) {
      await read(ChangeRequestDetailsSchema, name, `change-requests/${number}`);
    }
  }
});

it('shows a branch that is checked out nowhere', async () => {
  const name = 'fix/retry-after-timeout';
  expect((await remoteOf(name)).branch).toMatchObject({
    ...{ state: 'unpublished', outgoing: { code: 3, records: 0 } },
  });
  expect(await worktreeOf(name)).toEqual({ state: 'none' });
  expect(await refusalOf(name, 'worktree/changes')).toEqual([503, 'SPEC_SOURCE_UNAVAILABLE']);
  const { commits } = await commitsOf(name);
  const one = commits[0]!;
  const changes = await read<{ readonly files: readonly { readonly path: string }[] }>(
    CommitChangesSchema,
    name,
    `commits/${one.sha}/changes`,
  );
  expect(changes.files.length).toBeGreaterThan(0);
  expect(
    await read(CommitPatchesSchema, name, `commits/${one.sha}/patches`, {
      readKey: '0'.repeat(32),
      files: [{ path: changes.files[0]!.path }],
    }),
  ).toMatchObject({ files: [{ state: 'patch' }] });
  const comparison = await comparisonOf(name);
  if (comparison.integration.state !== 'changes') {
    throw new Error(comparison.integration.state);
  }

  const range = await read<RangeChanges>(
    RangeChangesSchema,
    name,
    `compare/${comparison.integration.base}/${comparison.head}/changes`,
  );
  expect(range.files.map(({ path }) => path)).toEqual(comparison.integration.paths);
});

it('shows uncommitted files in a folder SpecFlow did not make, and a conflict', async () => {
  const name = 'docs/style-guide';
  expect(await worktreeOf(name)).toMatchObject({
    ...{ state: 'present', uncommittedFiles: 2, canViewWorktree: true },
    worktree: { name: 'style-guide', managed: false },
  });
  const { files } = await read<WorktreeChanges>(WorktreeChangesSchema, name, 'worktree/changes');
  expect(files).toHaveLength(2);
  expect(
    await read(WorktreePatchesSchema, name, 'worktree/patches', {
      readKey: '0'.repeat(32),
      files: files.map(({ path }) => ({ path })),
    }),
  ).toMatchObject({ files: [{ state: 'patch' }, { state: 'patch' }] });

  const { preview } = await updateOf(name);
  expect(preview.blockers).toMatchObject([{ kind: 'uncommitted-changes', count: 2 }]);
  const { conflicts, head, tip } = await comparisonOf(name);
  expect(conflicts).toEqual({ state: 'exact', paths: ['docs/writing.md'], total: 1 });
  expect(preview.relation?.bothSides).toEqual({ count: 1, paths: ['docs/writing.md'] });
  expect(
    await read(ConflictPatchesSchema, name, 'comparison/conflict-patches', {
      ...{ head, tip, paths: ['docs/writing.md'] },
    }),
  ).toMatchObject({ files: [{ state: 'patch' }] });
  // What the integration branch has can be opened from here.
  const incoming = await commitsOf(name, 'range=incoming');
  expect(incoming.total).toBe(preview.relation?.behind);
  await read(CommitChangesSchema, name, `commits/${incoming.commits[0]!.sha}/changes`);
});

it('tells the merged branches apart', async () => {
  const integrationOf = async (name: string) => (await comparisonOf(name)).integration.state;
  expect(await integrationOf('feature/shell')).toBe('integrated');
  expect(await comparisonOf('feature/search-filters')).toMatchObject({
    commits: { total: 6, merged: [{ reference: '#74', count: 4 }], rest: 2 },
    integration: { state: 'changes' },
  });
  expect(await integrationOf('feature/saved-views')).toBe('unknown');
  // Merged into another branch than the integration branch.
  expect(await integrationOf('fix/release-notes')).toBe('changes');
  expect((await updateOf('feature/shell')).preview.merged).toEqual({ references: ['#73'] });
  expect((await updateOf('feature/saved-views')).preview.mergedUnknown).toBe(true);
});

it('says what stands in the way of a branch', async () => {
  expect(kindsOf((await updateOf('feature/keyboard-navigation')).preview)).toEqual([
    'git-operation-in-progress',
    'uncommitted-changes',
  ]);
  expect(kindsOf((await updateOf('main')).preview)).toEqual(['branch-protected']);
  expect(kindsOf((await updateOf('develop')).preview)).toEqual(['on-integration-branch']);
  expect((await remoteOf('develop')).branch).toMatchObject({ state: 'to-push', ahead: 2 });
  const { preview } = await updateOf('fix/retry-after-timeout', '?from=upstream');
  expect(kindsOf(preview)).toEqual(['not-on-remote']);
  expect(await worktreeOf('feature/legacy')).toMatchObject({ state: 'missing' });
});

it('says which branches SpecFlow does not write to, and leaves their pull requests to the host', async () => {
  const ofSpecification = repository.branches.entries.find(
    ({ specifications, worktree }) =>
      worktree && specifications.some(({ record }) => record?.location === 'active'),
  )!.name;
  for (const [name, kinds] of [
    ['develop', ['on-integration-branch']],
    ['main', ['branch-protected']],
    [ofSpecification, ['specification-branch']],
    ['poprawki/zażółć', ['branch-name-refused']],
  ] as const) {
    expect([name, kindsOf(await remoteOf(name))]).toEqual([name, kinds]);
    const isOffered = name !== ofSpecification;
    const pulls = await pullsOf(name);
    expect([name, pulls]).toMatchObject([name, { can: { push: isOffered, merge: isOffered } }]);
    expect(pulls).not.toHaveProperty('create');
  }

  // These wait for something in their folder.
  expect(kindsOf(await remoteOf('feature/legacy'))).toEqual(['worktree-missing']);
  expect(kindsOf(await remoteOf('feature/keyboard-navigation'))).toEqual([
    'git-operation-in-progress',
  ]);
  expect(await remoteOf('fix/retry-after-timeout')).toMatchObject({
    blockers: [],
    can: { push: true, pull: true },
  });
});

it('pages a very long history and searches it', async () => {
  const name = 'import/old-repository';
  const first = await commitsOf(name, 'range=branch&limit=20');
  expect([first.total, first.commits.length]).toEqual([20_000, 20]);
  const second = await commitsOf(name, `range=branch&limit=20&cursor=${first.nextCursor}`);
  expect(second.commits[0]!.sha).not.toBe(first.commits[0]!.sha);
  const found = await commitsOf(name, `range=branch&q=${first.commits[3]!.sha.slice(0, 12)}`);
  expect(found.commits.map(({ sha }) => sha)).toEqual([first.commits[3]!.sha]);
});

it('refuses a branch that is not there', async () => {
  expect(await refusalOf('feature/none', 'remote')).toEqual([404, 'BRANCH_UPDATE_NOT_FOUND']);
  expect(await refusalOf('feature/none', 'change-requests')).toEqual([
    404,
    'BRANCH_UPDATE_NOT_FOUND',
  ]);
  expect(await refusalOf('feature/none', 'worktree')).toEqual([404, 'COMMIT_NOT_FOUND']);
});
