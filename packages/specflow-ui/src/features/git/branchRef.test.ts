import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ApiTransport } from '../../api';
import { createRuntimeBranchUpdateApi, type BranchUpdateApi } from './branch-update/api';
import { useBranchUpdateCommands } from './branch-update/queries';
import { createRuntimeCommitChangesApi } from './changes/api';
import { sourceKey } from './changes/source';
import {
  awaitedRead,
  branchUpdateKeys,
  changedFilesKey,
  changeRequestKeys,
  checkoutGitKey,
  createRuntimeBranchRemoteApi,
  createRuntimeChangeRequestsApi,
  ofBranch,
  readAfterOperation,
  readChangeRequestsAgain,
  readCheckoutAgain,
  readCheckoutAndHostAgain,
  refOf,
  UNCOMMITTED,
  type BranchRef,
  type BranchRemoteApi,
  type ChangeRequestsApi,
} from './read-model';
import { useBranchPush, usePulls } from './remote/queries';

const SPEC = 'nevo-6';
/** A branch with the name of the Specification, and one with a name that looks like a key. */
const SAME_NAME = { branch: SPEC };
const LIKE_A_KEY = { branch: JSON.stringify(SAME_NAME) };
const REFS: readonly BranchRef[] = [SPEC, SAME_NAME, LIKE_A_KEY, { branch: 'nevo-7' }, 'nevo-7'];

/** Every read of a branch that both kinds have, by the name of what is read. */
const keysOf = (ref: BranchRef): Readonly<Record<string, QueryKey>> => ({
  checkout: checkoutGitKey(ref),
  uncommitted: changedFilesKey(ref, UNCOMMITTED),
  commitFiles: changedFilesKey(ref, 'a1'),
  status: branchUpdateKeys.status(ref),
  remote: branchUpdateKeys.remote(ref),
  commits: branchUpdateKeys.commits(ref),
  incoming: branchUpdateKeys.incoming(ref),
  commitList: branchUpdateKeys.commitList(ref, 'branch', ''),
  rangeBase: branchUpdateKeys.rangeBase(ref, 'branch', 'a1'),
  commit: branchUpdateKeys.commit(ref, 'a1'),
  comparison: branchUpdateKeys.comparison(ref, 'a1', 'b2'),
  list: changeRequestKeys.list(ref),
  details: changeRequestKeys.details(ref, 7),
});

const BRANCH = [
  'status',
  'remote',
  'commits',
  'incoming',
  'commitList',
  'rangeBase',
  'commit',
  'comparison',
];

function clientWithAllOf(refs: readonly BranchRef[]) {
  const client = new QueryClient();
  for (const ref of refs) {
    for (const key of Object.values(keysOf(ref))) {
      client.setQueryData(key, 'read');
    }
  }

  return {
    client,
    invalidatedOf: (ref: BranchRef) =>
      Object.entries(keysOf(ref))
        .filter(([, key]) => client.getQueryState(key)?.isInvalidated)
        .map(([name]) => name),
  };
}

describe('the cache of a branch', () => {
  it('has a key of its own for each read of each branch, whichever kind it is', () => {
    const { client } = clientWithAllOf(REFS);

    expect(client.getQueryCache().getAll()).toHaveLength(
      REFS.length * Object.keys(keysOf(SPEC)).length,
    );
  });

  it('keeps the changes of the two kinds apart', () => {
    const keys = REFS.flatMap((ref) => [
      sourceKey({ kind: 'worktree', ...ofBranch(ref) }),
      sourceKey({ kind: 'conflict', ...ofBranch(ref), head: 'a1', tip: 'b2', paths: ['a.ts'] }),
    ]);

    expect(new Set(keys).size).toBe(keys.length);
    expect(REFS.map((ref) => refOf(ofBranch(ref)))).toEqual(REFS);
  });

  it.each([
    ['a Specification', SPEC],
    ['a branch by its name', SAME_NAME],
  ])('reads again after an operation what the operation changed: %s', async (_kind, ref) => {
    const others = REFS.filter((one) => one !== ref);
    const reads = [
      [readCheckoutAgain, ['checkout', 'uncommitted', ...BRANCH, 'list']],
      [readChangeRequestsAgain, ['list', 'details']],
      [readCheckoutAndHostAgain, ['checkout', ...BRANCH, 'list', 'details']],
    ] as const;

    for (const [readAgain, expected] of reads) {
      const { client, invalidatedOf } = clientWithAllOf(REFS);
      await readAgain(client, ref);

      expect(invalidatedOf(ref)).toEqual(expected);
      expect(others.flatMap(invalidatedOf)).toEqual([]);
    }
  });

  it('holds what is shown of a branch until it is read after its own operation alone', () => {
    const { client } = clientWithAllOf(REFS);
    readAfterOperation(client, SAME_NAME, () => readCheckoutAgain(client, SAME_NAME), 'fetch');
    readAfterOperation(client, 'nevo-7', () => readCheckoutAgain(client, SPEC));

    const awaited = (ref: BranchRef) => awaitedRead(client, ref, branchUpdateKeys.remote(ref));
    expect(awaited(SAME_NAME)).toMatchObject({ after: ['fetch'] });
    // Read again too, but nothing was done to it.
    expect(awaited(SPEC)).toBeUndefined();
  });
});

