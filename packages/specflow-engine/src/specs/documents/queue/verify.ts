import type { CommitPort } from '../../../version-control/commits/port';
import { decideBatchReplay } from '../changes/inspection';
import type { BatchPathExpectation } from '../changes/journal';
import { inspectBatch } from './inspect';

/**
 * Whether the checkout's HEAD holds the recorded post state of EVERY batch path and the working
 * tree agrees: the proof that a commit made by hand, or an amended one, is the batch.
 */
export async function headHoldsWholeBatch(
  commits: CommitPort,
  root: string,
  expectations: readonly BatchPathExpectation[],
): Promise<boolean> {
  const split = await commits.effectivePaths(
    root,
    expectations.map((entry) => entry.path),
  );
  if (split.effective.length > 0) {
    return false;
  }

  return decideBatchReplay(await inspectBatch(root, expectations, split.facts)) === 'done';
}
