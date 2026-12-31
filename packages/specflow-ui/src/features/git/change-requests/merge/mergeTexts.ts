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

/** `update`: Update branch, on the Repository page; `link`: a link to the host with this text. */
type Action = 'update' | 'merge' | 'ready' | { readonly link: MessageKey };

export interface Fact {
  readonly tone: StatusTone;
  readonly title: Message;
  readonly detail?: Message | undefined;
  readonly action?: Action;
  /** What is missing for the merge, a line each. */
  readonly missing?: readonly MergeBlocker[];
}

/** One reason of the host against the merge, as the line itself or one of several under it. */
export function reasonOf(blocker: MergeBlocker, base: string, provider: string): Fact {
  switch (blocker.kind) {
    case 'draft':
      return { tone: 'draft', title: message('git.changeRequests.draft'), action: 'ready' };
    case 'conflict':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.conflict', { base }),
        action: 'update',
      };
    case 'changes-requested':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.changes-requested'),
        action: { link: 'git.changeRequests.merge.viewReview' },
      };
    case 'behind':
      return {
        tone: 'attention',
        title: message('git.changeRequests.merge.behind', { base }),
        detail: message('git.changeRequests.merge.behindRule', { provider }),
        action: 'update',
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
        action: { link: 'git.changeRequests.merge.viewConversations' },
      };
    case 'other':
      return {
        tone: 'attention',
        title: message('git.changeRequests.headline.blocked', { provider }),
        action: { link: 'git.changeRequests.merge.view' },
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
function allowedWithout(missing: MergeState['ci'], ci: CiSummary | undefined) {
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

export function factOf(
  { state, ci, blockers, base, position, account }: MergeState,
  { id, name: provider }: HostingProvider,
  result: CiSummary | undefined,
): Fact {
  switch (state) {
    case 'ready':
      return {
        tone: 'success',
        title: message('git.changeRequests.headline.ready'),
        action: 'merge',
      };
    case 'allowed-without-ci':
      return {
        ...allowedWithout(ci, result),
        title: message('git.changeRequests.merge.allowed', { provider }),
        action: 'merge',
      };
    case 'blocked': {
      const [first] = blockers;

      return first && blockers.length === 1
        ? reasonOf(first, base, provider)
        : {
            tone: 'attention',
            title: message('git.changeRequests.merge.blocked'),
            missing: blockers,
          };
    }

    case 'checking':
      return {
        tone: 'busy',
        title: message('git.changeRequests.merge.checking', { provider }),
        missing: blockers,
      };
    case 'queued':
      return {
        tone: 'waits',
        title: message('git.changeRequests.headline.queued'),
        detail:
          position === undefined
            ? undefined
            : message('git.changeRequests.merge.position', { position }),
        missing: blockers,
      };
    case 'auto':
      return {
        tone: 'waits',
        title: message('git.changeRequests.merge.auto'),
        // With other things missing, CI alone would not be enough.
        detail:
          blockers.length > 0 || result?.result === 'passed'
            ? undefined
            : message('git.changeRequests.merge.autoAfterCi', { provider }),
        missing: blockers,
      };
    case 'not-permitted':
      return {
        tone: 'info',
        title:
          account === undefined
            ? message('git.changeRequests.merge.notPermittedUnnamed')
            : message('git.changeRequests.merge.notPermitted', { account }),
        missing: blockers,
      };
    case 'stacked':
      return {
        tone: 'info',
        title: message('git.changeRequests.merge.stacked'),
        detail: message(`git.changeRequests.merge.stackedMerge.${id}`),
        action: { link: 'git.changeRequests.merge.viewStack' },
        missing: blockers,
      };
  }
}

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
