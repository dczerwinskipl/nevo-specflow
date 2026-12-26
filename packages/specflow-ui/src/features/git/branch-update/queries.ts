import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { useRef } from 'react';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import { specificationKeys } from '../../specs/read-model';
import { checkoutGitKey } from '../read-model/useCheckoutGitState';
import type { BranchUpdateApi, ContinueChoice } from './api';

export const branchUpdateKeys = {
  all: (specId: string) => ['git', 'branch-update', specId] as const,
  status: (specId: string) => ['git', 'branch-update', specId, 'status'] as const,
  /** The preview of a merge of the branch of the same name on the remote. */
  upstream: (specId: string) => ['git', 'branch-update', specId, 'upstream'] as const,
  /** The branch and the integration branch against the remote (`../remote`). */
  remote: (specId: string) => ['git', 'branch-update', specId, 'remote'] as const,
  readiness: (specId: string, operationId: string, choice: ContinueChoice, basis: string) =>
    [
      'git',
      'branch-update',
      specId,
      'readiness',
      operationId,
      [...choice.include].sort(),
      [...choice.accept].sort(),
      basis,
    ] as const,
  commits: (specId: string) => ['git', 'branch-update', specId, 'commits'] as const,
  incoming: (specId: string) => ['git', 'branch-update', specId, 'incoming'] as const,
  /** Outside `all`: the invalidation after a command never reads it again. */
  progress: (specId: string, operationId: string) =>
    ['git', 'branch-update-progress', specId, operationId] as const,
};

/** While an update runs or an agent resolves, how often a visible screen reads it again. */
const ACTIVE_REFRESH_MS = 5_000;
/** The newest commits the history shows before Show more. */
export const COMMITS_PAGE = 50;
/** How often the status is read while an Update branch request is in flight. */
const PROGRESS_REFRESH_MS = 500;

/**
 * Stages the Engine is changing Git in, without the owner: they end on their own, so the screen
 * follows them and shows Updating.
 */
export const TRANSIENT_STAGES: ReadonlySet<string> = new Set([
  'reserved',
  'merge-initiated',
  'merged-clean',
  'commit-initiated',
  'abort-initiated',
]);

/** An update that changes without the owner: a stage in progress, or an agent's Turn running. */
export function isActive(status: BranchUpdateStatusView | undefined): boolean {
  return (
    status?.kind === 'operation' &&
    (TRANSIENT_STAGES.has(status.operation.stage) || status.readiness?.turnRunning === true)
  );
}

function useBranchUpdateApi(): BranchUpdateApi {
  return useAppServices().branchUpdateApi;
}

/**
 * The branch's status: the preview, or the open update. Read again on focus; polled only while
 * the update is active and the tab is visible (TanStack Query skips background intervals).
 */
export function useBranchUpdateStatus(specId: string) {
  const api = useBranchUpdateApi();

  return useQuery({
    queryKey: branchUpdateKeys.status(specId),
    queryFn: ({ signal }) => api.status(specId, signal),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (isActive(query.state.data) ? ACTIVE_REFRESH_MS : false),
  });
}

/** The preview of a merge of the branch's own upstream, read only while the two have diverged. */
export function useUpstreamStatus(specId: string, enabled: boolean) {
  const api = useBranchUpdateApi();

  return useQuery({
    queryKey: branchUpdateKeys.upstream(specId),
    queryFn: ({ signal }) => api.status(specId, signal, 'upstream'),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
  });
}

/**
 * The stage of the update `operationId` while its request is in flight (`active`): the status read
 * again every half second, apart from the screen's status so the dialog keeps its preview. It names
 * the operation once the Engine reserved it; before that the Engine is still checking the branch.
 * Once it was seen, a status without it (the update completed, the request still answering) says
 * `completed`, never "checking" again. Not read at all while no request is in flight.
 */
export function useBranchUpdateProgress(
  specId: string,
  operationId: string | undefined,
  active: boolean,
): string | undefined {
  const api = useBranchUpdateApi();
  const progress = useQuery({
    queryKey: branchUpdateKeys.progress(specId, operationId ?? ''),
    queryFn: ({ signal }) => api.status(specId, signal),
    enabled: active && operationId !== undefined,
    retry: false,
    refetchInterval: active ? PROGRESS_REFRESH_MS : false,
    gcTime: 0,
  });
  const data = progress.data;
  const seen = useRef<{ operationId?: string; stage?: string }>({});
  if (data?.kind === 'operation' && data.operation.operationId === operationId) {
    seen.current = { operationId, stage: data.operation.stage };
  }

  return seen.current.operationId !== operationId || seen.current.stage === undefined
    ? undefined
    : data?.kind === 'operation'
      ? seen.current.stage
      : 'completed';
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
export function useBranchCommits(specId: string) {
  const api = useBranchUpdateApi();

  return useInfiniteQuery({
    queryKey: branchUpdateKeys.commits(specId),
    queryFn: ({ signal, pageParam }) =>
      api.commits(
        specId,
        {
          range: 'branch',
          limit: COMMITS_PAGE,
          ...(pageParam !== undefined ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    retry: false,
    refetchOnWindowFocus: true,
  });
}

/** What an update brings in (`HEAD..T`), read when the owner opens the list. */
export function useIncomingCommits(specId: string, enabled: boolean) {
  const api = useBranchUpdateApi();

  return useQuery({
    queryKey: branchUpdateKeys.incoming(specId),
    queryFn: ({ signal }) => api.commits(specId, { range: 'incoming', limit: 20 }, signal),
    enabled,
    retry: false,
  });
}

/** After a change of the update: its reads, the checkout's Git state and the commit history. */
export function invalidateAfterBranchUpdate(queryClient: QueryClient, specId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(specId) }),
    queryClient.invalidateQueries({ queryKey: checkoutGitKey(specId) }),
    queryClient.invalidateQueries({ queryKey: specificationKeys.spec(specId) }),
  ]);
}

/** The update's commands, each followed by the invalidation of what it changed. */
export function useBranchUpdateCommands(specId: string) {
  const api = useBranchUpdateApi();
  const queryClient = useQueryClient();
  const onSettled = () => invalidateAfterBranchUpdate(queryClient, specId);

  const commands = {
    update: useMutation({
      mutationFn: (input: Parameters<BranchUpdateApi['update']>[1]) => api.update(specId, input),
      onSettled,
    }),
    continue: useMutation({
      mutationFn: (input: { operationId: string } & Parameters<BranchUpdateApi['continue']>[2]) =>
        api.continue(specId, input.operationId, {
          reviewFingerprint: input.reviewFingerprint,
          include: input.include,
          acceptedAsIs: input.acceptedAsIs,
        }),
      onSettled,
    }),
    abort: useMutation({
      mutationFn: (input: { operationId: string; confirmDestructive: boolean }) =>
        api.abort(specId, input.operationId, { confirmDestructive: input.confirmDestructive }),
      onSettled,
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
      onSettled,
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

/**
 * The working tree while an update is open: a merge in progress is never Clean. The conflicted
 * files and the other changes count; `undefined` when no update is open.
 */
export function useMergeWorkingTree(
  specId: string,
): { readonly state: 'merge'; readonly count: number } | undefined {
  const status = useBranchUpdateStatus(specId).data;
  if (status?.kind !== 'operation') {
    return undefined;
  }

  return {
    state: 'merge',
    count:
      status.operation.conflicts.length +
      (status.readiness?.outsideChanges.length ?? 0) +
      (status.readiness?.included.length ?? 0),
  };
}
