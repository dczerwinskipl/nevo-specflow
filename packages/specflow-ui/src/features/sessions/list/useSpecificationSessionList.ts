import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { asApiError } from '../../../api';
import { sessionAssociationKeys } from '../associations/queries';
import { isDefinitiveAssociationRefusal, sessionAssociationsOperation } from '../associations/api';
import { sessionErrorCode } from '../managed/api';
import { loadSessions, type SessionCollection, type SessionListLoad } from './loadSessions';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';

/** What the Specification Sessions list shows (specification-sessions.md). */
export type SpecificationSessionListState =
  | { status: 'loading' }
  | { status: 'failed'; retry: () => void }
  | { status: 'forbidden' }
  /** Sessions are turned off in the project: not a failed read. */
  | { status: 'disabled' }
  | {
      status: 'ready';
      rows: readonly SessionListItem[];
      /** A cursor remains: "Show more" is offered. */
      hasMore: boolean;
      loadingMore: boolean;
      /** The last load spent its requests without a row while a cursor remains. */
      noneInScanned: boolean;
      /** The last "Show more" failed; the button retries the same cursor. */
      loadMoreFailed: boolean;
      /** Follows the cursor once (one press). */
      loadMore: () => Promise<SessionListLoadOutcome>;
    };

/** What one press of "Show more" brought. */
export interface SessionListLoadOutcome {
  /** Rows appended (0 when none arrived or the load failed). */
  arrived: number;
  failed: boolean;
  /** The cursor ended with this load: "Show more" goes away. */
  ended: boolean;
}

/**
 * The paged Session list read of one Specification and collection. Each page of the query is one
 * load ({@link loadSessions}); appended pages stay until an invalidation resets the list to its
 * first page. Once the workspace says Sessions are turned off (`disabled`), nothing is read; a list
 * read refused with `SESSION_DISABLED` says the same. Rows already shown stay through a transient
 * failure, but not through a 403/404: the principal may no longer see them.
 */
export function useSpecificationSessionList(
  specId: string,
  collection: SessionCollection,
  disabled = false,
  /** Only the Sessions of this Task (the Sessions page's Task filter). */
  taskId?: string,
): SpecificationSessionListState {
  const { sessionAssociationsApi, managedSessionsApi } = useAppServices();
  const query = useInfiniteQuery({
    enabled: !disabled,
    queryKey: sessionAssociationKeys.list(specId, collection, taskId),
    queryFn: ({ pageParam, signal }) =>
      loadSessions(sessionAssociationsApi, specId, collection, pageParam, signal, taskId),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: SessionListLoad) => last.nextCursor,
  });
  const { data, dataUpdatedAt, fetchNextPage, refetch } = query;
  const rows = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data]);
  const unknownProvidersKey = useMemo(
    () =>
      [...new Set(rows.filter((row) => row.readiness === 'unknown').map((row) => row.providerId))]
        .sort()
        .join(','),
    [rows],
  );
  // One catalogue read settles all unverified rows together once provider discovery finishes;
  // keyed on each list read (`dataUpdatedAt`) so a failed check can retry on a later list read,
  // while `autoRefetchedScopeRef` bounds automatic refetch to at most once per scope even if the
  // list still reports `unknown` after discovery (preventing a refetch loop).
  const recheckedReadRef = useRef<{ scope: string; updatedAt: number } | undefined>(undefined);
  const autoRefetchedScopeRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const scope = `${specId}:${collection}:${taskId ?? ''}`;
    if (!unknownProvidersKey) {
      recheckedReadRef.current = undefined;
      autoRefetchedScopeRef.current = undefined;

      return;
    }

    if (
      autoRefetchedScopeRef.current === scope ||
      (recheckedReadRef.current?.scope === scope &&
        recheckedReadRef.current.updatedAt === dataUpdatedAt)
    ) {
      return;
    }

    const unknownIds = new Set(unknownProvidersKey.split(','));
    recheckedReadRef.current = { scope, updatedAt: dataUpdatedAt };
    const controller = new AbortController();
    void managedSessionsApi
      .providers({ specId }, controller.signal)
      .then((result) => {
        if (
          !controller.signal.aborted &&
          result.items.some((p) => unknownIds.has(p.providerId) && p.readiness !== 'unknown')
        ) {
          autoRefetchedScopeRef.current = scope;
          void refetch();
        }
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [unknownProvidersKey, dataUpdatedAt, managedSessionsApi, refetch, specId, collection, taskId]);
  const loadMore = useCallback(async (): Promise<SessionListLoadOutcome> => {
    const before = data?.pages.length ?? 0;
    const result = await fetchNextPage({ cancelRefetch: false });
    const pages = result.data?.pages ?? [];
    const failed = result.isFetchNextPageError;
    const added = !failed && pages.length > before ? pages.at(-1) : undefined;

    return {
      arrived: added?.items.length ?? 0,
      failed,
      ended: !!added && added.nextCursor === undefined,
    };
  }, [data, fetchNextPage]);

  if (disabled || sessionErrorCode(query.error) === 'SESSION_DISABLED') {
    return { status: 'disabled' };
  }

  // A refetch refused for good drops the rows read before; a transient failure keeps them.
  if (!data || (query.isError && isDefinitiveAssociationRefusal(query.error))) {
    if (query.isError) {
      return asApiError(query.error, { operation: sessionAssociationsOperation, method: 'GET' })
        ?.status === 403
        ? { status: 'forbidden' }
        : { status: 'failed', retry: () => void refetch() };
    }

    return { status: 'loading' };
  }

  const last = data.pages.at(-1);

  return {
    status: 'ready',
    rows,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    noneInScanned: !!last && last.items.length === 0 && last.nextCursor !== undefined,
    loadMoreFailed: query.isFetchNextPageError,
    loadMore,
  };
}
