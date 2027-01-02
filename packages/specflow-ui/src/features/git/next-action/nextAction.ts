import type {
  ChangeRequest,
  HostingProvider,
  SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { stateText } from '../change-requests/changeRequestView';
import { hostRefusalText } from '../change-requests/hostFailure';
import type { MergeProgress } from '../change-requests/merge/mergeRun';
import { gitOperationKey, isNamed } from '../read-model';
import { leftOutOf } from '../remote/leftOut';
import type { ActionId, ActionState } from '../repository/model/actions';
import { branchState, unknownText } from '../repository/model/integration';
import type { ActionReads, BranchModel, PullRequestList } from '../repository/model/model';
import { nextStepOf } from '../repository/model/nextStep';
import {
  awaitedCi,
  isIntegrated,
  openStateText,
  outdatedOf,
  type AfterPush,
} from '../repository/model/pulls';
import type { NextAction, NextLine, NextStep } from './action';
import { closingAction } from './closing';

export interface NextFacts {
  readonly closing?: SpecificationClosing | undefined;
  /** First reads that are not there yet, or ones that would change the answer in a moment. */
  readonly unread: {
    readonly files: boolean;
    readonly others: boolean;
  };
  /** The last read of the checkout failed: whether its files are committed is of before. */
  readonly isGitFailed: boolean;
  /**
   * What was read is of before an operation, or of another commit than the checkout has. `failed`: no
   * read that is on its way will say more.
   */
  readonly old?: 'reading' | 'failed' | undefined;
  /** A Close integrates the branch here, without a pull request. */
  readonly closesHere: boolean;
  readonly reads: ActionReads;
  readonly model: BranchModel;
  /**
   * The open pull request a place is about; else the one into the integration branch. The one known
   * case of two answers: of one into another branch the Branch page names the next step, while the
   * finished work still needs one into the integration branch.
   */
  readonly about?: ChangeRequest | undefined;
  /**
   * A merge of that pull request which was asked for in this browser and does not show yet.
   * `isOverdue`: it should by now, and only another read can tell.
   */
  readonly mergeRun?: { readonly progress: MergeProgress; readonly isOverdue: boolean } | undefined;
  /** Of that pull request too: what the host says of it can be of before a push. */
  readonly afterPush?: AfterPush | undefined;
  /** What the Branch page offers, and what it holds (`pageActions`). */
  readonly states: Partial<Record<ActionId, ActionState>>;
  readonly now: number;
  readonly locale: string;
}

const OPEN_BRANCH = { do: 'open-branch' } as const;
const UNREAD: NextAction = {
  kind: 'unread',
  line: { text: message('git.next.unread') },
  action: { do: 'read-again' },
};

/** The open one that ends the work: a Close asks for no other. */
export const integratingPullOf = (
  { pulls, target }: BranchModel,
  { requests }: Pick<ActionReads, 'requests'>,
): ChangeRequest | undefined => {
  const base = (requests?.status === 'available' ? requests.integration : undefined) ?? target;

  return pulls.find((pull) => pull.state === 'open' && pull.base === base);
};

/**
 * What finished work waits for: one line and one thing to do. The first rule that applies wins, so
 * every place that reads it names the same action. The Engine admits a Close by its own proof; here
 * a branch nobody can judge is never called integrated.
 */
export function nextAction(facts: NextFacts): NextAction {
  const { closing, reads, unread, closesHere } = facts;
  if (closing) {
    return closingAction(closing, {
      host: hostName(reads),
      target: facts.model.target ?? 'main',
      now: facts.now,
      locale: facts.locale,
    });
  }

  if (unread.files) {
    return { kind: 'reading' };
  }

  // Closing the pull request of a branch by its name happens on the host: what works in the folder
  // does not hold it.
  const checkout = isNamed(reads.ref)
    ? integratedRequest(facts)
      ? undefined
      : worksOn(reads)
    : checkoutAction(reads.git);
  if (checkout) {
    return checkout;
  }

  if (facts.isGitFailed || facts.old === 'failed') {
    return UNREAD;
  }

  // Without Git there is nothing to integrate. In the main folder there is no branch to propose.
  if (!reads.git) {
    return { kind: 'close-here', action: { do: 'close' } };
  }

  if (unread.others || facts.old === 'reading') {
    return { kind: 'reading' };
  }

  if (closesHere && !openOf(facts)) {
    return { kind: 'close-here', action: { do: 'close' } };
  }

  return (
    hostAction(facts) ??
    integratedRequest(facts) ??
    integratedAction(facts) ??
    openAction(facts) ??
    missingAction(facts)
  );
}

const openOf = ({ about, model, reads }: NextFacts) => about ?? integratingPullOf(model, reads);

const hostName = ({ requests }: ActionReads): Message | string =>
  requests?.provider?.name ?? message('git.next.host');

const uncommitted = (count: number, git: ActionReads['git']): NextAction => ({
  kind: 'uncommitted',
  line: { text: message('git.repository.uncommitted', { count }), to: 'branch' },
  action:
    git?.canCommit && !git.incompleteCause && git.waits?.commit !== 'agent-working'
      ? { do: 'commit' }
      : OPEN_BRANCH,
  waitsFor: 'commit',
});

/** Of a branch by its name: what works on it now, as the read against the remote names it. */
function worksOn({ git, remote }: ActionReads): NextAction | undefined {
  if (git?.operation) {
    return checkoutAction(git);
  }

  const isUsed =
    remote?.remote &&
    remote.blockers.some(({ kind }) => kind === 'agent-turn' || kind === 'operation-in-progress');

  return isUsed
    ? {
        kind: 'agent-working',
        line: { text: message('git.next.agentWorking'), to: 'branch' },
      }
    : undefined;
}

/** What Close waits for in the checkout, as the Engine names it. */
function checkoutAction(git: ActionReads['git']): NextAction | undefined {
  const wait = git?.waits?.close;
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
      return uncommitted(git?.files.length ?? 0, git);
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

/**
 * The branch on the remote has work that is not here, and so not in the comparison. A host that
 * answered has compared it, and the Engine closes by that answer; without one only the count tells.
 */
const isWorkOnRemote = ({ origin }: BranchModel, requests: PullRequestList | undefined) =>
  requests?.create === undefined ? origin.total > 0 : requests.create === 'pull-first';

/**
 * An open pull request whose work is in the integration branch is closed and not merged, also with
 * commits here that it does not have. Only of a branch by its name: a Close does it for the others.
 */
function integratedRequest(facts: NextFacts): NextAction | undefined {
  const { model, reads } = facts;
  const open = openOf(facts);
  const { requests } = reads;
  if (
    !open ||
    requests?.status !== 'available' ||
    !reads.arePullsRead ||
    !isIntegrated(model, open)
  ) {
    return undefined;
  }

  return {
    kind: 'request-integrated',
    line: {
      text: message('git.next.requestIn', { target: model.target ?? open.base }),
      to: { ci: open.number },
    },
    ...(requests.can.merge
      ? {
          action: { do: 'close-request', number: open.number },
          waitsFor: 'close-request',
        }
      : {}),
  };
}

function integratedAction(facts: NextFacts) {
  const { model, reads, now, locale, states } = facts;
  if (model.comparison?.integration.state !== 'integrated') {
    return undefined;
  }

  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  if (isWorkOnRemote(model, requests)) {
    return pullFirst(model, states, reads);
  }

  const open = openOf(facts);
  const merged = mergedPull(model, requests);

  return {
    kind: 'integrated',
    // It has nothing more to bring, whatever its checks say.
    ...(open
      ? {
          line: {
            text: message('git.next.allIn', { target: model.target ?? open.base }),
            to: { ci: open.number },
          },
        }
      : merged && requests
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
    waitsFor: 'close',
  } satisfies NextAction;
}

/** The newest one that was merged into the integration branch. */
const mergedPull = ({ pulls, target }: BranchModel, requests: PullRequestList | undefined) =>
  pulls.find(({ state, base }) => state === 'merged' && base === (requests?.integration ?? target));

const isReady = (states: NextFacts['states'], id: ActionId) => states[id]?.kind === 'ready';

/** `id` where the branch offers it now; the Branch page says what holds it. */
const offered = (states: NextFacts['states'], id: 'push' | 'update' | 'create'): NextStep =>
  isReady(states, id) || states[id]?.kind === 'running' ? { do: id } : OPEN_BRANCH;

function pullFirst(
  model: BranchModel,
  states: NextFacts['states'],
  { remote }: ActionReads,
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
    waitsFor: isDiverged ? 'pull-and-merge' : 'pull',
  };
}

/**
 * A merge that was asked for says more than the pull request, which still looks open. Looking again
 * only reads: the merge is sent once more only from CI/CD, by somebody who saw how it stands. One
 * that was refused did not happen, so the pull request says what is next.
 */
function mergeAction(
  { mergeRun }: NextFacts,
  { number, reference }: ChangeRequest,
  provider: HostingProvider,
): NextAction | undefined {
  if (!mergeRun || mergeRun.progress.kind === 'refused') {
    return undefined;
  }

  const { progress, isOverdue } = mergeRun;
  const said = (text: Message, looksAgain: boolean): NextAction => ({
    kind: 'request-open',
    line: { text, to: { ci: number } },
    ...(looksAgain ? { action: { do: 'read-again' } } : {}),
  });
  const ofRequest = (state: Message) => requestText(provider, { reference }, state);

  switch (progress.kind) {
    case 'sending':
      return said(ofRequest(message('git.changeRequests.mergeDialog.merging')), false);
    case 'queued':
      return said(ofRequest(message('git.changeRequests.headline.queued')), false);
    case 'checking':
    case 'other':
      return said(
        message(`git.changeRequests.mergeRun.${progress.kind}`, { reference }),
        isOverdue,
      );
    case 'merged':
      return said(message('git.changeRequests.mergeRun.merged', { reference }), true);
    case 'not-confirmed':
      return said(
        ofRequest(message('git.changeRequests.mergeRun.notConfirmed', { provider: provider.name })),
        true,
      );
    case 'unknown':
      return said(ofRequest(message('git.changeRequests.mergeRun.unknown')), true);
  }
}

/** What the open pull request waits for (`nextStepOf`). */
function openAction(facts: NextFacts): NextAction | undefined {
  const { model, reads, states, now, locale } = facts;
  const pull = openOf(facts);
  if (!pull || reads.requests?.status !== 'available') {
    return undefined;
  }

  // What it says would lead to a merge of what somebody else may have changed since.
  if (!reads.arePullsRead || !model.isRemoteKnown) {
    return UNREAD;
  }

  const { provider, integration, can } = reads.requests;
  const asked = mergeAction(facts, pull, provider);
  if (asked) {
    return asked;
  }

  const { number, url, base, merge, headline } = pull;
  const leftOut = leftOutOf(model.remoteBranch, pull);
  const version = { list: { provider }, ...facts.afterPush };
  const isOutdated = outdatedOf(model, pull, version) !== undefined;
  const awaited = awaitedCi(model, pull, version);
  const step = nextStepOf({
    // What works in the checkout has had its answer already.
    isBusy: false,
    // Also where the page only knows how many they are.
    files: model.areFilesKnown ? model.fileCount : undefined,
    isDiverged: model.remoteBranch?.state === 'diverged',
    leftOut: leftOut.code,
    target: model.target ?? integration,
    pull: isOutdated ? undefined : pull,
    canMerge: can.merge,
    canMarkReady: can.push,
  });
  const line = (state: Message) => ({
    text: requestText(provider, pull, state),
    to: { ci: number },
  });
  const said = !awaited
    ? line(openStateText(model, pull, { list: reads.requests, now, locale }))
    : awaited.isOfCi
      ? line(awaited.text)
      : { text: awaited.text, to: { ci: number } };
  const request = (action?: NextStep, text = said): NextAction => ({
    kind: 'request-open',
    line: text,
    ...(action ? { action } : {}),
    ...(step ? { waitsFor: step } : {}),
  });

  switch (step) {
    case 'commit':
      return uncommitted(model.fileCount, reads.git);
    case 'pull-and-merge':
      return pullFirst(model, states, reads);
    case 'push':
      return {
        kind: 'push-first',
        line: {
          text: message('git.next.leavesOut', {
            request: message(`git.changeRequests.one.${provider.term}`),
            reference: pull.reference,
            count: leftOut.total,
          }),
          to: 'branch',
        },
        action: offered(states, 'push'),
        waitsFor: step,
      };
    case 'update': {
      const isConflict =
        headline === 'conflict' || merge?.blockers.some(({ kind }) => kind === 'conflict') === true;

      return request(
        offered(states, 'update'),
        line(
          message(`git.changeRequests.headline.${isConflict ? 'conflict' : 'behind'}`, { base }),
        ),
      );
    }

    case 'ci':
      return request({ do: 'open-ci', number });
    case 'host':
      return request({ do: 'open-request', number, url });
    case 'ready':
      return request({ do: 'mark-ready', number });
    case 'merge':
      return request({ do: 'merge', number });
    case undefined:
      return !model.areFilesKnown
        ? UNREAD
        : isOutdated
          ? // Nothing it says of checks and conflicts is about the branch as it is.
            request(awaited?.isOfCi ? { do: 'open-ci', number } : OPEN_BRANCH)
          : // It waits for the host, or for somebody who may merge.
            request();
  }
}

/** Work that is not in the integration branch, and no pull request into it is open. */
function missingAction({ model, reads, states }: NextFacts): NextAction {
  const target = model.target ?? '';
  const comparison = model.comparison;
  if (!reads.arePullsRead || !model.isRemoteKnown || !reads.status) {
    return UNREAD;
  }

  const requests = reads.requests?.status === 'available' ? reads.requests : undefined;
  if (requests?.create === 'agent-working') {
    return {
      kind: 'agent-working',
      line: { text: message('git.next.agentWorking'), to: 'branch' },
    };
  }

  if (isWorkOnRemote(model, requests)) {
    return pullFirst(model, states, reads);
  }

  // Nothing failed: this person may not see what the branch changed.
  if (!comparison && !model.canView) {
    return {
      kind: 'unknown',
      line: { text: message('git.page.noRight.view'), to: 'branch' },
      action: OPEN_BRANCH,
    };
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
      leftOutOf(model.remoteBranch, { state: 'open' }).code === 0 &&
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

  // Only when nothing else is left to do, as for the Engine.
  if (said?.takenBack && requests.create === 'nothing-new') {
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
    return leftOutOf(model.remoteBranch, { state: 'open' }).records > 0
      ? { kind: 'push-first', line: left, action: offered(states, 'push') }
      : { kind: 'records-missing', line: left, action: OPEN_BRANCH };
  }

  return { kind: 'request-missing', line: left, action: offered(states, 'create') };
}
