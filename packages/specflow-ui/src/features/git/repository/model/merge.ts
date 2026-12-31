import { message, type Message } from '../../../../i18n/message';
import { isWithoutConflicts, WHOLE_MERGE } from '../../branch-update/reviewedFiles';
import type { ConflictFile, MergeView } from '../../branch-update/statusView';
import type { ActionState } from './actions';
import { isFolded, SHOWN } from './lists';
import type { OpenMerge } from './model';
import { reviewFiles, reviewProgress } from './review';

/** Who acts on a merge that waits: an agent, whoever solves the files, or the owner who ends it. */
export type MergePhase = 'agent' | 'solving' | 'finishing';

const isOpen = ({ state }: ConflictFile) => state === 'open';
const isChoice = ({ state }: Pick<ConflictFile, 'state'>) =>
  state === 'choice-required' || state === 'accepted';

export function phaseOf(
  { conflicts }: Pick<OpenMerge, 'conflicts'>,
  { readiness, stop }: Pick<MergeView, 'readiness' | 'stop'>,
): MergePhase {
  return readiness?.turnRunning === true || stop !== undefined
    ? 'agent'
    : conflicts.some(isOpen)
      ? 'solving'
      : 'finishing';
}

/** Why a file that Git left without markers asks for a choice. Git does not say which side did it. */
export function whatHappened({ kind, state, from }: ConflictFile): Message | undefined {
  if (!isChoice({ state })) {
    return undefined;
  }

  switch (kind) {
    case 'binary':
      return message('git.page.merge.happened.binary');
    case 'delete-modify':
      return message('git.page.merge.happened.deleteModify');
    case 'rename':
      return from
        ? message('git.page.merge.happened.renamed', {
            from: from.slice(from.lastIndexOf('/') + 1),
          })
        : message('git.page.merge.happened.rename');
    default:
      return message('git.page.merge.happened.noMarkers');
  }
}

/** What a choice keeps: the version Git left in the worktree. */
export const keepsWhat = ({ kind, present }: ConflictFile): Message =>
  message(
    kind === 'delete-modify'
      ? present
        ? 'git.page.merge.keep.file'
        : 'git.page.merge.keep.deleted'
      : 'git.page.merge.keep.version',
  );

/** What waits for an answer, by the owner's choices so far. */
export interface MergeLeft {
  readonly open: number;
  readonly choices: number;
  /** Outside the conflicts and neither taken in nor undone. */
  readonly outside: number;
  /** Outside the conflicts and in the index already: only Git takes them out of it. */
  readonly staged: number;
}

export function leftOf(
  { conflicts, outside }: Pick<OpenMerge, 'conflicts' | 'outside'>,
  { accepted, included }: Pick<MergeView, 'accepted' | 'included'>,
): MergeLeft {
  return {
    open: conflicts.filter(isOpen).length,
    choices: conflicts.filter(
      ({ path, state }) => state === 'choice-required' && !accepted.has(path),
    ).length,
    outside: outside.filter(({ path, change }) => change !== 'staged' && !included.has(path))
      .length,
    staged: outside.filter(({ change }) => change === 'staged').length,
  };
}

/** Every conflict has its answer: what is left is outside of them, and to end the merge. */
export const areConflictsDone = ({ open, choices }: MergeLeft): boolean =>
  open === 0 && choices === 0;

/** The files outside the conflict are the next thing to decide about: nothing else is left. */
export function areOutsideNext(
  merge: Pick<OpenMerge, 'conflicts' | 'outside'>,
  view: MergeView,
): boolean {
  const left = leftOf(merge, view);

  return (
    phaseOf(merge, view) === 'finishing' && areConflictsDone(left) && left.outside + left.staged > 0
  );
}

/** Rows of the page in one column, where the pull request has to stay on the first screen. */
const IN_ONE_COLUMN = 3;
/** At the end the files outside the conflict are what the merge waits for. */
const AT_THE_END = { conflicts: 1, outside: 3 };

/** A list with one more row than the limit shows it: a link never stands for a single row. */
const upTo = (limit: number, total: number): number => (total - limit === 1 ? total : limit);

/**
 * How many rows of its two lists an open merge shows on the page. The rest is among the changes, so
 * that dozens of files do not push the pull request and the branch off the screen.
 */
export function mergeRows(
  { conflicts, outside }: Pick<OpenMerge, 'conflicts' | 'outside'>,
  {
    left,
    isOneColumn,
    isOutsideOpen,
    linesAbove,
  }: {
    readonly left: MergeLeft;
    readonly isOneColumn: boolean;
    readonly isOutsideOpen: boolean;
    /** What else the section says before its files, in lines. */
    readonly linesAbove: number;
  },
): { readonly conflicts: number; readonly outside: number } {
  const inFull = ({ length }: { readonly length: number }) => (isFolded(length) ? SHOWN : length);
  if (!isOneColumn) {
    return { conflicts: inFull(conflicts), outside: inFull(outside) };
  }

  const isEnding = areConflictsDone(left) && isOutsideOpen;
  const limits = isEnding
    ? { ...AT_THE_END }
    : // Opened by the reader before its turn, the files outside are as every other list of the page.
      { conflicts: IN_ONE_COLUMN, outside: inFull(outside) };
  const longer = isEnding ? 'outside' : 'conflicts';
  limits[longer] = Math.max(limits[longer] - linesAbove, 1);

  return {
    conflicts: Math.min(upTo(limits.conflicts, conflicts.length), conflicts.length),
    outside: Math.min(upTo(limits.outside, outside.length), outside.length),
  };
}

