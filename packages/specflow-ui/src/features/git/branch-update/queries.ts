import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useRef } from 'react';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import { specificationKeys } from '../../specs/read-model';
import {
  awaitedRead,
  branchUpdateKeys,
  checkoutGitKey,
  isNamed,
  isUpdatingBranch,
  readAfterOperation,
  readCheckoutAgain,
  whileUpdatingBranch,
  type BranchRef,
  type OwnOperation,
} from '../read-model';
import type { BranchUpdateApi, ContinueChoice, RepositoryBranchUpdate } from './api';

/** While an update runs or an agent resolves, how often a visible screen reads it again. */
const ACTIVE_REFRESH_MS = 5_000;
/** The newest commits the history shows before Show more. */
export const COMMITS_PAGE = 50;
/** How often the stage is read while an Update branch request is in flight. */
const PROGRESS_REFRESH_MS = 500;

/**
 * Stages the Engine is changing Git in, without the owner: they end on their own, so the screen
 * follows them and shows Updating.
 */
export const TRANSIENT_STAGES: ReadonlySet<string> = new Set([
  'reserved',
  'merge-initiated',
  'merged-clean',
  'staging',
  'commit-initiated',
  'abort-initiated',
]);

/** The status of a branch; one by its name has a preview alone: its update is never left open. */
export type BranchStatus = BranchUpdateStatusView | RepositoryBranchUpdate;

/** An update that changes without the owner: a stage in progress, or an agent's Turn running. */
export function isActive(status: BranchStatus | undefined): boolean {
  return (
    status?.kind === 'operation' &&
    (TRANSIENT_STAGES.has(status.operation.stage) || status.readiness?.turnRunning === true)
  );
}

function useBranchUpdateApi(): BranchUpdateApi {
  return useAppServices().branchUpdateApi;
}

/**
 * When the owner comes back, the branch is read however recent the last read is: a conflict is
 * resolved, or an uncommitted file cleared, in the editor. Not under this page's own update, whose
 * dialog shows the preview that was confirmed; the update reads the branch itself at its end.
 */
function useReadOnReturn(ref: BranchRef) {
  const client = useQueryClient();

  return () => (isUpdatingBranch(client, ref) ? false : 'always');
}

/**
 * The branch's status: the preview, or the open update. Read again on focus; polled only while
 * the update is active and the tab is visible (TanStack Query skips background intervals).
 */
export function useBranchUpdateStatus(
  specId: string,
  options?: { readonly enabled?: boolean },
): UseQueryResult<BranchUpdateStatusView>;
export function useBranchUpdateStatus(ref: BranchRef): UseQueryResult<BranchStatus>;
export function useBranchUpdateStatus(
  ref: BranchRef,
  { enabled = true }: { readonly enabled?: boolean } = {},
) {
  const api = useBranchUpdateApi();
  const readOnReturn = useReadOnReturn(ref);

  return useQuery({
    queryKey: branchUpdateKeys.status(ref),
    queryFn: async ({ signal, client }): Promise<BranchStatus> => {
      if (typeof ref !== 'string') {
        return api.statusByName(ref, signal);
      }

      const before = client.getQueryData<BranchUpdateStatusView>(branchUpdateKeys.status(ref));
      const status = await api.status(ref, signal);
      // One of another window, or from before a reload, ended: what follows is the checkout's rule.
      // That rule reads this status again, so a read of the checkout that runs is left to finish.
      // After an operation of this page the checkout is read anyway.
      const isOwn = awaitedRead(client, ref, branchUpdateKeys.status(ref)) !== undefined;
      if (isActive(before) && !isActive(status) && !isOwn) {
        void client.invalidateQueries({ queryKey: checkoutGitKey(ref) }, { cancelRefetch: false });
      }

      return status;
    },
    enabled,
    retry: false,
    refetchOnWindowFocus: readOnReturn,
    refetchInterval: (query) => (isActive(query.state.data) ? ACTIVE_REFRESH_MS : false),
  });
}

