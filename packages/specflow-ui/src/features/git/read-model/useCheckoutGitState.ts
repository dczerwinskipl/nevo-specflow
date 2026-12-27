import { useQuery } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../app/useAppServices';
import { isApiError } from '../../../api';
import { followCheckout, operationOf } from './followCheckout';
import { checkoutGitKey } from './keys';

/** How often an open screen reads the checkout again: files change on disk without SpecFlow. */
const REFRESH_MS = 20_000;

/** Whether SpecFlow commits an agent attempt's work now. A failed commit waits for the owner instead. */
export const isCommitRunning = ({
  attempts,
}: Pick<Extract<CheckoutGitState, { git: 'on' }>, 'attempts'>): boolean =>
  attempts.some(({ state }) => state === 'commit-pending') &&
  !attempts.some(({ state }) => state === 'commit-failed');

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
    queryKey: checkoutGitKey(specId),
    queryFn: async ({ signal, client }) => {
      const before = client.getQueryData<CheckoutGitState>(checkoutGitKey(specId));
      const state = await checkoutGitApi.state(specId, signal);
      followCheckout(client, specId, before, state);

      return state;
    },
    enabled,
    retry: false,
    refetchInterval: ({ state }) =>
      onlyDuringOperation && operationOf(state.data) === undefined ? false : REFRESH_MS,
    // However recent the last read: what happened meanwhile happened in a terminal.
    refetchOnWindowFocus: 'always',
  });
  // Shown only once it answered: before that, and when no Runtime answered (no code), nothing.
  const code = isApiError(query.error) ? query.error.code : undefined;
  const data: CheckoutGitState | undefined = query.data;
  const unanswered = data === undefined && (query.isPending || code === undefined);

  return {
    ...query,
    hidden: unanswered || code === 'SPEC_SOURCE_UNAVAILABLE' || data?.git === 'off',
    state: data?.git === 'on' ? data : undefined,
  };
}
