import type { PublicClosing } from '@nevo/specflow-engine';

/**
 * How long the same try to remove the worktree has to stand still before the next one. A removal that
 * the CLI runs now looks like one whose process ended, and a new try would take it over.
 */
const REMOVAL_RESTS_MS = 5 * 60_000;

/** A closing that is shown can have been read that long ago, before the work on it ended. */
const READ_BEFORE_MS = 10_000;

/**
 * Which tries to remove a worktree run in this Runtime. The Engine records a try before it starts and
 * its reason when it stops, so one without a reason either runs or was cut off. Every start is a new
 * try: one that nobody here works on never goes on.
 */
export function createRemovals() {
  const work = new Map<string, { readonly running: number; readonly endedAt?: number }>();
  /** Per closing, the last try that was seen while nobody here worked on it. */
  const left = new Map<string, { readonly attempt: string; readonly since: number }>();

  /** When `attempt` was first seen with nobody here at work; that is now for a new one. */
  function leftSince(operationId: string, attempt: string): number {
    const seen = left.get(operationId);
    if (seen?.attempt === attempt) {
      return seen.since;
    }

    const since = Date.now();
    left.set(operationId, { attempt, since });

    return since;
  }

  return {
    /** Something that can remove the worktree starts; call the answer when it ended. */
    starts(operationId: string): () => void {
      work.set(operationId, { running: (work.get(operationId)?.running ?? 0) + 1 });

      return () =>
        work.set(operationId, {
          running: (work.get(operationId)?.running ?? 1) - 1,
          endedAt: Date.now(),
        });
    },
    /** Whether the loop may start a try: there was none, or the last one stood still long enough. */
    mayStart: ({ operationId, removal }: PublicClosing): boolean =>
      removal?.attempt === undefined ||
      Date.now() - leftSince(operationId, removal.attempt) >= REMOVAL_RESTS_MS,
    /** Whether the last try has no reason and does not run here. The CLI can run it. */
    isInterrupted({ operationId, step, removal }: PublicClosing): boolean {
      const { running = 0, endedAt } = work.get(operationId) ?? {};
      if (
        step !== 'worktree' ||
        removal?.attempt === undefined ||
        removal.reason !== undefined ||
        running > 0
      ) {
        return false;
      }

      const isKnown = left.get(operationId)?.attempt === removal.attempt;
      if (!isKnown && endedAt !== undefined && Date.now() - endedAt < READ_BEFORE_MS) {
        return false;
      }

      leftSince(operationId, removal.attempt);

      return true;
    },
    forget(operationId: string): void {
      left.delete(operationId);
    },
  };
}
