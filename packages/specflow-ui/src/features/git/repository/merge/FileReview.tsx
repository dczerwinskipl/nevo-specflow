import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, Icon, cn, useSecondaryNavigation } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import type { ShownFiles } from '../../changes/ChangesViewer';
import { keepsWhat, phaseOf } from '../model/merge';
import {
  isSameFile,
  nextToReview,
  reviewFiles,
  reviewProgress,
  type MergeFile,
} from '../model/review';
import { shownFor, type SelectionReads, type Shown } from '../model/selection';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import type { RepositorySelection } from '../page/useRepositorySelection';

/** What stands beside the diff of a file that somebody reviews. */
interface FileReview {
  readonly isReviewed: boolean;
  /** What a press does: marks the file, keeps it, takes it in, or takes the mark back. */
  readonly label: Message;
  /** The diff is not on the screen yet, or the files are not the owner's now. */
  readonly isHeld: boolean;
  readonly done: number;
  readonly all: number;
}

interface FileReviews {
  /** The file beside the page. */
  readonly current: MergeFile | undefined;
  readonly of: (file: MergeFile) => FileReview | undefined;
  /** `onNext`: where the next file is shown; without it, beside the page. */
  readonly onPress: (file: MergeFile, onNext?: (next: MergeFile) => void) => void;
  readonly onShown: (file: MergeFile, files: ShownFiles | undefined) => void;
  /** The changes of a file as the merge has it now, for a screen over the page. */
  readonly shown: (file: MergeFile) => Shown;
}

const Context = createContext<FileReviews | null>(null);

/** The review of the merge the page shows; `null` where there is no page. */
export const useFileReviews = (): FileReviews | null => useContext(Context);

/** Only the changes are asked for, not how a commit of them is called. */
const NO_TEXTS: SelectionReads['texts'] = { unpushed: '', origin: '', commitDetail: () => '' };

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

interface PressedKey {
  isDown: boolean;
  /** It presses the button again and again. */
  isRepeating: boolean;
}

/** The key that presses a button: one press is one file, and never the button that gets the focus next. */
function usePressedKey() {
  const key = useRef<PressedKey>({ isDown: false, isRepeating: false });
  useEffect(() => {
    const onDown = ({ repeat }: KeyboardEvent) => {
      key.current = { isDown: true, isRepeating: repeat };
    };

    const onUp = () => {
      key.current = { isDown: false, isRepeating: false };
    };

    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', onUp);

    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', onUp);
    };
  }, []);

  return key;
}

/** About a second: a screen slides away over the page, and the merge is read for the last choice. */
const FRAMES = 60;

/**
 * Focus on the button of the conflict, or on its place in the heading until it can be pressed. A key
 * that is still down would press it: that one ends the merge.
 */
function focusMergeAction(key: { readonly current: PressedKey }, frames = FRAMES) {
  if (key.current.isDown) {
    requestAnimationFrame(() => focusMergeAction(key, frames));

    return;
  }

  const place = document.querySelector<HTMLElement>(
    '[data-repository-section="conflict"] [data-section-action]',
  );
  const button = place?.querySelector<HTMLElement>('button:not(:disabled)');
  (button ?? place)?.focus();
  if (frames > 0 && (!button || document.activeElement !== button)) {
    requestAnimationFrame(() => focusMergeAction(key, frames - 1));
  }
}

/**
 * One owner of going through the files of a merge that waits, one diff after another: what can be
 * marked, what comes next, and where the focus goes at the end.
 */
