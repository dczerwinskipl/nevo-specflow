import { useState } from 'react';
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../app/useAppServices';
import { isApiError, isReplacedRepository } from '../../../api';
import { followCheckout, operationOf } from './followCheckout';
import type { CheckoutGitApi } from './api';
import { checkoutGitKey } from './keys';
import { useAwaitedRead } from './ownOperation';

/** How often an open screen reads the checkout again: files change on disk without SpecFlow. */
export const CHECKOUT_REFRESH_MS = 20_000;

/**
 * Without data a query forgets its error when it is read again: until that read is there, nothing
 * more is known than before.
 */
export function useKnownError({
  error,
  isPending,
  isFetched,
}: Pick<UseQueryResult, 'error' | 'isPending' | 'isFetched'>): Error | null {
  const [last, setLast] = useState(error);
  if (error !== null && error !== last) {
    setLast(error);
  }

  return isPending && isFetched ? last : error;
}

/** The one read of a checkout's Git state, for the hook below and for a reader that asks by itself. */
export const checkoutGitQuery = (checkoutGitApi: CheckoutGitApi, specId: string) =>
  queryOptions({
    queryKey: checkoutGitKey(specId),
    queryFn: async ({ signal, client }) => {
      const before = client.getQueryData<CheckoutGitState>(checkoutGitKey(specId));
      const state = await checkoutGitApi.state(specId, signal);
      followCheckout(client, specId, before, state);

      return state;
    },
    retry: false,
  });

/**
 * The Git state of a Specification's checkout. `hidden`: Git is off, or this Runtime has no
 * checkout to read (the demo); then nothing about the repository is shown. With
 * `onlyDuringOperation` (a place that shows nothing else of it, such as a Session) it is read again
 * on an interval only while a Git operation is unfinished; focus reads it always.
 */
export function useCheckoutGitState(
  specId: string,
  {
    onlyDuringOperation = false,
    enabled = true,
  }: { readonly onlyDuringOperation?: boolean; readonly enabled?: boolean } = {},
) {
  const { checkoutGitApi } = useAppServices();
  const query = useQuery({
    ...checkoutGitQuery(checkoutGitApi, specId),
    enabled,
    refetchInterval: ({ state }) =>
      onlyDuringOperation && operationOf(state.data) === undefined ? false : CHECKOUT_REFRESH_MS,
    // However recent the last read: what happened meanwhile happened in a terminal.
    refetchOnWindowFocus: 'always',
  });
  const isAwaited = useAwaitedRead(specId, checkoutGitKey(specId))?.holds === true;
  // Shown only once it answered: before that, and when no Runtime answered (no code), nothing.
  const error = useKnownError(query);
  const code = isApiError(error) ? error.code : undefined;
  const data: CheckoutGitState | undefined = query.data;
  const unanswered = data === undefined && code === undefined;

  return {
    ...query,
    /** Read before the page's last operation ended: its files may be committed by now. */
    isAwaited,
    hidden: unanswered || code === 'SPEC_SOURCE_UNAVAILABLE' || data?.git === 'off',
    /** The last read failed: `state` can be of before. The demo has no checkout, which is no failure. */
    isFailed: error !== null && code !== 'SPEC_SOURCE_UNAVAILABLE',
    // What was read before the repository was replaced says nothing about the one there now.
    state: data?.git === 'on' && !isReplacedRepository(query.error) ? data : undefined,
  };
}
