import type {
  ChangeRequest,
  CiSummary,
  HostingProvider,
  MergeBlocker,
  MergeState,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../../api';
import { message, type Message, type MessageKey } from '../../../../i18n/message';
import { ciResult } from '../changeRequestView';
import { hostRefusalText } from '../hostFailure';
import { failureOf, type MergeRefusal } from './mergeRun';
import type { StatusTone } from './StatusLine';

/** What helps against a reason: Update branch or Mark as ready here, or a page of the host. */
export type Remedy = 'update' | 'ready' | { readonly onHost: MessageKey };

export interface Reason {
  readonly tone: StatusTone;
  readonly title: Message;
  readonly detail?: Message | undefined;
  readonly remedy?: Remedy;
}

/** One reason of the host against the merge. */
export function reasonOf(blocker: MergeBlocker, base: string, provider: string): Reason {
  switch (blocker.kind) {
    case 'draft':
      return { tone: 'draft', title: message('git.changeRequests.draft'), remedy: 'ready' };
    case 'conflict':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.conflict', { base }),
        remedy: 'update',
      };
    case 'changes-requested':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.changes-requested'),
        remedy: { onHost: 'git.changeRequests.merge.viewReview' },
      };
    case 'behind':
      return {
        tone: 'attention',
        title: message('git.changeRequests.merge.behind', { base }),
        remedy: 'update',
      };
    case 'review':
      return {
        tone: 'waits',
        title: message('git.changeRequests.headline.review'),
        detail:
          blocker.approvals &&
          message('git.changeRequests.merge.approvals', {
            given: blocker.approvals.given,
            count: blocker.approvals.required,
          }),
      };
    case 'conversations':
      return {
        tone: 'attention',
        title: message('git.changeRequests.merge.conversations', { count: blocker.unresolved }),
        remedy: { onHost: 'git.changeRequests.merge.viewConversations' },
      };
    case 'other':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.blocked', { provider }),
        remedy: { onHost: 'git.changeRequests.merge.view' },
      };
  }
}

/**
 * Why the host's "yes" is not the whole answer. When the result above says that CI passed, it is of
 * the checks that count: what is missing is an optional one, or, where none is required, any.
 */
function ciMissing(missing: MergeState['ci'], ci: CiSummary | undefined) {
  if (missing === undefined || ci?.result !== 'passed') {
    return missing ?? ('unknown' as const);
  }

  return missing === 'failed'
    ? ('optionalFailed' as const)
    : ci.required
      ? ('optionalUnfinished' as const)
      : ('someUnfinished' as const);
}

/** Said under "GitHub allows the merge". The result above can have said already what CI lacks. */
export function allowedWithout(missing: MergeState['ci'], ci: CiSummary | undefined) {
  return missing !== undefined && ci && !ci.required && ci.result !== 'passed'
    ? {
        tone: 'info' as const,
        detail: message('git.changeRequests.merge.allowedCi.notRequired'),
      }
    : {
        tone: missing === 'failed' ? ('attention' as const) : ('info' as const),
        detail: message(`git.changeRequests.merge.allowedCi.${ciMissing(missing, ci)}`),
      };
}

/** The same as the title of the dialog that asks whether to merge anyway. */
export const withoutCiTitle = ({ ci: missing }: MergeState, ci: CiSummary | undefined): Message =>
  message(`git.changeRequests.mergeDialog.withoutCi.${ciMissing(missing, ci)}`);

const CHANGED = {
  'new-commits': 'newCommits',
  changed: 'changed',
  'ci-changed': 'ciChanged',
} as const;

/** What to do after an answer that was not a merge. `anew`: look at it again and decide again. */
export type Next = 'anew' | 'retry' | 'check' | undefined;

export function nextAfter({ reason }: MergeRefusal): Next {
  switch (reason) {
    case 'new-commits':
    case 'changed':
    case 'ci-changed':
    case 'checking':
      return 'anew';
    case 'host-failure':
    case 'not-sent':
      return 'retry';
    default:
      return undefined;
  }
}

/** Why SpecFlow did not give what the dialog asked for. */
export function unreadText(error: unknown, reference: string): Message {
  switch (isApiError(error) ? error.kind : undefined) {
    case 'forbidden':
      return message('specification.resourceAccessDeniedDescription');
    case 'not-found':
      return message('git.changeRequests.mergeRun.notFound', { reference });
    default:
      return message('git.changeRequests.refusal.silent', { provider: 'SpecFlow' });
  }
}

/** Why nothing was merged: what happened, and the lines under it. */
export function refusalText(
  refusal: MergeRefusal,
  shown: ChangeRequest,
  provider: HostingProvider,
  now: number,
  locale: string,
): { readonly title: Message; readonly details: readonly Message[] } {
  const { reference } = shown;
  const nothing = message('git.changeRequests.mergeRun.nothingMerged');
  const notMerged = (...details: Message[]) => ({
    title: message('git.changeRequests.mergeRun.notMerged'),
    details,
  });

  switch (refusal.reason) {
    case 'new-commits':
    case 'changed':
    case 'ci-changed':
      return {
        title: message(`git.changeRequests.mergeRun.${CHANGED[refusal.reason]}`, {
          one: message(`git.changeRequests.one.${provider.term}`),
        }),
        details: [nothing],
      };
    case 'blocked': {
      const { merge, ci } = refusal.changeRequest ?? {};

      return notMerged(
        ...(merge
          ? merge.blockers.map((blocker) => {
              const missing =
                blocker.kind === 'review' && blocker.approvals
                  ? blocker.approvals.required - blocker.approvals.given
                  : 0;

              return missing > 0
                ? message('git.changeRequests.mergeRun.missingApprovals', { count: missing })
                : reasonOf(blocker, merge.base, provider.name).title;
            })
          : ci
            ? [ciResult(ci.result)]
            : []),
      );
    }

    case 'checking':
      return notMerged(
        message('git.changeRequests.mergeRun.stillChecking', { provider: provider.name }),
      );
    case 'not-open':
      return notMerged(message('git.changeRequests.mergeRun.closed', { reference }));
    case 'refused':
      return {
        title: message('git.changeRequests.mergeRun.refused', { provider: provider.name }),
        details: [],
      };
    case 'host-failure': {
      const failure = failureOf(refusal);

      return notMerged(...(failure ? [hostRefusalText(failure, provider, now, locale).text] : []));
    }

    case 'closing':
      return notMerged(message('git.page.cause.closing'));
    case 'of-specification':
      return notMerged(message('git.branchUpdate.blocker.specification-branch'));
    case 'not-permitted':
      return notMerged(message('git.changeRequests.mergeRun.notPermitted'));
    case 'not-found':
      return notMerged(message('git.changeRequests.mergeRun.notFound', { reference }));
    case 'not-sent':
      return notMerged(message('git.changeRequests.mergeRun.notSent', { provider: provider.name }));
  }
}