/**
 * Whether the changes beside the page show the files as they are now. `loading`, `unread`: there are
 * none yet, and the first read runs or failed.
 */
export type ShownDiff = 'current' | 'loading' | 'unread' | 'reading' | 'behind';

export interface FinishState {
  /** What the one button does: opens the next file to answer about, or ends the merge. */
  readonly does: 'review' | 'finish';
  readonly action: ActionState;
  /** What to know beside a button that can be pressed. */
  readonly note?: Message;
  /** What the reason is about can be read again. */
  readonly canReadAgain?: true;
  /**
   * All files can be confirmed together: they cannot be opened here, or the merge has no conflict and
   * its result was not recorded.
   */
  readonly canReview: boolean;
}

/** More names than this are counted. */
const NAMED = 3;

function changedText(paths: readonly string[]): Message {
  const names = paths.map((path) => path.slice(path.lastIndexOf('/') + 1));
  if (names.length === 0) {
    return message('git.page.merge.changedSinceReview');
  }

  return message('git.page.merge.filesChangedSinceReview', {
    count: names.length,
    files:
      names.length > NAMED
        ? message('git.page.merge.filesAndMore', {
            files: names.slice(0, NAMED).join(', '),
            count: names.length - NAMED,
          })
        : names.join(', '),
  });
}

/**
 * Whether the merge can be finished, and the one thing it waits for, in the order in which it is
 * done. The Engine checks all of it again.
 */
export function finishState(
  merge: Pick<OpenMerge, 'conflicts' | 'outside'>,
  view: MergeView,
  diff: ShownDiff,
  /** Without the right to see the files there is no diff to read one by one. */
  canOpenFiles: boolean,
): FinishState {
  if (view.isFinishing) {
    return {
      does: 'finish',
      action: { kind: 'running', label: message('git.page.merge.finishing') },
      canReview: false,
    };
  }

  const held = (reason?: Message, more: Partial<FinishState> = {}): FinishState => ({
    does: 'finish',
    action: { kind: 'held', ...(reason ? { reason } : {}) },
    canReview: false,
    ...more,
  });
  const { readiness } = view;
  /**
   * What the button waits for while the changes beside the page are not those of the files. Only a list
   * that is read right now leads to them already: the button under the diff waits for it.
   */
  const notShown = (does: FinishState['does']): FinishState | undefined => {
    if (view.isUnread || diff === 'unread') {
      return held(message('git.page.merge.unread'), { does, canReadAgain: true });
    }

    if (does === 'review' && diff !== 'behind') {
      return undefined;
    }

    // A read that takes a moment: the button waits, and nothing appears to say so.
    if (!readiness || view.rechecking || diff === 'loading') {
      return held();
    }

    if (diff === 'reading') {
      return held(message('git.page.merge.readingChanges'));
    }

    return diff === 'behind'
      ? held(message('git.page.merge.oldChanges'), { does, canReadAgain: true })
      : undefined;
  };

  /** The answers are under the diffs: the button leads there. */
  const review = (note: Message): FinishState =>
    notShown('review') ?? { does: 'review', action: { kind: 'ready' }, note, canReview: false };
  const answer = (note: Message) => (canOpenFiles ? review(note) : held(note));
  const left = leftOf(merge, view);
  if (view.busy) {
    return held();
  }

  if (left.choices > 0) {
    return answer(message('git.page.merge.chooseFirst', { count: left.choices }));
  }

  if (left.staged > 0) {
    return held(message('git.page.merge.stagedFirst'));
  }

  if (left.outside > 0) {
    return answer(message('git.page.merge.outsideFirst'));
  }

  const { done, all } = reviewProgress(reviewFiles(merge, view));
  const isWholeLeft = isWithoutConflicts(readiness) && !view.reviewed.has(WHOLE_MERGE);
  if (canOpenFiles && done < all) {
    return review(
      view.changed && view.changed.length > 0
        ? message('git.page.merge.changedAndReviewed', {
            changed: changedText(view.changed),
            done,
            all,
          })
        : message('git.page.merge.toReview', { done, all }),
    );
  }

  const waits = notShown('finish');
  if (waits) {
    return waits;
  }

  if (done < all || isWholeLeft) {
    return held(
      view.changed
        ? changedText(view.changed)
        : // Another line of the section says already what to look at.
          isWholeLeft
          ? undefined
          : message('git.page.merge.allResolved', { count: Math.max(merge.conflicts.length, 1) }),
      { canReview: true },
    );
  }

  return readiness?.ready
    ? {
        does: 'finish',
        action: { kind: 'ready' },
        note: message('git.page.merge.willFinish'),
        canReview: true,
      }
    : held(message('git.page.merge.notReady'), { canReadAgain: true, canReview: true });
}
