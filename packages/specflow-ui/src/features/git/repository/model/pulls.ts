import type { ChangeRequest, CiSummary } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import { ciResult, endedText, headlineText } from '../../change-requests/changeRequestView';
import { openPullOf, type PullRequestList, type BranchModel } from './model';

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
}

/**
 * The icon of the first line. `ready` alone is green: the host would merge, and what it has is
 * everything there is. `headline`: the host's own state, `state`: a draft without one, or how it
 * ended.
 */
export type PullIcon = 'reading' | 'info' | 'attention' | 'ready' | 'passed' | 'headline' | 'state';

/** A pull request in at most two lines, the more important one first. */
export interface PullSummary {
  readonly icon: PullIcon;
  readonly first: Message;
  readonly second?: Message | undefined;
}

/** What the host says of the version it has. */
interface HostState {
  readonly icon: PullIcon;
  readonly text: Message;
  /** It prevents a merge, so it comes before what a merge would leave out. */
  readonly isFirst?: true;
  /** The text ends with a period of its own. */
  readonly isSentence?: true;
}

const sentence = (text: Message) => message('git.page.sentence', { text });
const beside = (first: Message, second: Message) =>
  message('git.page.pulls.beside', { first, second });

/**
 * The commits that are here and not in the pull request. Commits that another branch of the remote has
 * are not in an open one either.
 */
export const leftOutCount = (
  { unpushed, notPublished }: BranchModel,
  { state }: Pick<ChangeRequest, 'state'>,
): number => unpushed.total || (state === 'open' ? notPublished : 0);

