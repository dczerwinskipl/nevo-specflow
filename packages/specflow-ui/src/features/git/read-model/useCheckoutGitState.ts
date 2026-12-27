import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../app/useAppServices';
import { isApiError } from '../../../api';
import { checkoutGitKey } from './keys';
import { readBranchAgain } from './readAgain';

/** How often an open screen reads the checkout again: files change on disk without SpecFlow. */
const REFRESH_MS = 20_000;

/** Whether SpecFlow commits an agent attempt's work now. A failed commit waits for the owner instead. */
export const isCommitRunning = ({
  attempts,
}: Pick<Extract<CheckoutGitState, { git: 'on' }>, 'attempts'>): boolean =>
  attempts.some(({ state }) => state === 'commit-pending') &&
  !attempts.some(({ state }) => state === 'commit-failed');

const operationOf = (state: CheckoutGitState | undefined) =>
  state?.git === 'on' && state.operation
    ? `${state.operation.kind}:${state.operation.startedBy}`
    : undefined;

const isStartedInGit = (state: CheckoutGitState) =>
  state.git === 'on' && state.operation?.startedBy === 'git';

/**
 * Reads the Git state. A Git operation starts and ends in a terminal without SpecFlow, and no event
 * says so: when the answer differs from the last one in that, what the workflow and the branch offer is
 * read again. The branch only for one of Git: SpecFlow's own is followed by its command.
 */
async function readCheckout(
  specId: string,
  read: () => Promise<CheckoutGitState>,
  client: QueryClient,
): Promise<CheckoutGitState> {
  const before = client.getQueryData<CheckoutGitState>(checkoutGitKey(specId));
  const state = await read();
  if (before !== undefined && operationOf(before) !== operationOf(state)) {
    void client.invalidateQueries({ queryKey: ['workflow'] });
    void client.invalidateQueries({ queryKey: ['specifications', specId] });
    if (isStartedInGit(before) || isStartedInGit(state)) {
      void readBranchAgain(client, specId);
    }
  }

  return state;
}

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
    queryFn: ({ signal, client }) =>
      readCheckout(specId, () => checkoutGitApi.state(specId, signal), client),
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
