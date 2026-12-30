import { useMemo } from 'react';
import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';
import type { ContinueChoice } from './api';
import { useMergeAnswers } from './mergeAnswers';
import { useContinueReadiness } from './queries';
import { changedSince, filesOfReadiness } from './reviewedFiles';

export interface MergeReview {
  readonly choice: ContinueChoice;
  readonly readiness: ContinueReadiness | undefined;
  /** What Continue needs is read again for the last choice or for files that changed: it waits. */
  readonly isRechecking: boolean;
  /** That read failed. */
  readonly isUnread: boolean;
  /** What was shown of each file when the owner confirmed it; absent without a confirmation that holds. */
  readonly reviewed: readonly ReviewedFile[] | undefined;
  /** Reviewed, and other now: the files that changed since, none when it is not known which. */
  readonly changed: readonly string[] | undefined;
  readonly onInclude: (path: string, isIncluded: boolean) => void;
  readonly onAccept: (path: string, isAccepted: boolean) => void;
  /** What the page shows of each file, confirmed; `undefined` takes it back. */
  readonly onReviewed: (shown: readonly ReviewedFile[] | undefined) => void;
  /** The Engine refused Continue: these reviewed files are not the ones there. */
  readonly onRefused: (paths: readonly string[]) => void;
  /** Reads again what Continue needs for the owner's choice, if there is one. */
  readonly readAgain: () => void;
}

/**
 * The owner's part in a stopped merge: files outside the conflicts taken in, conflicts kept as Git
 * left them, and the confirmation of what was reviewed. The confirmation holds for that content
 * alone: once a file is another one, whoever wrote it, it has to be given again.
 */
export function useMergeReview(
  specId: string,
  operationId: string | undefined,
  ofStatus: ContinueReadiness | undefined,
): MergeReview {
  const answers = useMergeAnswers(operationId);
  const { included, accepted, reviewed } = answers;
  // Only what the Engine can still take: a file staged since (in the editor, by the agent, by a
  // refused Continue) needs no acceptance, and an outside change undone needs no inclusion. A choice
  // naming one would refuse Continue for good.
  const choice = useMemo(() => {
    const canAccept = new Set(
      (ofStatus?.conflicts ?? [])
        .filter(({ resolution }) => resolution === 'choice-required' || resolution === 'accepted')
        .map(({ path }) => path),
    );
    const canInclude = new Set(
      (ofStatus?.outsideChanges ?? [])
        .filter(({ change }) => change !== 'staged')
        .map(({ path }) => path),
    );

    return {
      include: [...included].filter((path) => canInclude.has(path)).sort(),
      accept: [...accepted].filter((path) => canAccept.has(path)).sort(),
    };
  }, [included, accepted, ofStatus]);
  const isChosen = choice.include.length > 0 || choice.accept.length > 0;
  const chosen = useContinueReadiness(specId, operationId, choice, ofStatus?.reviewFingerprint);
  const readiness = isChosen ? chosen.data : ofStatus;
  const isUnread = isChosen && chosen.isError && !chosen.isFetching;
  const isRechecking =
    !isUnread && (readiness === undefined || (isChosen && chosen.isPlaceholderData));
  const isSame =
    readiness !== undefined &&
    reviewed?.fingerprint === readiness.reviewFingerprint &&
    reviewed.refused === undefined;

  return {
    choice,
    readiness,
    isRechecking,
    isUnread,
    reviewed: isSame ? reviewed.shown : undefined,
    changed:
      reviewed && readiness && !isSame && !isRechecking
        ? [
            ...new Set([
              ...changedSince(reviewed.files, filesOfReadiness(readiness)),
              ...(reviewed.refused ?? []),
            ]),
          ].sort()
        : undefined,
    onInclude: answers.onInclude,
    onAccept: answers.onAccept,
    onReviewed: (shown) => {
      if (readiness) {
        answers.onReviewed(readiness, shown);
      }
    },
    onRefused: answers.onRefused,
    readAgain: () => {
      if (isChosen) {
        void chosen.refetch();
      }
    },
  };
}
