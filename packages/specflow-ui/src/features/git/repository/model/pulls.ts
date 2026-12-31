import type { ChangeRequest, CiSummary, HostingProvider } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import {
  CI_HEADLINES,
  ciResult,
  endedText,
  headlineText,
  stateText,
} from '../../change-requests/changeRequestView';
import type { BranchCommit } from '../../branch-update/api';
import { leftOutOf } from '../../remote/leftOut';
import type { BranchModel, PullRequestList } from './model';

/** How what the host says of the pull request stands to a push of this window. */
export interface AfterPush {
  /** Of the version before it: `reading` while the host is asked again, `failed` when it stays so. */
  readonly pushed?: 'reading' | 'failed' | undefined;
  /** The remote has the pushed commit, and its checks can still be to come. */
  readonly hasPushed?: boolean | undefined;
}

/** What is asked about the version the host has, and when it was read. */
export interface PullContext extends AfterPush {
  readonly list: Pick<PullRequestList, 'provider' | 'integration' | 'failure' | 'can' | 'readAt'>;
  readonly now: number;
  readonly locale: string;
  /** A fetch, which also asks the host again: it runs now, or the reader may start one. */
  readonly fetch?: 'running' | 'allowed' | undefined;
  /** The Specification is being closed, or is closed: nothing of its work is merged any more. */
  readonly isClosing?: boolean | undefined;
}

/**
 * What the facts about a pull request follow from. A page that reads no more than this, such as
 * CI/CD, cannot ask for one that would need the rest.
 */
export type PullModel = Pick<
  BranchModel,
  | 'areFilesKnown'
  | 'arePullsRead'
  | 'fileCount'
  | 'files'
  | 'head'
  | 'held'
  | 'isPushed'
  | 'isRemoteKnown'
  | 'operation'
  | 'origin'
  | 'published'
  | 'remote'
  | 'remoteBranch'
>;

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

