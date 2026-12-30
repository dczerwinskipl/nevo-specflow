import { setTimeout as delay } from 'node:timers/promises';

import {
  readBranchComparison,
  type MergedChange,
  type PublicClosePreview,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/**
 * The pull request of a Specification's branch into its integration branch that is still open, as the
 * host said last. Never rejects.
 */
export type OpenChangeRequestOf = (
  specId: string,
) => Promise<{ readonly number: number; readonly url: string } | undefined>;

/** A preview does not wait longer for Git: the Close closes the pull request also when it is not named. */
const WAIT_MS = 3_000;

/**
 * The one a Close through a pull request closes: all of the work of the branch is in the integration
 * branch. While that is not proved, the pull request is the way to get it there.
 */
export async function requestToClose(
  engine: SpecFlowEngine,
  { specId }: PublicClosePreview,
  open: Awaited<ReturnType<OpenChangeRequestOf>>,
  merged: readonly MergedChange[],
  waitMs = WAIT_MS,
): ReturnType<OpenChangeRequestOf> {
  if (open === undefined) {
    return undefined;
  }

  const compared = await Promise.race([
    readBranchComparison(engine, specId, merged).catch(() => undefined),
    delay(waitMs, undefined, { ref: false }),
  ]);

  return compared?.integration.state === 'integrated' ? open : undefined;
}
