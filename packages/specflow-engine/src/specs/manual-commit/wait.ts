import { setTimeout as delay } from 'node:timers/promises';

import { DocumentError } from '../document-rules/errors';

/** How long the Engine waits for another commit of the checkout to end: Git may be slow on a busy computer. */
const COMMIT_WAIT_MS = 120_000;
const COMMIT_POLL_MS = 250;

/**
 * Runs `work` again while `passes` says that what refused it ends by itself, for at most `limitMs`
 * (`COMMIT_WAIT_MS`: a caller that has somebody waiting for it gives less); then the refusal is thrown. `work` changes nothing when it is refused. Never
 * inside a lock section: what it waits for needs that lock.
 */
export async function waitWhileRefused<T>(
  work: () => Promise<T>,
  passes: (error: unknown) => boolean | Promise<boolean>,
  limitMs = COMMIT_WAIT_MS,
): Promise<T> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    try {
      return await work();
    } catch (error) {
      if (Date.now() >= deadline || !(await passes(error))) {
        throw error;
      }
    }

    await delay(COMMIT_POLL_MS);
  }
}

/**
 * Another commit or document write of the checkout runs now. A checkout takes one commit at a time,
 * and a commit refused this way left no journal, so the same operation is sent again.
 */
export const isAnotherCommitRunning = (error: unknown): boolean =>
  error instanceof DocumentError &&
  error.code === 'SPEC_BUSY' &&
  (error.details?.cause === 'commit-in-progress' || error.details?.cause === 'write-in-progress');
