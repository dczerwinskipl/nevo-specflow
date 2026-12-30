import { createContext, useContext } from 'react';
import { Button } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { isOfMerge, type ChangesSource } from '../../changes/source';
import type { HostParts } from '../../changes/viewerFrame';
import type { MergeFile } from '../model/review';
import { useFileReviews } from './FileReview';
import { FileState } from './FileState';

const NextFile = createContext<((next: MergeFile) => void) | undefined>(undefined);

/** A screen over the page goes to the next file itself; without it, the choice of the page changes. */
export const ShowNextFile = NextFile.Provider;

/**
 * Under each open file of a merge: why there is a choice, and the answer about this file alone, held
 * until its diff is on the screen. A file that cannot be answered for here says what it waits for.
 */
function MergeFileFooter({
  list,
  path,
  isRead,
}: {
  readonly list: MergeFile['show'];
  readonly path: string;
  readonly isRead: boolean;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const reviews = useFileReviews();
  const onNext = useContext(NextFile);
  const { happened, answer, mark } = reviews?.of(path) ?? {};
  // Beside a button its words say the same.
  const shownMark = mark && (answer ? answer.isReviewed : mark.icon === 'waits') ? mark : undefined;
  if (!reviews || (!happened && !answer && !shownMark)) {
    return null;
  }

  // Held, the button keeps the focus: it waits for a moment.
  const isHeld = answer !== undefined && (answer.isHeld || (!answer.isReviewed && !isRead));
  const label = answer && say(answer.label);
  const progress = reviews.progressOf(list);

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle px-4 py-3 text-body-sm text-content-secondary pointer-coarse:text-body-md"
      data-merge-file={path}
    >
      {happened ? <p className="w-full">{say(happened)}</p> : null}
      {label ? (
        <Button
          size="sm"
          variant="secondary"
          className="shrink-0 pointer-coarse:min-h-11"
          // There is one under each file.
          aria-label={`${label}: ${path}`}
          aria-disabled={isHeld || undefined}
          // A double click is one answer.
          onClick={({ detail }) =>
            detail > 1 || isHeld ? undefined : reviews.onPress(path, onNext)
          }
          data-review-file=""
        >
          {label}
        </Button>
      ) : null}
      {shownMark ? <FileState mark={shownMark} /> : null}
      {answer && onNext ? (
        // Over the page, whose heading says it: here it is under the reader's eyes.
        <span className="ml-auto shrink-0 text-body-sm text-content-muted" data-review-count="">
          <span aria-hidden="true">{t('git.page.merge.reviewCount', progress)}</span>
          <span className="sr-only">{t('git.page.merge.reviewProgress', progress)}</span>
        </span>
      ) : null}
    </div>
  );
}

function MergeRowState({ path }: { readonly path: string }) {
  const mark = useFileReviews()?.of(path).mark;

  return mark ? <FileState isIconOnly mark={mark} /> : null;
}

function MergeSummary({ list }: { readonly list: MergeFile['show'] }) {
  const { t } = useTranslation();
  const progress = useFileReviews()?.progressOf(list);

  return progress && progress.all > 0 ? t('git.page.merge.reviewProgress', progress) : null;
}

const partsOf = (list: MergeFile['show']): HostParts => ({
  FileFooter: (props) => <MergeFileFooter list={list} {...props} />,
  RowState: MergeRowState,
  Summary: () => <MergeSummary list={list} />,
});

// Components: made once, so that they stay the same ones.
const CONFLICT_PARTS = partsOf('conflict');
const OUTSIDE_PARTS = partsOf('outside');

/** What the changes of a merge have beside its diffs; nothing for other changes. */
export const mergePartsOf = (source: ChangesSource): HostParts | undefined =>
  isOfMerge(source) ? (source.pathsOf === 'outside' ? OUTSIDE_PARTS : CONFLICT_PARTS) : undefined;
