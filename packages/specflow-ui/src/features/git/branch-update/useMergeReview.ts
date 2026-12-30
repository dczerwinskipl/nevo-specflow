import { useMemo, useState } from 'react';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import type { ContinueChoice } from './api';
import { useContinueReadiness } from './queries';

export interface MergeReview {
  readonly choice: ContinueChoice;
  readonly readiness: ContinueReadiness | undefined;
  /** The readiness shown predates the last choice: Continue waits. */
  readonly isRechecking: boolean;
  readonly isReviewed: boolean;
  readonly onInclude: (path: string, isIncluded: boolean) => void;
  readonly onAccept: (path: string, isAccepted: boolean) => void;
  readonly onReviewed: (isReviewed: boolean) => void;
  /** Another merge starts without the choices of the last one. */
  readonly forget: () => void;
}

const NONE: ReadonlySet<string> = new Set();

const withPath = (paths: ReadonlySet<string>, path: string, isIn: boolean) =>
  new Set(isIn ? [...paths, path] : [...paths].filter((one) => one !== path));

/**
 * The owner's part in a stopped merge: files outside the conflicts taken in, conflicts kept as Git
 * left them, and the confirmation of the content that was reviewed.
 */
export function useMergeReview(
  specId: string,
  operationId: string | undefined,
  ofStatus: ContinueReadiness | undefined,
): MergeReview {
  const [included, setIncluded] = useState(NONE);
  const [accepted, setAccepted] = useState(NONE);
  const [reviewedFor, setReviewedFor] = useState<string | undefined>(undefined);
  // Only what the Engine can still take: a file staged since (in the editor, by the agent, by a
  // refused Continue) needs no acceptance, and an outside change undone needs no inclusion. A choice
  // naming one would refuse Continue for good.
  const choice = useMemo(() => {
    const canAccept = new Set(
      (ofStatus?.conflicts ?? [])
        .filter(({ resolution }) => resolution === 'choice-required' || resolution === 'accepted')
        .map(({ path }) => path),
    );
    const canInclude = new Set((ofStatus?.outsideChanges ?? []).map(({ path }) => path));

    return {
      include: [...included].filter((path) => canInclude.has(path)).sort(),
      accept: [...accepted].filter((path) => canAccept.has(path)).sort(),
    };
  }, [included, accepted, ofStatus]);
  const isChosen = choice.include.length > 0 || choice.accept.length > 0;
  const chosen = useContinueReadiness(specId, operationId, choice, ofStatus?.reviewFingerprint);
  const readiness = isChosen ? chosen.data : ofStatus;

  return {
    choice,
    readiness,
    isRechecking: isChosen && chosen.isPlaceholderData,
    isReviewed: readiness !== undefined && reviewedFor === readiness.reviewFingerprint,
    onInclude: (path, isIncluded) => setIncluded((paths) => withPath(paths, path, isIncluded)),
    onAccept: (path, isAccepted) => setAccepted((paths) => withPath(paths, path, isAccepted)),
    onReviewed: (isReviewed) =>
      setReviewedFor(isReviewed ? readiness?.reviewFingerprint : undefined),
    forget: () => {
      setIncluded(NONE);
      setAccepted(NONE);
    },
  };
}
