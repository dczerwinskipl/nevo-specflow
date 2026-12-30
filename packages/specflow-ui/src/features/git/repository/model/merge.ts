import { message, type Message } from '../../../../i18n/message';
import type { ConflictFile, MergeView } from '../../branch-update/statusView';
import type { ActionState } from './actions';
import type { OpenMerge } from './model';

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

/**
 * Whether the changes beside the page show the files as they are now. `loading`, `unread`: there are
 * none yet, and the first read runs or failed.
 */
export type ShownDiff = 'current' | 'loading' | 'unread' | 'reading' | 'behind';

export interface FinishState {
  readonly action: ActionState;
  /** What the reason is about can be read again. */
  readonly canReadAgain?: true;
  /** The resolved files can be confirmed as reviewed: the page shows what would be committed. */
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
): FinishState {
  if (view.isFinishing) {
    return {
      action: { kind: 'running', label: message('git.page.merge.finishing') },
      canReview: false,
    };
  }

  const held = (reason?: Message, more: Partial<FinishState> = {}): FinishState => ({
    action: { kind: 'held', ...(reason ? { reason } : {}) },
    canReview: false,
    ...more,
  });
  const left = leftOf(merge, view);
  const { readiness } = view;
  if (view.busy) {
    return held();
  }

  if (left.choices > 0) {
    return held(message('git.page.merge.chooseFirst', { count: left.choices }));
  }

  if (left.staged > 0) {
    return held(message('git.page.merge.stagedFirst'));
  }

  if (left.outside > 0) {
    return held(message('git.page.merge.outsideFirst'));
  }

  if (view.isUnread || diff === 'unread') {
    return held(message('git.page.merge.unread'), { canReadAgain: true });
  }

  // A read that takes a moment: the button waits, and nothing appears to say so.
  if (!readiness || view.rechecking || diff === 'loading') {
    return held();
  }

  if (diff !== 'current') {
    return diff === 'reading'
      ? held(message('git.page.merge.readingChanges'))
      : held(message('git.page.merge.oldChanges'), { canReadAgain: true });
  }

  if (!view.reviewed) {
    return held(
      view.changed
        ? changedText(view.changed)
        : message('git.page.merge.allResolved', { count: Math.max(merge.conflicts.length, 1) }),
      { canReview: true },
    );
  }

  return readiness.ready
    ? { action: { kind: 'ready' }, canReview: true }
    : held(message('git.page.merge.notReady'), { canReadAgain: true, canReview: true });
}