/** The preview of a merge of the branch's own upstream, read only while the two have diverged. */
export function useUpstreamStatus(specId: string, enabled: boolean) {
  const api = useBranchUpdateApi();
  const readOnReturn = useReadOnReturn(specId);

  return useQuery({
    queryKey: branchUpdateKeys.upstream(specId),
    queryFn: ({ signal }) => api.status(specId, signal, 'upstream'),
    enabled,
    retry: false,
    refetchOnWindowFocus: readOnReturn,
  });
}

/**
 * The stage of the update `operationId` while its request is in flight (`active`), read every half
 * second; the branch itself is not read for it. `undefined` until the Engine reserved the update: it
 * is still checking the branch. The answer of the request, not the stage, says how it ended.
 */
export function useBranchUpdateProgress(
  specId: string,
  operationId: string | undefined,
  active: boolean,
): string | undefined {
  const api = useBranchUpdateApi();

  return useQuery({
    queryKey: branchUpdateKeys.progress(specId, operationId ?? ''),
    queryFn: ({ signal }) => api.stage(specId, operationId!, signal),
    enabled: active && operationId !== undefined,
    retry: false,
    refetchInterval: active ? PROGRESS_REFRESH_MS : false,
    gcTime: 0,
  }).data?.stage;
}

/**
 * What Continue checks with the owner's choice (paths included, conflicts kept as Git left them).
 * Read only when there is a choice: the status carries the readiness without one. Never polled on
 * its own: it is read again whenever the status's readiness (`basis`, its fingerprint) changes.
 */
export function useContinueReadiness(
  specId: string,
  operationId: string | undefined,
  choice: ContinueChoice,
  basis: string | undefined,
) {
  const api = useBranchUpdateApi();
  const chosen = choice.include.length > 0 || choice.accept.length > 0;

  return useQuery({
    queryKey: branchUpdateKeys.readiness(specId, operationId ?? '', choice, basis ?? ''),
    queryFn: ({ signal }) => api.readiness(specId, operationId!, choice, signal),
    enabled: operationId !== undefined && chosen,
    retry: false,
    refetchOnWindowFocus: true,
    placeholderData: (previous) => previous,
  });
}

