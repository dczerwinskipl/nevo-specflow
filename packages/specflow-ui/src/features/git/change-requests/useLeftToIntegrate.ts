import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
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

/**
 * The one answer behind the line of finished work in Now and its actions. A known open pull request
 * needs no read. An unfinished Git operation hides what is left, so then it is never `nothing`.
 */
export function useLeftToIntegrate(specId: string, operation: CheckoutOperation): LeftToIntegrate {
  const { data, isLoading } = useChangeRequests(specId);
  const current = useCurrentPullRequest(specId, { enabled: true });
  if (current !== undefined && current !== 'reading' && current.changeRequest.state === 'open') {
    return { kind: 'open', pullRequest: current };
  }

  if (isLoading) {
    return { kind: 'reading' };
  }

  const answer = data?.status === 'available' ? data : undefined;
  if (answer?.create === 'available') {
    return { kind: 'available', provider: answer.provider };
  }

  const after = createsAfter(answer?.create);
  if (answer && after) {
    return {
      kind: 'waits',
      reason: message(`git.changeRequests.create.${after}.${answer.provider.term}`),
    };
  }

  if (operation === undefined) {
    return { kind: 'nothing' };
  }

  if (operation === 'reading') {
    return { kind: 'reading' };
  }

  return answer && !answer.failure && answer.can.push
    ? { kind: 'waits', reason: message(gitOperationKey(operation)) }
    : { kind: 'waits' };
}
