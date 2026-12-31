import type { ChangeRequest, CiSummary, HostingProvider } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import {
  CI_HEADLINES,
  ciResult,
  endedText,
  headlineText,
} from '../../change-requests/changeRequestView';
import { leftOutOf } from '../../remote/leftOut';
import type { BranchModel, PullRequestList } from './model';

/** What is asked about the version the host has, and when it was read. */
export interface PullContext {
  readonly list: Pick<PullRequestList, 'provider' | 'integration' | 'failure' | 'can' | 'readAt'>;
  readonly now: number;
  readonly locale: string;
  /**
   * After a push of this page: `reading` while the host is asked for the pushed commit, `failed` when
   * it did not say it.
   */
  readonly pushed?: 'reading' | 'failed' | undefined;
  /** A fetch, which also asks the host again: it runs now, or the reader may start one. */
  readonly fetch?: 'running' | 'allowed' | undefined;
}

/**
 * The icon of a line. `ready` alone is green: the host would merge, and what it has is everything
 * there is. `waits`: for somebody or something else, `state`: a draft, or how it ended.
 */
export type PullIcon = 'reading' | 'info' | 'attention' | 'ready' | 'passed' | 'waits' | 'state';

/** What is said of a pull request in at most two lines, the more important one first. */
export interface PullSummary {
  readonly icon: PullIcon;
  readonly first: Message;
  readonly second?: Message | undefined;
}

/** An open pull request at a glance. */
export interface OpenPullState {
  /** The host speaks of another version: this stands in place of CI and of every number. */
  readonly outdated?: PullSummary | undefined;
  /** Absent: the token may not read it, or nobody knows which version it is about. */
  readonly ci?: { readonly result: CiSummary['result']; readonly text: Message } | undefined;
  /** What it leaves out, and what the host says besides CI. */
  readonly said?: PullSummary | undefined;
}

/** What the host says of the version it has, besides CI. */
interface HostState {
  readonly icon: PullIcon;
  readonly text: Message;
  /** It prevents a merge, so it comes before what a merge would leave out. */
  readonly isFirst?: true;
}

const sentence = (text: Message) => message('git.page.sentence', { text });
const beside = (first: Message, second: Message) =>
  message('git.page.pulls.beside', { first, second });

/** The commits and the files that are here and not in the pull request. */
function outsideOf(model: BranchModel, pull: ChangeRequest): readonly Message[] {
  const { areFilesKnown, isRemoteKnown } = model;
  // One half alone would read as all of it.
  if (!areFilesKnown || !isRemoteKnown) {
    return [];
  }

  // Of an open update they are the merge itself; one that SpecFlow lost sight of only left them there.
  const files = model.operation === 'lost' ? model.held.length : model.fileCount;
  const { total: count, code } = leftOutOf(model.remoteBranch, pull);
  const commits = message('git.page.pulls.outsideCommits', { count });
  const isOnlyRecords = files === 0 && code === 0;

  return [
    ...(count > 0
      ? [isOnlyRecords ? message('git.page.pulls.onlyRecords', { commits }) : commits]
      : []),
    ...(files > 0
      ? [
          message(count > 0 ? 'git.page.pulls.outsideFiles' : 'git.page.pulls.outsideFilesAlone', {
            count: files,
          }),
        ]
      : []),
  ];
}

/**
 * The result of CI with its number of checks. A read has how many passed and not how many failed:
 * the rest can still run, so the failed ones are counted only when one check alone is left.
 */
function countedCi(ci: CiSummary): Message {
  const { result, required, passed, total } = ci;
  if (result === 'running' && total > 0) {
    return beside(
      ciResult(result),
      message(required ? 'git.changeRequests.requiredChecks' : 'git.changeRequests.checks', {
        passed,
        count: total,
      }),
    );
  }

  return result === 'failed' && total > 1 && total - passed === 1
    ? beside(
        ciResult(result),
        message(required ? 'git.page.pulls.failedRequired' : 'git.page.pulls.failedChecks', {
          failed: 1,
          total,
        }),
      )
    : ciResult(result);
}

/** Why the host does not merge it, or that it does; `undefined`: it says nothing besides CI. */
function hostText(pull: ChangeRequest, provider: HostingProvider): HostState | undefined {
  const { headline, merge, base, draft } = pull;
  // The headline names the most urgent thing of all, and that can be CI.
  const [blocker] = merge?.blockers ?? [];
  const reason =
    blocker && blocker.kind !== 'draft'
      ? blocker.kind === 'other'
        ? 'blocked'
        : blocker.kind
      : headline !== undefined && CI_HEADLINES[headline] === undefined
        ? headline
        : undefined;
  if (reason === undefined || blocker?.kind === 'draft') {
    return draft ? { icon: 'state', text: message('git.changeRequests.draft') } : undefined;
  }

  const text =
    reason === 'conflict'
      ? message('git.page.pulls.conflict', { base })
      : headlineText(reason, pull, provider);

  return {
    icon: reason === 'queued' || reason === 'review' ? 'waits' : 'attention',
    text: draft ? beside(message('git.changeRequests.draft'), text) : text,
    ...(PREVENTS_MERGE.has(reason) ? { isFirst: true } : {}),
  };
}

const PREVENTS_MERGE: ReadonlySet<NonNullable<ChangeRequest['headline']>> = new Set([
  'conflict',
  'changes-requested',
  'conversations',
  'blocked',
]);

