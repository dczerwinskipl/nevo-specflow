import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import {
  branchUpdateRefusal,
  type BranchCommit,
  type BranchCommitRange,
  type BranchUpdateApi,
} from '../../branch-update/api';
import { branchUpdateKeys } from '../../read-model';
import { baseOfCommits } from '../model/ranges';
import type { ReadApart } from '../model/selection';

/** Commits a full list reads at once; the next ones come as the reader gets near the last. */
const PAGE = 100;
/** The most the Runtime gives at once, for a read that needs all of them. */
const WHOLE_PAGE = 200;

const isStaleCursor = (error: unknown) =>
  branchUpdateRefusal(error)?.code === 'BRANCH_UPDATE_STALE';

export interface CommitList {
  readonly commits: readonly BranchCommit[] | undefined;
  readonly isFailed: boolean;
  readonly hasMore: boolean;
  readonly isReadingMore: boolean;
  readonly readMore: () => void;
  readonly readAgain: () => void;
}

const readRest = (client: QueryClient, specId: string, range: BranchCommitRange, query: string) =>
  client.resetQueries({ queryKey: branchUpdateKeys.commitList(specId, range, query), exact: true });

/** Every commit of `range`, a page at a time; with `query` only those with this text. */
export function useCommitList(specId: string, range: BranchCommitRange, query: string): CommitList {
  const { branchUpdateApi } = useAppServices();
  const client = useQueryClient();
  const list = useInfiniteQuery({
    queryKey: branchUpdateKeys.commitList(specId, range, query),
    queryFn: ({ signal, pageParam }) =>
      branchUpdateApi.commits(
        specId,
        {
          range,
          limit: PAGE,
          ...(query ? { q: query } : {}),
          ...(pageParam === undefined ? {} : { cursor: pageParam }),
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    // While a longer search is read, the commits of the shorter one stay.
    placeholderData: keepPreviousData,
    retry: false,
  });

  return {
    commits: list.data?.pages.flatMap(({ commits }) => commits),
    isFailed: list.isError && !isStaleCursor(list.error),
    hasMore: list.hasNextPage,
    isReadingMore: list.isFetchingNextPage,
    readMore: () => {
      if (list.isFetching) {
        return;
      }

      // The branch moved since the first page: the list starts again instead of mixing two.
      void list
        .fetchNextPage()
        .then(({ error }) =>
          isStaleCursor(error) ? readRest(client, specId, range, query) : undefined,
        );
    },
    readAgain: () => void list.refetch(),
  };
}

async function wholeRange(
  api: BranchUpdateApi,
  specId: string,
  range: BranchCommitRange,
  signal: AbortSignal,
): Promise<readonly BranchCommit[]> {
  const commits: BranchCommit[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.commits(
      specId,
      { range, limit: WHOLE_PAGE, ...(cursor === undefined ? {} : { cursor }) },
      signal,
    );
    commits.push(...page.commits);
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  return commits;
}

/**
 * Where a range begins: the commit all its changes together are read from. The Runtime names no such
 * commit, so the whole range is read, once for each `head` and only when somebody asks for it.
 */
export function useRangeBase(
  specId: string,
  range: BranchCommitRange,
  head: string | undefined,
): { readonly sha: string } | ReadApart | undefined {
  const { branchUpdateApi } = useAppServices();
  const { data, isError } = useQuery({
    queryKey: branchUpdateKeys.rangeBase(specId, range, head ?? ''),
    queryFn: async ({ signal }) => {
      const sha = baseOfCommits(await wholeRange(branchUpdateApi, specId, range, signal));

      return sha === undefined ? ('missing' as const) : { sha };
    },
    enabled: head !== undefined,
    retry: false,
  });

  return head === undefined ? undefined : (data ?? (isError ? 'failed' : 'reading'));
}

/** One commit by its id, from every range of the branch that can have it. */
export function useNamedCommit(
  specId: string,
  sha: string | undefined,
  { hasRemote }: { readonly hasRemote: boolean },
): BranchCommit | ReadApart | undefined {
  const { branchUpdateApi } = useAppServices();
  const { data, isError } = useQuery({
    queryKey: branchUpdateKeys.commit(specId, sha ?? ''),
    queryFn: async ({ signal }) => {
      const ranges = ['branch', 'incoming', ...(hasRemote ? (['origin'] as const) : [])] as const;
      const answers = await Promise.allSettled(
        ranges.map((range) =>
          branchUpdateApi.commits(specId, { range, q: sha!, limit: 1 }, signal),
        ),
      );
      const found = answers
        .flatMap((answer) => (answer.status === 'fulfilled' ? answer.value.commits : []))
        .find((commit) => commit.sha === sha);
      const failed = answers.find((answer) => answer.status === 'rejected');
      if (!found && failed) {
        throw failed.reason;
      }

      return found ?? ('missing' as const);
    },
    enabled: sha !== undefined,
    retry: false,
  });

  return sha === undefined ? undefined : (data ?? (isError ? 'failed' : 'reading'));
}
