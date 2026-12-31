import type {
  ChangeRequest,
  CloseChangeRequestResult,
  HostingProvider,
} from '@nevo/specflow-contracts/specs';
import { message } from '../../../i18n/message';
import {
  blockedText,
  branchRemoteRefusal,
  plainFailure,
  type RemoteNotice,
} from '../remote/outcomes';
import { hostRefusalText } from './hostFailure';

interface About {
  readonly pull: Pick<ChangeRequest, 'reference'>;
  readonly provider: HostingProvider;
  /** The integration branch. */
  readonly target: string;
  readonly now: number;
  readonly locale: string;
}

const attention = (text: RemoteNotice['text']): RemoteNotice => ({ tone: 'attention', text });
const danger = (text: RemoteNotice['text']): RemoteNotice => ({ tone: 'danger', text });

/**
 * What an answer to closing says of a pull request that is still shown as open after it was read
 * again. Of a closed or a merged one the page says how it ended.
 */
export function closeNotice(
  answer: CloseChangeRequestResult,
  { pull: { reference }, provider, target, now, locale }: About,
): RemoteNotice {
  switch (answer.result) {
    case 'closed':
      return attention(message('git.changeRequests.mergeRun.closed', { reference }));
    case 'merged':
      return attention(message('git.changeRequests.close.merged', { reference }));
    case 'unknown':
      return attention(message('git.changeRequests.close.unknown', { provider: provider.name }));
    case 'not-closed':
      switch (answer.reason) {
        case 'host-failure':
          return danger(
            answer.failure
              ? hostRefusalText(answer.failure, provider, now, locale).text
              : message('git.changeRequests.refusal.silent', { provider: provider.name }),
          );
        case 'not-fetched':
          return danger(message('git.changeRequests.close.not-fetched'));
        case 'refused':
          return danger(message('git.changeRequests.close.refused', { provider: provider.name }));
        default:
          return attention(
            message(`git.changeRequests.close.${answer.reason}`, { reference, target }),
          );
      }
  }
}

/** Why the request to close it was refused or failed. */
export function closeErrorNotice(error: unknown, { pull: { reference } }: About): RemoteNotice {
  const blocked = blockedText(error);
  if (blocked) {
    return attention(blocked);
  }

  switch (branchRemoteRefusal(error)?.code) {
    case 'CHANGE_REQUEST_BUSY':
      return attention(message('git.changeRequests.close.busy'));
    case 'CHANGE_REQUEST_NOT_FOUND':
      return attention(message('git.changeRequests.mergeRun.notFound', { reference }));
    default:
      return danger(
        plainFailure(
          error,
          message('git.changeRequests.close.noPermission'),
          message('git.changeRequests.refusal.silent', { provider: 'SpecFlow' }),
        ),
      );
  }
}