/** The branch's own commits (`main..HEAD`), newest first, a page at a time. Never polled. */
export function useBranchCommits(ref: BranchRef, enabled = true) {
  const api = useBranchUpdateApi();

  return useInfiniteQuery({
    queryKey: branchUpdateKeys.commits(ref),
    queryFn: ({ signal, pageParam }) =>
      api.commits(
        ref,
        {
          range: 'branch',
          limit: COMMITS_PAGE,
          ...(pageParam !== undefined ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
  });
}

/**
 * What the branch has that the integration branch does not, of these two commits. Without them, or
 * while an update of the branch is open, there is nothing to compare.
 */
export function useBranchComparison(
  ref: BranchRef,
  { head, tip }: { readonly head: string | undefined; readonly tip: string | undefined },
) {
  const api = useBranchUpdateApi();
  const readOnReturn = useReadOnReturn(ref);

  return useQuery({
    queryKey: branchUpdateKeys.comparison(ref, head ?? '', tip ?? ''),
    queryFn: ({ signal }) => api.comparison(ref, signal),
    enabled: head !== undefined && tip !== undefined,
    retry: false,
    refetchOnWindowFocus: readOnReturn,
  });
}

/** The newest commits an update brings in (`HEAD..T`). */
export function useIncomingCommits(ref: BranchRef, enabled: boolean) {
  const api = useBranchUpdateApi();

  return useQuery({
    queryKey: branchUpdateKeys.incoming(ref),
    queryFn: ({ signal }) => api.commits(ref, { range: 'incoming', limit: 20 }, signal),
    enabled,
    retry: false,
  });
}

/**
 * After a change of the update or a pull: the checkout, the branch, and the Specification's files in
 * them. `after`: the operation, when it succeeded.
 */
export function readAfterBranchUpdate(
  queryClient: QueryClient,
  ref: BranchRef,
  after?: OwnOperation,
): void {
  readAfterOperation(
    queryClient,
    ref,
    () =>
      Promise.all([
        readCheckoutAgain(queryClient, ref),
        ...(isNamed(ref)
          ? []
          : [queryClient.invalidateQueries({ queryKey: specificationKeys.spec(ref) })]),
      ]),
    after,
  );
}

/** The update's commands. Each ends with its answer; what it changed is read again after it. */
export function useBranchUpdateCommands(specId: string) {
  const api = useBranchUpdateApi();
  const queryClient = useQueryClient();
  const onSettled = () => readAfterBranchUpdate(queryClient, specId);
  const onEnded = (_result: unknown, error: Error | null) =>
    readAfterBranchUpdate(queryClient, specId, error ? undefined : 'update');

  const commands = {
    update: useMutation({
      mutationFn: (input: Parameters<BranchUpdateApi['update']>[1]) =>
        whileUpdatingBranch(queryClient, specId, () => api.update(specId, input)),
      onSettled: (_result, error, input) =>
        readAfterBranchUpdate(
          queryClient,
          specId,
          error ? undefined : input.from === 'upstream' ? 'pull-and-merge' : 'update',
        ),
    }),
    continue: useMutation({
      mutationFn: (input: { operationId: string } & Parameters<BranchUpdateApi['continue']>[2]) =>
        whileUpdatingBranch(queryClient, specId, () =>
          api.continue(specId, input.operationId, {
            reviewFingerprint: input.reviewFingerprint,
            include: input.include,
            acceptedAsIs: input.acceptedAsIs,
            reviewed: input.reviewed,
          }),
        ),
      onSettled: (result) =>
        readAfterBranchUpdate(
          queryClient,
          specId,
          result?.stage === 'completed' ? 'update' : undefined,
        ),
    }),
    abort: useMutation({
      mutationFn: (input: { operationId: string; confirmDestructive: boolean }) =>
        api.abort(specId, input.operationId, { confirmDestructive: input.confirmDestructive }),
      onSettled: onEnded,
    }),
    recover: useMutation({
      mutationFn: (input: { operationId: string }) => api.recover(specId, input.operationId),
      onSettled,
    }),
    resolver: useMutation({
      mutationFn: (input: { operationId: string } & Parameters<BranchUpdateApi['resolver']>[2]) => {
        const { operationId, ...body } = input;

        return api.resolver(specId, operationId, body);
      },
      onSettled,
    }),
    stopAndAbort: useMutation({
      mutationFn: (input: {
        operationId: string;
        requestId: string;
        confirmDestructive: boolean;
      }) =>
        api.stopAndAbort(specId, input.operationId, {
          requestId: input.requestId,
          confirmDestructive: input.confirmDestructive,
        }),
      onSettled: onEnded,
    }),
  };

  // One command of the update at a time: a second press before the first one's state reached the
  // screen (a double click) is dropped, never sent.
  const inFlight = useRef(false);
  const once = <TData, TVariables>(
    mutation: UseMutationResult<TData, Error, TVariables>,
  ): UseMutationResult<TData, Error, TVariables> => ({
    ...mutation,
    mutate: (...args) => {
      if (inFlight.current) {
        return;
      }

      inFlight.current = true;
      const [variables, options] = args;
      const settled: typeof options = {
        ...options,
        onSettled: (...result) => {
          inFlight.current = false;
          options?.onSettled?.(...result);
        },
      };
      mutation.mutate(...([variables, settled] as typeof args));
    },
  });

  return {
    update: once(commands.update),
    continue: once(commands.continue),
    abort: once(commands.abort),
    recover: once(commands.recover),
    resolver: once(commands.resolver),
    stopAndAbort: once(commands.stopAndAbort),
  };
}

export type BranchUpdateCommands = ReturnType<typeof useBranchUpdateCommands>;
