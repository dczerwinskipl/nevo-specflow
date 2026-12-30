import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { Button, Icon, useSecondaryNavigation } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import type { Selection } from '../address';
import { keepsWhat, phaseOf, whatHappened } from '../model/merge';
import {
  isSameFile,
  nextToReview,
  reviewFiles,
  reviewProgress,
  type MergeFile,
} from '../model/review';
import { shownFor, type SelectionReads, type Shown } from '../model/selection';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import type { RepositorySelection } from '../page/repositorySelection';

/** What stands under the diff of a file of the merge. */
interface FileReview {
  /** Why Git asks for a choice. */
  readonly happened?: Message | undefined;
  /** Absent while there is nothing to answer, or for somebody who may only look. */
  readonly answer?: FileAnswer | undefined;
}

interface FileAnswer {
  readonly isReviewed: boolean;
  /** What a press does: marks the file, keeps it, takes it in, or takes the mark back. */
  readonly label: Message;
  /** The files are not the owner's now, or the changes are not the ones the merge has. */
  readonly isHeld: boolean;
}

interface FileReviews {
  readonly of: (path: string) => FileReview;
  /** `onNext`: where the next file is shown. */
  readonly onPress: (path: string, onNext?: (next: MergeFile) => void) => void;
  /** The changes of the merge as it is now, for a screen over the page. */
  readonly shown: (selection: Selection) => Shown;
}

const Context = createContext<FileReviews | null>(null);

/** The review of the merge the page shows; `null` where there is no page. */
export const useFileReviews = (): FileReviews | null => useContext(Context);

const NextFile = createContext<((next: MergeFile) => void) | undefined>(undefined);

/** A screen over the page goes to the next file itself; without it, the choice of the page changes. */
export const ShowNextFile = NextFile.Provider;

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
 * Focus on what `find` answers, or on its place until it is there and can be pressed. Not while a key
 * is down, which would press it.
 */
function focusSoon(
  key: { readonly current: PressedKey },
  find: () => { readonly place?: HTMLElement | null; readonly control?: HTMLElement | null },
  frames = FRAMES,
) {
  if (key.current.isDown) {
    requestAnimationFrame(() => focusSoon(key, find, frames));

    return;
  }

  const { control, place } = find();
  (control ?? place)?.focus({ preventScroll: true });
  if (frames > 0 && (!control || document.activeElement !== control)) {
    requestAnimationFrame(() => focusSoon(key, find, frames - 1));
  }
}

/** The button of the conflict: it ends the merge. */
function mergeAction() {
  const place = document.querySelector<HTMLElement>(
    '[data-repository-section="conflict"] [data-section-action]',
  );

  return { place, control: place?.querySelector<HTMLElement>('button:not(:disabled)') ?? null };
}

/** The header of a file among the changes, as Jump to file focuses it. */
const headerOf = (path: string) => ({
  control:
    [...document.querySelectorAll<HTMLElement>('[data-changes-file-toggle]')].find(
      ({ dataset }) => dataset.changesFileToggle === path,
    ) ?? null,
});