/** {@link leftOutside} with what it counts, for a dialog that lists it. */
export interface LeftOutside extends PullSummary {
  /** `first`: as many as the read of the remote names. */
  readonly commits: { readonly total: number; readonly first: readonly BranchCommit[] };
  readonly files: { readonly total: number; readonly paths: readonly string[] };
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

/**
 * The commits and the files that are here and not in the pull request, the same on every page that
 * says it. Nothing is asked of anybody for the commits that only record the work in SpecFlow.
 */
export function leftOutside(
  model: PullModel,
  pull: ChangeRequest,
  {
    list,
    pushed,
  }: Pick<PullContext, 'pushed'> & { readonly list: Pick<PullRequestList, 'provider'> },
): LeftOutside | undefined {
  const { areFilesKnown, isRemoteKnown } = model;
  // One half alone would read as all of it, and until a push is read again it is of before.
  if (pushed || !areFilesKnown || !isRemoteKnown) {
    return undefined;
  }

  // Of an open update they are the merge itself; one that SpecFlow lost sight of only left them there.
  const [paths, files] =
    model.operation === 'lost' ? [model.held, model.held.length] : [model.files, model.fileCount];
  const { total: count, code, commits: first } = leftOutOf(model.remoteBranch, pull);
  const commits = message('git.page.pulls.outsideCommits', { count });
  const isOnlyRecords = files === 0 && code === 0;
  const parts = [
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

  return parts.length === 0
    ? undefined
    : {
        icon: isOnlyRecords ? 'info' : 'attention',
        first:
          pull.state === 'open'
            ? message(`git.page.pulls.leavesOut.${list.provider.term}`, { parts })
            : message('git.page.pulls.leftOutside', { parts }),
        commits: { total: count, first },
        files: { total: files, paths: paths.map(({ path }) => path) },
      };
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
  model: PullModel,
  { headCommit }: ChangeRequest,
  { list, isClosing }: MergeContext,
) =>
  !isClosing &&
  model.arePullsRead &&
  model.areFilesKnown &&
  model.fileCount === 0 &&
  model.held.length === 0 &&
  model.operation === undefined &&
  model.isPushed &&
  model.origin.total === 0 &&
  headCommit !== undefined &&
  headCommit === model.head &&
  !list.failure &&
  list.can.merge;

type MergeContext = Pick<PullContext, 'isClosing'> & {
  readonly list: Pick<PullRequestList, 'provider' | 'failure' | 'can'>;
};

/**
 * That the host would merge it. Green, and said of the pull request, only when the host has everything
 * there is; else it is said of the version there. `undefined`: the host does not say so.
 */
export function readyToMerge(
  model: PullModel,
  pull: ChangeRequest,
  context: MergeContext,
): PullSummary | undefined {
  const { provider } = context.list;

  return pull.headline !== 'ready'
    ? undefined
    : isEverythingReady(model, pull, context)
      ? { icon: 'ready', first: message(`git.page.pulls.ready.${provider.term}`) }
      : {
          icon: 'passed',
          first: message('git.page.pulls.readyThere', { provider: provider.name }),
        };
}

/**
 * How an open one stands, in one phrase after its number. That it is ready is said by
 * {@link readyToMerge}, so no place calls it ready while CI/CD says it of the version there alone.
 */
export function openStateText(
  model: PullModel,
  pull: ChangeRequest,
  { now, locale, ...context }: MergeContext & Pick<PullContext, 'now' | 'locale'>,
): Message {
  const ready = readyToMerge(model, pull, context);

  return ready && ready.icon !== 'ready'
    ? ready.first
    : stateText({ changeRequest: pull, provider: context.list.provider }, now, locale);
}

/**
 * Why one that takes everything of here is not all there is: the remote has commits that are not here,
 * or a Git operation is unfinished. The Branch page has what to do about each.
 */
export function unsettledText({ origin, operation, remote }: PullModel): Message | undefined {
  return origin.total > 0
    ? message('git.remote.toPullCount', { count: origin.total, remote: remote ?? '' })
    : operation === 'open'
      ? message('git.operation.other')
      : undefined;
}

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

type VersionContext = Pick<PullContext, 'pushed' | 'fetch' | 'hasPushed'> & {
  readonly list: Pick<PullRequestList, 'provider'>;
};

/** Why nothing the host says is about what is there; `undefined`: it is. */
export function outdatedOf(
  model: Pick<PullModel, 'head' | 'published' | 'remote'>,
  { headCommit }: Pick<ChangeRequest, 'headCommit'>,
  { list, pushed, fetch }: VersionContext,
): PullSummary | undefined {
  const { term } = list.provider;
  // The host answers about the version before the push for some seconds: nothing it says of its
  // checks and conflicts is about the commits that were just sent.
  // One that was just created has no commit yet, so it is never the one before the push.
  if (pushed && headCommit !== model.head && (headCommit || pushed === 'reading')) {
    return pushed === 'reading'
      ? { icon: 'reading', first: message(`git.page.pulls.reading.${term}`) }
      : { icon: 'info', first: message(`git.page.pulls.beforePush.${term}`) };
  }

  // A fetch reads both sides again, and the page makes one by itself when it opens.
  if (pushed || !isOfOtherCommit(model, { headCommit })) {
    return undefined;
  }

  const remote = model.remote ?? '';

  return fetch === 'running'
    ? { icon: 'reading', first: message(`git.page.pulls.reading.${term}`) }
    : {
        icon: 'info',
        first: message(
          fetch === 'allowed'
            ? `git.page.pulls.otherCommitFetch.${term}`
            : `git.page.pulls.otherCommit.${term}`,
          { remote },
        ),
      };
}

/** What the confirmation of a merge says beside the merge itself, with the rules of the page. */
export interface MergeFacts {
  /** `reading`, `unknown`: nobody can say now whether there is anything. */
  readonly leftOut: LeftOutside | 'reading' | 'unknown' | undefined;
  /** The host spoke of another commit: this stands in place of whether it can be merged. */
  readonly outdated: PullSummary | undefined;
  readonly readiness: PullSummary | undefined;
}

/** The facts for a dialog, which keeps the pull request as it was when the dialog opened (`shown`). */
export interface MergeJudge {
  readonly ofMerge: (shown: ChangeRequest) => MergeFacts;
  /** What stays out can still grow. */
  readonly isAgentWorking: boolean;
}

/** `pull`: as the page has it now. `notKnown`: why nobody can say what stays out, when nobody can. */
export function mergeFacts(
  model: PullModel,
  { shown, pull }: Readonly<Record<'shown' | 'pull', ChangeRequest>>,
  context: Omit<VersionContext, 'list'> & MergeContext,
  notKnown: 'reading' | 'unknown',
): MergeFacts {
  const isKnown = !context.pushed && model.areFilesKnown && model.isRemoteKnown;
  // A dialog has no fetch to offer.
  const version = { ...context, fetch: context.fetch === 'running' ? context.fetch : undefined };

  return {
    leftOut: isKnown ? leftOutside(model, shown, context) : notKnown,
    // Before a fetch knows of a push by somebody else, only the host has the newer commit.
    outdated: outdatedOf(model, shown, version) ?? outdatedOf(model, pull, version),
    readiness: readyToMerge(model, shown, context),
  };
}

/** CI of a commit that the host does not know, or whose checks it did not start yet. */
export interface AwaitedCi {
  readonly icon: 'reading' | 'info';
  readonly text: Message;
  /** It names CI alone, not the pull request. */
  readonly isOfCi: boolean;
  /** What came of the commit that the host has, which says nothing about the newest one. */
  readonly earlier?: Message | undefined;
}

/**
 * What stands in place of the result of CI while the host has none of the newest commit. After a push
 * from here that is two moments: the host still names the old commit, and it names the new one whose
 * checks have not started. `undefined`: what it says of CI is about what is there.
 */
export function awaitedCi(
  model: Pick<PullModel, 'head' | 'published' | 'remote'>,
  { headCommit, ci }: Pick<ChangeRequest, 'headCommit' | 'ci'>,
  context: VersionContext,
): AwaitedCi | undefined {
  const waits = {
    icon: 'reading',
    text: message('git.page.pulls.awaitedCi'),
    isOfCi: true,
  } as const;
  const outdated = outdatedOf(model, { headCommit }, context);
  if (!outdated) {
    return context.hasPushed && ci?.result === 'not-started' ? waits : undefined;
  }

  // Without a check of the commit before nobody knows that there will be one.
  const hasCi = ci !== undefined && ci.result !== 'none';

  return {
    ...(context.pushed === 'reading' && hasCi
      ? waits
      : {
          icon: outdated.icon === 'reading' ? 'reading' : 'info',
          text: outdated.first,
          isOfCi: false,
        }),
    ...(hasCi && headCommit !== undefined
      ? {
          // Which one is newer is known only of a push from here.
          earlier: message(
            context.pushed ? 'git.page.pulls.earlierCi' : 'git.page.pulls.commitCi',
            {
              commit: headCommit.slice(0, 7),
              result: ciResult(ci.result),
            },
          ),
        }
      : {}),
  };
}

/** The host cannot merge it because both sides changed the same place. */
export const hasConflict = ({ headline, merge }: ChangeRequest): boolean =>
  headline === 'conflict' || merge?.blockers.some(({ kind }) => kind === 'conflict') === true;

/** What the host misses for its merge is the update of its branch. */
export const needsUpdate = (pull: ChangeRequest): boolean =>
  hasConflict(pull) || pull.merge?.blockers.some(({ kind }) => kind === 'behind') === true;

/** The conflict is being solved here, or is solved, and the host does not know it yet. */
export const isConflictSolvedHere = (model: BranchModel, pull: ChangeRequest): boolean =>
  model.merge !== undefined ||
  (model.incoming.total === 0 && leftOutOf(model.remoteBranch, pull).total > 0);

export const conflictThereText = (
  { base }: Pick<ChangeRequest, 'base'>,
  { name: provider }: HostingProvider,
): Message => message('git.page.pulls.conflictThere', { base, provider });

function hostState(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): HostState | undefined {
  const { provider } = context.list;
  if (hasConflict(pull) && pull.base === model.target && isConflictSolvedHere(model, pull)) {
    return { icon: 'info', text: conflictThereText(pull, provider), isFirst: true };
  }

  const ready = readyToMerge(model, pull, context);

  return ready ? { icon: ready.icon, text: ready.first } : hostText(pull, provider);
}

/** How one that is not open ended, and what was not in it. */
export function endedSummary(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): PullSummary {
  const { list, now, locale } = context;
  const outside = leftOutside(model, pull, context);

  return {
    icon: 'state',
    first: endedText(pull, list.integration, now, locale),
    ...(outside ? { second: outside.first } : {}),
  };
}

/** What the page says of the open pull request. */
export function openPullState(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): OpenPullState {
  const outside = leftOutside(model, pull, context);
  const awaited = awaitedCi(model, pull, context);
  if (awaited && outdatedOf(model, pull, context)) {
    return { outdated: { icon: awaited.icon, first: awaited.text }, said: outside };
  }

  const { ci, headCommit } = pull;
  const host = hostState(model, pull, context);

  return {
    // Passed, for a commit that nobody could compare with what was pushed, says too much.
    ci:
      ci && !(ci.result === 'passed' && !model.published && headCommit !== model.head)
        ? { result: ci.result, text: awaited?.text ?? countedCi(ci) }
        : undefined,
    said: !host
      ? outside
      : !outside
        ? { icon: host.icon, first: host.text }
        : host.isFirst
          ? { icon: host.icon, first: sentence(host.text), second: outside.first }
          : { ...outside, second: sentence(host.text) },
  };
}