/** The host has everything there is, as of now, and would merge it for this reader. */
const isEverythingReady = (
  model: BranchModel,
  { headCommit }: ChangeRequest,
  { list }: PullContext,
) =>
  model.arePullsRead &&
  model.areFilesKnown &&
  model.fileCount === 0 &&
  model.held.length === 0 &&
  model.operation === undefined &&
  model.isPushed &&
  headCommit !== undefined &&
  headCommit === model.head &&
  !list.failure &&
  list.can.merge;

/**
 * Whether the host speaks of another commit than the remote has. Somebody else pushed, or the host is
 * behind: whoever did it, nothing it says of checks and conflicts is about what is there.
 */
export const isOfOtherCommit = (
  { published }: Pick<BranchModel, 'published'>,
  pull: Pick<ChangeRequest, 'headCommit'> | undefined,
): boolean =>
  published !== undefined && pull?.headCommit !== undefined && pull.headCommit !== published;

/** An open one into the integration branch, which has all of its commits already. */
export const bringsNothing = (model: BranchModel, pull: ChangeRequest): boolean =>
  pull.state === 'open' &&
  pull.base === model.target &&
  model.comparison?.integration.state === 'integrated' &&
  model.origin.total === 0 &&
  !isOfOtherCommit(model, pull);

/** The Runtime confirmed that the integration branch has all of its work, and nothing was pushed since. */
export const isIntegrated = (
  model: Pick<BranchModel, 'published'>,
  pull: Pick<ChangeRequest, 'state' | 'headCommit' | 'integrated'>,
): boolean =>
  pull.state === 'open' && pull.integrated !== undefined && !isOfOtherCommit(model, pull);

/** Why nothing the host says is about what is there; `undefined`: it is. */
function outdatedOf(
  model: BranchModel,
  { headCommit }: ChangeRequest,
  { pushed, fetch }: PullContext,
): PullSummary | undefined {
  // The host answers about the version before the push for some seconds: nothing it says of its
  // checks and conflicts is about the commits that were just sent.
  // One that was just created has no commit yet, so it is never the one before the push.
  if (pushed && headCommit !== model.head && (headCommit || pushed === 'reading')) {
    return pushed === 'reading'
      ? { icon: 'reading', first: message('git.page.pulls.reading') }
      : { icon: 'info', first: message('git.page.pulls.beforePush') };
  }

  // A fetch reads both sides again, and the page makes one by itself when it opens.
  if (pushed || !isOfOtherCommit(model, { headCommit })) {
    return undefined;
  }

  const remote = model.remote ?? '';

  return fetch === 'running'
    ? { icon: 'reading', first: message('git.page.pulls.reading') }
    : {
        icon: 'info',
        first: message(
          fetch === 'allowed' ? 'git.page.pulls.otherCommitFetch' : 'git.page.pulls.otherCommit',
          { remote },
        ),
      };
}

function hostState(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): HostState | undefined {
  const { headline, base } = pull;
  const { provider } = context.list;
  const host = hostText(pull, provider);
  // Being solved here, or solved, and the host does not know it yet.
  if (
    (headline === 'conflict' || pull.merge?.blockers[0]?.kind === 'conflict') &&
    base === model.target &&
    (model.merge !== undefined ||
      (model.incoming.total === 0 && leftOutOf(model.remoteBranch, pull).total > 0))
  ) {
    return {
      icon: 'info',
      text: message('git.page.pulls.conflictThere', { base, provider: provider.name }),
      isFirst: true,
    };
  }

  return headline !== 'ready'
    ? host
    : isEverythingReady(model, pull, context)
      ? { icon: 'ready', text: message('git.page.pulls.ready') }
      : {
          icon: 'passed',
          text: message('git.page.pulls.readyThere', { provider: provider.name }),
        };
}

/** How one that is not open ended, and what was not in it. */
export function endedSummary(
  model: BranchModel,
  pull: ChangeRequest,
  { list, now, locale, pushed }: PullContext,
): PullSummary {
  const outside = pushed ? [] : outsideOf(model, pull);

  return {
    icon: 'state',
    first: endedText(pull, list.integration, now, locale),
    ...(outside.length > 0
      ? { second: message('git.page.pulls.leftOutside', { parts: outside }) }
      : {}),
  };
}

/** What the page says of the open pull request. */
export function openPullState(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): OpenPullState {
  const outside = context.pushed ? [] : outsideOf(model, pull);
  const leavesOut =
    outside.length > 0 ? message('git.page.pulls.leavesOut', { parts: outside }) : undefined;
  const warning = leavesOut && ({ icon: 'attention', first: leavesOut } as const);
  const outdated = outdatedOf(model, pull, context);
  if (outdated) {
    return { outdated, said: warning };
  }

  const { ci, headCommit } = pull;
  const host = hostState(model, pull, context);

  return {
    // Passed, for a commit that nobody could compare with what was pushed, says too much.
    ci:
      ci && !(ci.result === 'passed' && !model.published && headCommit !== model.head)
        ? { result: ci.result, text: countedCi(ci) }
        : undefined,
    said: !host
      ? warning
      : !leavesOut
        ? { icon: host.icon, first: host.text }
        : host.isFirst
          ? { icon: host.icon, first: sentence(host.text), second: leavesOut }
          : { icon: 'attention', first: leavesOut, second: sentence(host.text) },
  };
}
