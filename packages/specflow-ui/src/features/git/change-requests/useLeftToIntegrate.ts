import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { HostingProvider, SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { gitOperationKey, useChangeRequests } from '../read-model';
import { createsAfter } from './changeRequestView';
import { useCurrentPullRequest, type CurrentPullRequest } from './useCurrentPullRequest';

/** The unfinished Git operation of the checkout; absent: none is. */
export type CheckoutOperation = 'reading' | Pick<GitOperation, 'kind'> | undefined;

/** What finished work still has to integrate before it is closed. */
export type LeftToIntegrate =
  | { readonly kind: 'reading' }
  | { readonly kind: 'open'; readonly pullRequest: CurrentPullRequest }
  | { readonly kind: 'available'; readonly provider: HostingProvider }
  /** `reason`: what a new pull request waits for; absent where none could be created anyway. */
  | { readonly kind: 'waits'; readonly reason?: Message }
  /** Also without a Git host, or when it cannot be asked. */
  | { readonly kind: 'nothing' };

/** The rule of {@link useLeftToIntegrate}. */
export function leftToIntegrate({
  isReading,
  list,
  current,
  operation,
}: {
  /** The first read of the list runs. */
  readonly isReading: boolean;
  readonly list: SpecChangeRequests | undefined;
  readonly current: CurrentPullRequest | 'reading' | undefined;
  readonly operation: CheckoutOperation;
}): LeftToIntegrate {
  if (current !== undefined && current !== 'reading' && current.changeRequest.state === 'open') {
    return { kind: 'open', pullRequest: current };
  }

  if (isReading) {
    return { kind: 'reading' };
  }

  const answer = list?.status === 'available' ? list : undefined;
  if (answer?.create === 'available') {
    return { kind: 'available', provider: answer.provider };
  }

  const after = createsAfter(answer?.create);
  const waits: LeftToIntegrate | undefined =
    answer && after
      ? {
          kind: 'waits',
          reason: message(`git.changeRequests.create.${after}.${answer.provider.term}`),
        }
      : undefined;
  // The agent may be resolving the conflicts of the operation.
  if (waits && after === 'agent-working') {
    return waits;
  }

  if (operation === 'reading') {
    return { kind: 'reading' };
  }

  // Before an update or a pull that comes first: the operation can be that one, stopped on conflicts.
  if (operation) {
    return answer && !answer.failure && answer.can.push
      ? { kind: 'waits', reason: message(gitOperationKey(operation)) }
      : { kind: 'waits' };
  }

  return waits ?? { kind: 'nothing' };
}

/**
 * The one answer behind the line of finished work in Now and its actions. A known open pull request
 * needs no read. An unfinished Git operation hides what is left, so then it is never `nothing`.
 */
export function useLeftToIntegrate(specId: string, operation: CheckoutOperation): LeftToIntegrate {
  const { data, isLoading, isFetched } = useChangeRequests(specId);
  const current = useCurrentPullRequest(specId, { enabled: true });

  return leftToIntegrate({
    // Not when it is read again after a read that failed.
    isReading: isLoading && !isFetched,
    list: data,
    current,
    operation,
  });
}