/**
 * One owner of going through the files of a merge that waits: what can be marked, what comes next, and
 * where the focus goes.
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
  const { navigation, isSplit } = selection;
  const view = update.view?.kind === 'merge' ? update.view : undefined;
  const say = useMessage();
  const { announce, region } = useAnnouncer();
  const stack = useSecondaryNavigation();
  const key = usePressedKey();

  const files = merge && view ? reviewFiles(merge, view) : [];
  const isWaiting =
    !merge ||
    !view ||
    phaseOf(merge, view) === 'agent' ||
    view.isFinishing === true ||
    view.busy === true;
  const canReview = merge?.canAnswer === true && model.canViewWorktree;

  const fileOf = (path: string) => files.find(({ item }) => item === path);

  const answerOf = (path: string): FileAnswer | undefined => {
    const state = fileOf(path)?.state;
    if (!canReview || state === undefined || state === 'open' || state === 'staged') {
      return undefined;
    }

    const isReviewed = state === 'reviewed';
    const conflict = merge?.conflicts.find((file) => file.path === path);

    return {
      isReviewed,
      label: isReviewed
        ? message('git.page.merge.undoReview')
        : state === 'choice' && conflict
          ? keepsWhat(conflict)
          : message(state === 'left' ? 'git.page.merge.include' : 'git.page.merge.markReviewed'),
      isHeld: isWaiting || (!isReviewed && mergeDiff.shownOf(path) === undefined),
    };
  };

  const reviews: FileReviews = {
    of: (path) => {
      const conflict = merge?.conflicts.find((file) => file.path === path);

      return { happened: conflict && whatHappened(conflict), answer: answerOf(path) };
    },
    shown: (asked) => shownFor(asked, model, { unread, texts: NO_TEXTS }),
    onPress: (path, onNext = navigation.onShow) => {
      const answer = answerOf(path);
      const file = fileOf(path);
      const shown = mergeDiff.shownOf(path);
      if (!file || !answer || answer.isHeld || key.current.isRepeating) {
        return;
      }

      if (answer.isReviewed) {
        takeBack(file);

        return;
      }

      if (shown === undefined) {
        return;
      }

      const { state } = file;
      update.actions.onReview([
        {
          path,
          shown,
          chosen: state === 'choice' ? 'accepted' : state === 'left' ? 'included' : undefined,
        },
      ]);
      const next = nextToReview(files, mergeDiff.kindOf, file);
      const { done, all } = reviewProgress(
        files.map((one) => (isSameFile(one, file) ? { ...one, state: 'reviewed' } : one)),
      );
      if (next) {
        announce(
          say(
            message('git.page.merge.reviewedNext', {
              file: nameOf(path),
              next: nameOf(next.item),
              index: done + 1,
              // One that is not taken in yet does not count until it is.
              all: Math.max(all, done + 1),
            }),
          ),
        );
        onNext(next);
        focusSoon(key, () => headerOf(next.item));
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

  /** The whole answer: a version that was kept or a file that was taken in is not chosen any more. */
  function takeBack({ show, item }: MergeFile) {
    const { onInclude, onAccept, onUndoReview } = update.actions;
    if (show === 'outside') {
      onInclude(item, false);
    } else if (view?.accepted.has(item)) {
      onAccept(item, false);
    } else {
      onUndoReview([item]);
    }
  }

  /** Every file was read: what is next to do is on the page. */
  async function end() {
    if (!isSplit) {
      await stack.close();
      // The workspace gives the focus back to what opened the screen: after that.
      requestAnimationFrame(() => requestAnimationFrame(() => focusSoon(key, mergeAction)));

      return;
    }

    requestAnimationFrame(() => focusSoon(key, mergeAction));
  }
}

/**
 * Under each open file of a merge: why there is a choice, and the answer about this file alone, held
 * until its diff is on the screen.
 */
export function MergeFileFooter({
  path,
  isRead,
}: {
  readonly path: string;
  readonly isRead: boolean;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const reviews = useFileReviews();
  const onNext = useContext(NextFile);
  const { happened, answer } = reviews?.of(path) ?? {};
  if (!happened && !answer) {
    return null;
  }

  // Held, the button keeps the focus: it waits for a moment.
  const isHeld = answer !== undefined && (answer.isHeld || (!answer.isReviewed && !isRead));

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle px-4 py-3 text-body-sm text-content-secondary pointer-coarse:text-body-md"
      data-merge-file={path}
    >
      {happened ? <p className="w-full">{say(happened)}</p> : null}
      {answer ? (
        <>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0 pointer-coarse:min-h-11"
            aria-disabled={isHeld || undefined}
            // A double click is one answer.
            onClick={({ detail }) =>
              detail > 1 || isHeld ? undefined : reviews?.onPress(path, onNext)
            }
            data-review-file=""
          >
            {say(answer.label)}
          </Button>
          {answer.isReviewed ? (
            <span className="flex shrink-0 items-center gap-1.5">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.page.merge.state.reviewed')}
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
