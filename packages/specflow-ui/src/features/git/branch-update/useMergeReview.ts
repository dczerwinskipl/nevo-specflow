import { useEffect, useEffectEvent, useMemo } from 'react';
import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';
import type { ContinueChoice } from './api';
import { useMergeAnswers } from './mergeAnswers';
import { useContinueReadiness } from './queries';
import { filesOfReadiness, isWithoutConflicts, WHOLE_MERGE } from './reviewedFiles';
import { markState, type ChosenAs } from './reviewMarks';

/** A file that the page shows and the owner has read; with `chosen` the same press keeps it. */
export interface ReadFile extends ReviewedFile {
  readonly chosen?: ChosenAs | undefined;
}

export interface MergeReview {
  readonly choice: ContinueChoice;
  readonly readiness: ContinueReadiness | undefined;
  /** What Continue needs is read again for the last choice or for files that changed: it waits. */
  readonly isRechecking: boolean;
  /** That read failed. */
  readonly isUnread: boolean;
  /** The files that were read and are still the same. */
  readonly reviewed: ReadonlySet<string>;
  /** What was shown of every file of the merge commit; absent until each of them was read. */
  readonly confirmation: readonly ReviewedFile[] | undefined;
  /** Read, and other now: the files that changed since, none when it is not known which. */
  readonly changed: readonly string[] | undefined;
  readonly onInclude: (path: string, isIncluded: boolean) => void;
  readonly onAccept: (path: string, isAccepted: boolean) => void;
  readonly onReview: (files: readonly ReadFile[]) => void;
  readonly onUndoReview: (paths: readonly string[]) => void;
  /** The Engine refused Continue: these reviewed files are not the ones there. */
  readonly onRefused: (paths: readonly string[]) => void;
  /** Reads again what Continue needs for the owner's choice, if there is one. */
  readonly readAgain: () => void;
}

/**
 * The owner's part in a stopped merge: files outside the conflicts taken in, conflicts kept as Git
 * left them, and the files that were read. A file counts as read for its content alone: once it is
 * another one, whoever wrote it, it has to be read again, also when it is then written back.
 */
export function useMergeReview(
  specId: string,
  operationId: string | undefined,
  ofStatus: ContinueReadiness | undefined,
): MergeReview {
  const answers = useMergeAnswers(operationId);
  const { included, accepted, marks } = answers;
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
  const settled = isRechecking ? undefined : readiness;

  // Whichever read of the merge knows it first.
  const states = useMemo(() => {
    if (!ofStatus) {
      return new Map<string, ReturnType<typeof markState>>();
    }

    const reads = [ofStatus, ...(settled ? [settled] : [])].map(filesOfReadiness);

    return new Map(
      [...marks].map(([path, mark]) => {
        const found = reads.map((files) =>
          markState(mark, files.get(path), ofStatus.reviewFingerprint),
        );

        return [path, found.find((state) => state !== 'holds') ?? 'holds'] as const;
      }),
    );
  }, [marks, ofStatus, settled]);
  const over = [...states].filter(([, state]) => state !== 'holds');
  const outdated = new Map(
    over.flatMap(([path, state]) => (state === 'gone' ? [] : [[path, state === 'changed']])),
  );
  const { onOutdated } = answers;
  const end = useEffectEvent(() =>
    onOutdated(
      outdated,
      over.map(([path]) => path),
    ),
  );
  const overKey = JSON.stringify(over);
  useEffect(() => {
    if (overKey !== '[]') {
      end();
    }
  }, [overKey]);

  const reviewed = new Set(
    [...marks.keys()].filter((path) => (states.get(path) ?? 'holds') === 'holds'),
  );
  const inMerge = ofStatus && filesOfReadiness(ofStatus);
  const changed = [...new Map([...answers.changed, ...outdated])].filter(([path]) =>
    inMerge?.has(path),
  );
  const committed = readiness ? [...readiness.conflicts, ...readiness.included] : undefined;
  const isRead = !isWithoutConflicts(ofStatus) || reviewed.has(WHOLE_MERGE);
  const confirmation = committed?.flatMap(({ path }) =>
    reviewed.has(path) ? [{ path, shown: marks.get(path)!.shown }] : [],
  );

  return {
    choice,
    readiness,
    isRechecking,
    isUnread,
    reviewed,
    confirmation: isRead && confirmation?.length === committed?.length ? confirmation : undefined,
    changed:
      changed.length === 0
        ? undefined
        : changed.flatMap(([path, isNamed]) => (isNamed ? [path] : [])).sort(),
    onInclude: answers.onInclude,
    onAccept: answers.onAccept,
    onReview: (files) => {
      const { reviewFingerprint: fingerprint } = ofStatus ?? {};
      if (!inMerge || fingerprint === undefined) {
        return;
      }

      answers.onReview(
        files.map(({ path, shown, chosen: as }) => ({
          path,
          mark: { shown, content: inMerge.get(path)?.content, fingerprint },
          chosen: as,
        })),
      );
    },
    onUndoReview: answers.onUndoReview,
    onRefused: (paths) => onOutdated(new Map(paths.map((path) => [path, true]))),
    readAgain: () => {
      if (isChosen) {
        void chosen.refetch();
      }
    },
  };
}
