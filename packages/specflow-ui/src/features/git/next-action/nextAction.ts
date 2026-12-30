import type {
  ChangeRequest,
  HostingProvider,
  SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { stateText } from '../change-requests/changeRequestView';
import { hostRefusalText } from '../change-requests/hostFailure';
import { isOffered } from '../change-requests/merge/mergeRequest';
import { gitOperationKey } from '../read-model';
import type { ActionId, ActionState } from '../repository/model/actions';
import { branchState, unknownText } from '../repository/model/integration';
import {
  openPullOf,
  type PullRequestList,
  type RepositoryModel,
  type RepositoryReads,
} from '../repository/model/model';
import { isPushRead, leftOutCount } from '../repository/model/pulls';
import { closingAction } from './closing';

/** What finished work waits for. The names of a refused Close lead to one of these too (`kindOfRefusal`). */
export type NextKind =
  | 'closing'
  | 'main-not-level'
  | 'archive-not-merged'
  | 'git-operation'
  | 'agent-working'
  | 'uncommitted'
  /** Files that something else than a commit of the owner settles. */
  | 'checkout-waits'
  | 'close-here'
  /** The place is held. */
  | 'reading'
  | 'unread'
  | 'host-unread'
  | 'integrated'
  | 'pull-first'
  | 'push-first'
  | 'request-open'
  | 'update-first'
  | 'request-missing'
  | 'merge-by-hand'
  /** Nobody can tell what of the branch is merged. */
  | 'unknown'
  | 'taken-back'
  | 'records-missing';

/** The one thing to do. Whoever shows it decides only how: here, or on the page that has it. */
export type NextStep =
  | {
      readonly do:
        | 'commit'
        | 'push'
        | 'pull'
        | 'update'
        | 'create'
        | 'open-branch'
        | 'read-again'
        /** Fetches first: somebody merges on a host that SpecFlow cannot ask. */
        | 'fetch-again'
        | 'close'
        | 'resume-closing'
        | 'cancel-closing'
        | 'open-project-repository';
    }
  | { readonly do: 'open-ci' | 'merge'; readonly number: number }
  /** The page of the pull request on the host. */
  | { readonly do: 'open-request'; readonly number: number; readonly url: string };

/** Where the line leads for more. */
export type LineTarget =
  | 'branch'
  /** The CI/CD page, of one pull request or of whatever there is. */
  | { readonly ci: number | undefined }
  | { readonly url: string };

export interface NextLine {
  readonly text: Message;
  readonly to?: LineTarget | undefined;
}

export interface NextAction {
  readonly kind: NextKind;
  readonly line?: NextLine | undefined;
  readonly action?: NextStep | undefined;
}

export interface NextFacts {
  readonly closing?: SpecificationClosing | undefined;
  /** An archive of before closings: it is on the branch and not in the integration branch. */
  readonly isArchiveWaiting?: boolean | undefined;
  /** First reads that are not there yet, or ones that would change the answer in a moment. */
  readonly unread: {
    readonly files: boolean;
    readonly others: boolean;
  };
  /** The last read of the checkout failed. */
  readonly isGitFailed: boolean;
  /** A Close integrates the branch here, without a pull request. */
  readonly closesHere: boolean;
  readonly reads: RepositoryReads;
  readonly model: RepositoryModel;
  /** What the Branch page offers, and what it holds (`pageActions`). */
  readonly states: Partial<Record<ActionId, ActionState>>;
  readonly now: number;
  readonly locale: string;
}

const OPEN_BRANCH = { do: 'open-branch' } as const;

/**
 * What finished work waits for: one line and one thing to do. The first rule that applies wins, so
 * every place that reads it names the same action. The Engine admits a Close by its own proof; here
 * a branch nobody can judge is never called integrated.
 */
export function nextAction(facts: NextFacts): NextAction {
  const { closing, reads, unread, closesHere, model } = facts;
  if (closing) {
    return closingAction(closing, {
      host: hostName(reads),
      target: model.target ?? 'main',
    });
  }

  if (facts.isArchiveWaiting) {
    return {
      kind: 'archive-not-merged',
      line: { text: message('git.next.archiveWaits', { target: model.target ?? 'main' }) },
      action: OPEN_BRANCH,
    };
  }

  if (unread.files) {
    return { kind: 'reading' };
  }

  const checkout = checkoutAction(reads.git);
  if (checkout) {
    return checkout;
  }

  const isRequestOpen = openPullOf(model) !== undefined;
  // Without Git there is nothing to integrate. In the main folder there is no branch to propose.
  if (!reads.git && !facts.isGitFailed) {
    return { kind: 'close-here', action: { do: 'close' } };
  }

  if (unread.others) {
    return { kind: 'reading' };
  }

  if (closesHere && !isRequestOpen) {
    return { kind: 'close-here', action: { do: 'close' } };
  }

  return hostAction(facts) ?? integratedAction(facts) ?? openAction(facts) ?? missingAction(facts);
}

const hostName = ({ requests }: RepositoryReads): Message | string =>
  requests?.provider?.name ?? message('git.next.host');

/** What Close waits for in the checkout, as the Engine names it. */
function checkoutAction(git: RepositoryReads['git']): NextAction | undefined {
  const wait = git?.waits.close;
  if (git?.operation || wait === 'git-operation-in-progress') {
    return {
      kind: 'git-operation',
      line: { text: message(gitOperationKey(git?.operation)), to: 'branch' },
      action: OPEN_BRANCH,
    };
  }

  switch (wait) {
    case undefined:
      return undefined;
    case 'agent-working':
      return {
        kind: 'agent-working',
        line: { text: message('git.next.agentWorking'), to: 'branch' },
      };
    case 'agent-outcome-unknown':
      return {
        kind: 'agent-working',
        line: { text: message('git.next.agentUnknown'), to: 'branch' },
        action: OPEN_BRANCH,
      };
    case 'uncommitted-files':
    case 'attempt-commit-failed':
      return {
        kind: 'uncommitted',
        line: {
          text: message('git.repository.uncommitted', { count: git?.files.length ?? 0 }),
          to: 'branch',
        },
        action:
          git?.canCommit && !git.incompleteCause && git.waits.commit !== 'agent-working'
            ? { do: 'commit' }
            : OPEN_BRANCH,
      };
    default:
      return {
        kind: 'checkout-waits',
        line: { text: message(`git.page.commitHeld.${wait}`), to: 'branch' },
        action: OPEN_BRANCH,
      };
  }
}

/** The host cannot be asked: what it said before is not an answer about now. */
function hostAction({ reads: { requests }, now, locale }: NextFacts): NextAction | undefined {
  if (requests?.status !== 'available' || !requests.failure) {
    return undefined;
  }

  const { failure, provider } = requests;
  const isHeld = failure.retryAt !== undefined && Date.parse(failure.retryAt) > now;

  return {
    kind: 'host-unread',
    line: { text: hostRefusalText(failure, provider, now, locale).text, to: { ci: undefined } },
    ...(isHeld ? {} : { action: { do: 'read-again' } }),
  };
}

const requestText = (
  { term }: Pick<HostingProvider, 'term'>,
  { reference }: Pick<ChangeRequest, 'reference'>,
  state: Message,
): Message =>
  message('git.next.request', {
    request: message(`git.changeRequests.one.${term}`),
    reference,
    state,
  });

function integratedAction({ model, reads, now, locale, states }: NextFacts) {
  if (model.comparison?.integration.state !== 'integrated') {
    return undefined;
  }

  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  // The branch on the remote has work that is not here, and so not in the comparison.
  if (requests?.create === 'pull-first') {
    return pullFirst(model, states, reads);
  }

  const merged = mergedPull(model, requests);

  return {
    kind: 'integrated',
    ...(merged && requests
      ? {
          line: {
            text: requestText(
              requests.provider,
              merged,
              stateText(
                {
                  changeRequest: merged,
                  provider: requests.provider,
                  integration: requests.integration,
                },
                now,
                locale,
              ),
            ),
            to: { ci: merged.number },
          },
        }
      : {}),
    action: { do: 'close' },
  } satisfies NextAction;
}

/** The newest one that was merged into the integration branch. */
const mergedPull = ({ pulls, target }: RepositoryModel, requests: PullRequestList | undefined) =>
  pulls.find(({ state, base }) => state === 'merged' && base === (requests?.integration ?? target));

const isReady = (states: NextFacts['states'], id: ActionId) => states[id]?.kind === 'ready';

/** `id` where the branch offers it now; the Branch page says what holds it. */
const offered = (states: NextFacts['states'], id: 'push' | 'update' | 'create'): NextStep =>
  isReady(states, id) || states[id]?.kind === 'running' ? { do: id } : OPEN_BRANCH;

function pullFirst(
  model: RepositoryModel,
  states: NextFacts['states'],
  { remote }: RepositoryReads,
): NextAction {
  const isDiverged = remote?.remote ? remote.branch?.state === 'diverged' : false;

  return {
    kind: 'pull-first',
    line: {
      text: message('git.changeRequests.next.pullFirst', { remote: model.remote ?? 'origin' }),
      to: 'branch',
    },
    // Two histories are joined by a merge, which is confirmed on the Branch page.
    action: isReady(states, 'pull') && !isDiverged ? { do: 'pull' } : OPEN_BRANCH,
  };
}

/** Commits with code that a push would send. */
const codeToPush = ({ remote }: RepositoryReads): number =>
  remote?.remote ? (remote.branch?.outgoing.code ?? 0) : 0;

function openAction(facts: NextFacts): NextAction | undefined {
  const { model, reads, states, now, locale } = facts;
  const pull = openPullOf(model);
  if (!pull || reads.requests?.status !== 'available') {
    return undefined;
  }

  const { provider, integration, can } = reads.requests;
  const { number, url, base, merge, headline, ci } = pull;
  const code = codeToPush(reads);
  // Newer records alone are not worth another run of CI.
  if (code > 0) {
    return model.origin.total > 0
      ? pullFirst(model, states, reads)
      : {
          kind: 'push-first',
          line: {
            text: message('git.next.leavesOut', {
              request: message(`git.changeRequests.one.${provider.term}`),
              reference: pull.reference,
              count: leftOutCount(model, pull),
            }),
            to: 'branch',
          },
          action: offered(states, 'push'),
        };
  }

  const line = (state: Message) => ({
    text: requestText(provider, pull, state),
    to: { ci: number },
  });
  const said = line(stateText({ changeRequest: pull, provider, integration }, now, locale));
  const request = (action: NextStep, text = said): NextAction => ({
    kind: 'request-open',
    line: text,
    action,
  });
  // Nothing it says of checks and conflicts is about the branch as it is.
  if (!isPushRead(model)) {
    return request(OPEN_BRANCH, line(message('git.next.otherCommit', { provider: provider.name })));
  }

  const isAgainst = (kind: 'conflict' | 'behind') =>
    headline === kind || merge?.blockers.some((blocker) => blocker.kind === kind) === true;
  for (const kind of ['conflict', 'behind'] as const) {
    if (isAgainst(kind)) {
      return request(
        base === model.target ? offered(states, 'update') : { do: 'open-request', number, url },
        line(message(`git.changeRequests.headline.${kind}`, { base })),
      );
    }
  }

  const isAtHost =
    merge?.state === 'queued' || merge?.state === 'auto' || merge?.state === 'checking';
  if (isAtHost || (ci && ci.result !== 'passed' && ci.result !== 'none')) {
    return request({ do: 'open-ci', number });
  }

  return isOffered(pull) && can.merge
    ? request({ do: 'merge', number })
    : request({ do: 'open-request', number, url });
}

/** Work that is not in the integration branch, and no pull request is open for it. */
function missingAction({ model, reads, states }: NextFacts): NextAction {
  const target = model.target ?? '';
  const comparison = model.comparison;
  if (!reads.arePullsRead || !model.isRemoteKnown || !reads.status || !reads.git) {
    return {
      kind: 'unread',
      line: { text: message('git.next.unread') },
      action: { do: 'read-again' },
    };
  }

  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  if (requests?.create === 'agent-working') {
    return {
      kind: 'agent-working',
      line: { text: message('git.next.agentWorking'), to: 'branch' },
    };
  }

  if (requests?.create === 'pull-first' || model.origin.total > 0) {
    return pullFirst(model, states, reads);
  }

  const isUnknown = !comparison || comparison.integration.state === 'unknown';
  const rest = comparison?.commits.rest ?? 0;
  const said = branchState(model, { isRead: true });
  const left: NextLine = {
    text: isUnknown
      ? (said?.said?.text ?? unknownText(model, 'failed'))
      : rest > 0
        ? message('git.next.commitsMissing', { count: rest, target })
        : message('git.page.branch.notIntegrated', {
            count: comparison.integration.state === 'changes' ? comparison.integration.total : 0,
            target,
          }),
    to: 'branch',
  };
  if (!requests) {
    const isPublished =
      codeToPush(reads) === 0 &&
      reads.remote?.remote !== null &&
      reads.remote?.branch?.state !== 'unpublished';

    return isPublished
      ? {
          kind: 'merge-by-hand',
          line: { text: message('git.next.mergeByHand', { target }), to: 'branch' },
          action: { do: 'fetch-again' },
        }
      : { kind: 'push-first', line: left, action: offered(states, 'push') };
  }

  const updates = requests.create === 'update-first';
  if (isUnknown) {
    return {
      kind: 'unknown',
      line: left,
      // After it the comparison is with what the branch has already, and can tell.
      action: offered(states, 'update'),
    };
  }

  // Older than what the branch has besides, so it is said only when it is all there is.
  if (said?.takenBack && !said.changes) {
    return {
      kind: 'taken-back',
      line: { text: said.takenBack.label, to: 'branch' },
      action: OPEN_BRANCH,
    };
  }

  if (updates) {
    return { kind: 'update-first', line: left, action: offered(states, 'update') };
  }

  // Nothing to propose, and still not all of it is there: only records of SpecFlow are missing.
  if (requests.create === 'nothing-new') {
    return { kind: 'records-missing', line: left, action: offered(states, 'push') };
  }

  return { kind: 'request-missing', line: left, action: offered(states, 'create') };
}