/** The commits and the files that are here and not in the pull request. */
function outsideOf(model: BranchModel, pull: ChangeRequest): readonly Message[] {
  const { unpushed, areFilesKnown, isRemoteKnown } = model;
  // One half alone would read as all of it.
  if (!areFilesKnown || !isRemoteKnown) {
    return [];
  }

  // Of an open update they are the merge itself; one that SpecFlow lost sight of only left them there.
  const files = model.operation === 'lost' ? model.held : model.files;
  const count = leftOutCount(model, pull);
  const commits = message('git.page.pulls.outsideCommits', { count });
  const isOnlyRecords =
    files.length === 0 &&
    unpushed.total > 0 &&
    unpushed.first.length === unpushed.total &&
    unpushed.first.every(({ recordsOnly }) => recordsOnly === true);

  return [
    ...(count > 0
      ? [isOnlyRecords ? message('git.page.pulls.onlyRecords', { commits }) : commits]
      : []),
    ...(files.length > 0
      ? [
          message(count > 0 ? 'git.page.pulls.outsideFiles' : 'git.page.pulls.outsideFilesAlone', {
            count: files.length,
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

/** The headline of the host, and CI beside it unless the headline is about CI itself. */
function hostText(pull: ChangeRequest, { list: { provider } }: PullContext): Message | undefined {
  const { headline, ci, base, merge } = pull;
  switch (headline) {
    case undefined:
      return undefined;
    case 'ci-failed': {
      const blockers = merge?.blockers.map(({ kind }) => kind) ?? [];

      return blockers.includes('conflict')
        ? beside(ciResult('failed'), message('git.page.pulls.alsoConflict', { base }))
        : blockers.includes('changes-requested')
          ? beside(ciResult('failed'), message('git.page.pulls.alsoReview'))
          : ci
            ? countedCi(ci)
            : ciResult('failed');
    }

    case 'ci-running':
      return ci ? countedCi(ci) : ciResult('running');
    case 'ci-not-started':
    case 'ci-waiting':
    case 'ci-passed':
    case 'no-checks':
      return headlineText(headline, pull, provider);
    default: {
      const text = headlineText(headline, pull, provider);

      return ci
        ? beside(
            text,
            ci.result === 'none' ? message('git.page.pulls.noChecks') : ciResult(ci.result),
          )
        : headline === 'conflict'
          ? message('git.page.pulls.conflict', { base })
          : text;
    }
  }
}

/** The host has everything there is, as of now, and would merge it for this reader. */
const isEverythingReady = (
  model: BranchModel,
  { headCommit }: ChangeRequest,
  { list }: PullContext,
) =>
  model.arePullsRead &&
  model.areFilesKnown &&
  model.files.length === 0 &&
  model.held.length === 0 &&
  model.operation === undefined &&
  model.isPushed &&
  headCommit !== undefined &&
  headCommit === model.head &&
  !list.failure &&
  list.can.merge;

function hostState(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): HostState | undefined {
  const { headCommit, headline, base, draft } = pull;
  const { list, pushed } = context;
  // The host answers about the version before the push for some seconds: nothing it says of its
  // checks and conflicts is about the commits that were just sent.
  // One that was just created has no commit yet, so it is never the one before the push.
  if (pushed && headCommit !== model.head && (headCommit || pushed === 'reading')) {
    return pushed === 'reading'
      ? { icon: 'reading', text: message('git.page.pulls.reading') }
      : { icon: 'info', text: message('git.page.pulls.beforePush'), isSentence: true };
  }

  // Somebody else pushed, or the host is behind: whoever did it, this is not about what is there.
  if (!pushed && headCommit && model.published && headCommit !== model.published) {
    return {
      icon: 'info',
      text: message('git.page.pulls.otherCommit', { remote: model.remote ?? '' }),
      isSentence: true,
    };
  }

  // Being solved here, or solved, and the host does not know it yet.
  if (
    headline === 'conflict' &&
    base === model.target &&
    (model.merge !== undefined || (model.incoming.total === 0 && model.unpushed.total > 0))
  ) {
    return {
      icon: 'info',
      text: message('git.page.pulls.conflictThere', { base, provider: list.provider.name }),
      isFirst: true,
    };
  }

  if (headline === 'ready') {
    return !isEverythingReady(model, pull, context)
      ? {
          icon: 'passed',
          text: message('git.page.pulls.readyThere', { provider: list.provider.name }),
        }
      : {
          icon: 'ready',
          text:
            pull.ci?.result === 'none'
              ? beside(message('git.page.pulls.ready'), message('git.page.pulls.noChecks'))
              : message('git.page.pulls.ready'),
        };
  }

  // Passed, for a commit that nobody could compare with what was pushed.
  if (headline === 'ci-passed' && !model.published && headCommit !== model.head) {
    return undefined;
  }

  const text = hostText(pull, context);
  if (!text) {
    return draft ? { icon: 'state', text: message('git.changeRequests.draft') } : undefined;
  }

  return {
    // The host's green is about its own version alone, and the page says more than that.
    icon: headline === 'ci-passed' ? 'passed' : 'headline',
    text: draft ? message('git.changeRequests.draftWithResult', { result: text }) : text,
    ...(headline !== undefined && PREVENTS_MERGE.has(headline) ? { isFirst: true } : {}),
  };
}

const PREVENTS_MERGE: ReadonlySet<NonNullable<ChangeRequest['headline']>> = new Set([
  'ci-failed',
  'conflict',
  'changes-requested',
  'conversations',
  'blocked',
]);

/** What the page says under the title of a pull request; `undefined`: the host says nothing. */
export function pullSummary(
  model: BranchModel,
  pull: ChangeRequest,
  context: PullContext,
): PullSummary | undefined {
  const outside = context.pushed ? [] : outsideOf(model, pull);
  if (pull.state !== 'open') {
    return {
      icon: 'state',
      first: endedText(pull, context.list.integration, context.now, context.locale),
      ...(outside.length > 0
        ? { second: message('git.page.pulls.leftOutside', { parts: outside }) }
        : {}),
    };
  }

  const host = pull === openPullOf(model) ? hostState(model, pull, context) : undefined;
  const leavesOut =
    outside.length > 0 ? message('git.page.pulls.leavesOut', { parts: outside }) : undefined;
  if (!leavesOut || !host) {
    return host
      ? { icon: host.icon, first: host.text }
      : leavesOut && { icon: 'attention', first: leavesOut };
  }

  const said = host.isSentence ? host.text : sentence(host.text);

  return host.isFirst
    ? { icon: host.icon, first: said, second: leavesOut }
    : { icon: 'attention', first: leavesOut, second: said };
}

/** The host has the pushed commit in the pull request, or there is none to have it. */
export const isPushRead = (model: BranchModel): boolean => {
  const pull = openPullOf(model);

  return !pull?.headCommit || pull.headCommit === (model.published ?? model.head);
};