describe('the path of a read of a branch', () => {
  async function pathsOf(ref: BranchRef) {
    const paths: string[] = [];
    const answer = (path: string) => {
      paths.push(path);

      return Promise.resolve({ files: [] });
    };

    const transport = { get: answer, post: answer } as unknown as ApiTransport;
    const updates = createRuntimeBranchUpdateApi(transport);
    const changes = createRuntimeCommitChangesApi(transport);
    const requests = createRuntimeChangeRequestsApi(transport);

    await (typeof ref === 'string' ? updates.status(ref) : updates.statusByName(ref));
    await updates.commits(ref, { range: 'branch', q: 'a&b', cursor: 'c/1', limit: 50 });
    await updates.comparison(ref);
    await createRuntimeBranchRemoteApi(transport).state(ref);
    await requests.list(ref);
    await requests.details(ref, 7);
    await changes.manifest(ref, 'a1');
    await changes.patches(ref, 'a1', { readKey: 'k', files: [] });
    await changes.rangeManifest(ref, 'a1', 'b2');
    await changes.rangePatches(ref, 'a1', 'b2', { readKey: 'k', files: [] });
    await changes.worktreeManifest(ref);
    await changes.worktreePatches(ref, { readKey: 'k', files: [] });
    await changes.conflictPatches(ref, { head: 'a1', tip: 'b2', paths: [] });

    return paths;
  }

  it('is the one of the Specification', async () => {
    expect(await pathsOf('nevo 6')).toEqual([
      '/api/specs/nevo%206/branch-update',
      '/api/specs/nevo%206/branch/commits?range=branch&q=a%26b&cursor=c%2F1&limit=50',
      '/api/specs/nevo%206/branch/comparison',
      '/api/specs/nevo%206/branch/remote',
      '/api/specs/nevo%206/change-requests',
      '/api/specs/nevo%206/change-requests/7',
      '/api/specs/nevo%206/git/commits/a1/changes',
      '/api/specs/nevo%206/git/commits/a1/patches',
      '/api/specs/nevo%206/git/compare/a1/b2/changes',
      '/api/specs/nevo%206/git/compare/a1/b2/patches',
      '/api/specs/nevo%206/git/worktree/changes',
      '/api/specs/nevo%206/git/worktree/patches',
      '/api/specs/nevo%206/branch/comparison/conflict-patches',
    ]);
  });

  it.each([
    ['poprawki/zażółć', 'poprawki%2Fza%C5%BC%C3%B3%C5%82%C4%87'],
    ['a#b', 'a%23b'],
    ['a&b=c', 'a%26b%3Dc'],
    ['100%+1', '100%25%2B1'],
  ])('has the name %s in its query', async (branch, encoded) => {
    const paths = await pathsOf({ branch });

    expect(paths).toEqual([
      `/api/repository/branch/update?branch=${encoded}`,
      `/api/repository/branch/commits?branch=${encoded}&range=branch&q=a%26b&cursor=c%2F1&limit=50`,
      `/api/repository/branch/comparison?branch=${encoded}`,
      `/api/repository/branch/remote?branch=${encoded}`,
      `/api/repository/branch/change-requests?branch=${encoded}`,
      `/api/repository/branch/change-requests/7?branch=${encoded}`,
      `/api/repository/branch/commits/a1/changes?branch=${encoded}`,
      `/api/repository/branch/commits/a1/patches?branch=${encoded}`,
      `/api/repository/branch/compare/a1/b2/changes?branch=${encoded}`,
      `/api/repository/branch/compare/a1/b2/patches?branch=${encoded}`,
      `/api/repository/branch/worktree/changes?branch=${encoded}`,
      `/api/repository/branch/worktree/patches?branch=${encoded}`,
      `/api/repository/branch/comparison/conflict-patches?branch=${encoded}`,
    ]);
    for (const path of paths) {
      expect(new URL(path, 'http://runtime').searchParams.get('branch')).toBe(branch);
    }
  });
});

it('has no write for a branch by its name', () => {
  // Checked by the compiler: each of them takes the id of a Specification alone.
  type Of<Write extends (...input: never) => unknown> = Parameters<Write>[0];

  expectTypeOf<Of<BranchRemoteApi['push' | 'pull']>>().toEqualTypeOf<string>();
  expectTypeOf<
    Of<BranchUpdateApi['update' | 'continue' | 'abort' | 'recover' | 'resolver' | 'stopAndAbort']>
  >().toEqualTypeOf<string>();
  expectTypeOf<
    Of<ChangeRequestsApi['form' | 'create' | 'squashMessage' | 'markReady' | 'merge']>
  >().toEqualTypeOf<string>();
  expectTypeOf<
    Of<typeof useBranchPush | typeof usePulls | typeof useBranchUpdateCommands>
  >().toEqualTypeOf<string>();
  expectTypeOf<Of<BranchRemoteApi['state']>>().toEqualTypeOf<BranchRef>();
});