export function FileReviewProvider({
  page,
  selection,
  children,
}: {
  readonly page: RepositoryPageState;
  readonly selection: RepositorySelection;
  readonly children: ReactNode;
}) {
  const { model, unread, update, mergeDiff } = page;
  const { merge } = model;
  const { navigation, isSplit, list } = selection;
  const view = update.view?.kind === 'merge' ? update.view : undefined;
  const say = useMessage();
  const { announce, region } = useAnnouncer();
  const stack = useSecondaryNavigation();
  const key = usePressedKey();
  const [onScreen, setOnScreen] = useState<
    { readonly file: MergeFile; readonly files: ShownFiles } | undefined
  >(undefined);
  // Marked, and still beside the page until the next one takes its place: its button does not change.
  const [left, setLeft] = useState<MergeFile | undefined>(undefined);

  const files = merge && view ? reviewFiles(merge, view) : [];
  const isWaiting =
    !merge ||
    !view ||
    phaseOf(merge, view) === 'agent' ||
    view.isFinishing === true ||
    view.busy === true;
  const canReview = merge?.canAnswer === true && model.canViewWorktree;

  const of = (file: MergeFile): FileReview | undefined => {
    const state = files.find((one) => isSameFile(one, file))?.state;
    if (!canReview || state === undefined || state === 'open' || state === 'staged') {
      return undefined;
    }

    const isLeft = isSameFile(left, file);
    const isReviewed = state === 'reviewed' && !isLeft;
    const conflict = merge?.conflicts.find(({ path }) => path === file.item);
    const isOnScreen = isSameFile(onScreen?.file, file) && onScreen?.files === 'shown';

    return {
      isReviewed,
      label: isReviewed
        ? message('git.page.merge.undoReview')
        : state === 'choice' && conflict
          ? keepsWhat(conflict)
          : message(state === 'left' ? 'git.page.merge.include' : 'git.page.merge.markReviewed'),
      isHeld:
        isWaiting ||
        isLeft ||
        (!isReviewed && (!isOnScreen || mergeDiff.shownOf(file.item) === undefined)),
      ...reviewProgress(files),
    };
  };

  const reviews: FileReviews = {
    current: currentOf(),
    of,
    shown: ({ show, item }) => shownFor({ show, item }, model, { unread, texts: NO_TEXTS }, true),
    onShown: (file, shown) => {
      setOnScreen(shown && { file, files: shown });
      if (shown && !isSameFile(left, file)) {
        setLeft(undefined);
      }
    },
    onPress: (file, onNext = showBeside) => {
      const review = of(file);
      const shown = mergeDiff.shownOf(file.item);
      if (!review || review.isHeld || key.current.isRepeating) {
        return;
      }

      if (review.isReviewed) {
        update.actions.onUndoReview([file.item]);

        return;
      }

      if (shown === undefined) {
        return;
      }

      const state = files.find((one) => isSameFile(one, file))?.state;
      update.actions.onReview([
        {
          path: file.item,
          shown,
          chosen: state === 'choice' ? 'accepted' : state === 'left' ? 'included' : undefined,
        },
      ]);
      const next = nextToReview(files, file);
      const { done, all } = reviewProgress(
        files.map((one) => (isSameFile(one, file) ? { ...one, state: 'reviewed' } : one)),
      );
      if (next) {
        setLeft(file);
        announce(
          say(
            message('git.page.merge.reviewedNext', {
              file: nameOf(file.item),
              next: nameOf(next.item),
              index: done + 1,
              all,
            }),
          ),
        );
        onNext(next);
      } else {
        announce(say(message('git.page.merge.reviewProgress', { done, all })));
        void end();
      }
    },
  };

  return (
    <Context.Provider value={reviews}>
      {children}
      {region}
    </Context.Provider>
  );

  function currentOf(): MergeFile | undefined {
    const { show, item = show === 'conflict' ? merge?.conflicts[0]?.path : undefined } =
      navigation.selected ?? {};

    return merge && item !== undefined && (show === 'conflict' || show === 'outside')
      ? { show, item }
      : undefined;
  }

  function showBeside(next: MergeFile) {
    navigation.onShow({ ...next, ...(list?.name === next.show ? { list: list.name } : {}) });
  }

  /** Every file was read: what is next to do is on the page. */
  async function end() {
    if (!isSplit) {
      await stack.close();
      // The workspace gives the focus back to what opened the screen: after that.
      requestAnimationFrame(() => requestAnimationFrame(() => focusMergeAction(key)));

      return;
    }

    if (list && !list.isBeside) {
      list.onBack();
    }

    requestAnimationFrame(() => focusMergeAction(key));
  }
}

const ReviewedMark = () => {
  const { t } = useTranslation();

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <Icon name="circle-check" size="sm" className="text-status-success" />
      {t('git.page.merge.state.reviewed')}
    </span>
  );
};

function ReviewButton({
  review: { label, isHeld },
  onPress,
  className,
}: {
  readonly review: FileReview;
  readonly onPress: () => void;
  readonly className?: string;
}) {
  const say = useMessage();

  // Held, it keeps the focus: it waits for a moment, and the next press is the next file.
  return (
    <Button
      size="sm"
      variant="secondary"
      className={cn('shrink-0', className)}
      aria-disabled={isHeld || undefined}
      // The button stays and the file changes under it: a double click is one answer, about one file.
      onClick={({ detail }) => (detail > 1 ? undefined : onPress())}
      data-review-file=""
    >
      {say(label)}
    </Button>
  );
}

/** At the end of the pane's header: how far the review is, and the file that is open. */
export function ReviewInHeader() {
  const { t } = useTranslation();
  const reviews = useFileReviews();
  const { current } = reviews ?? {};
  const review = current && reviews?.of(current);

  return review ? (
    // Beside a long button and a narrow pane the words wrap under the edge, and never the button: how
    // far the review is stands on the page too. The padding is the room of the focus ring.
    <div className="-m-1.5 flex h-11 min-w-min shrink-[999] flex-wrap-reverse content-end items-center justify-end gap-3 overflow-hidden p-1.5 text-body-sm text-content-secondary">
      {review.isReviewed ? (
        <ReviewedMark />
      ) : (
        <span className="shrink-0 tabular-nums">
          {t('git.page.merge.reviewProgress', { done: review.done, all: review.all })}
        </span>
      )}
      <ReviewButton review={review} onPress={() => reviews?.onPress(current)} />
    </div>
  ) : null;
}

/**
 * After the diff of a file. The changes say here whether they are on the screen; on a phone, whose
 * header has no room for it, the button stands here too.
 */
export function ReviewAfterFile({
  file,
  files,
  onNext,
}: {
  readonly file: MergeFile;
  readonly files: ShownFiles;
  /** On a phone: the screen shows the next file in its place. */
  readonly onNext?: (next: MergeFile) => void;
}) {
  const { t } = useTranslation();
  const reviews = useFileReviews();
  const { show, item } = file;
  const say = useEffectEvent((shown: ShownFiles | undefined) => reviews?.onShown(file, shown));
  useEffect(() => {
    say(files);

    return () => say(undefined);
  }, [show, item, files]);

  const review = onNext && reviews?.of(file);

  return review ? (
    <div className="grid justify-items-start gap-1 px-4 pt-4 pb-6 text-body-md text-content-secondary">
      {review.isReviewed ? (
        <ReviewedMark />
      ) : (
        <span className="tabular-nums">
          {t('git.page.merge.reviewProgress', { done: review.done, all: review.all })}
        </span>
      )}
      <ReviewButton
        review={review}
        onPress={() => reviews?.onPress(file, onNext)}
        className="pointer-coarse:min-h-11"
      />
    </div>
  ) : null;
}
