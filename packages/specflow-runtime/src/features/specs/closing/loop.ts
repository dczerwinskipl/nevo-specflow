import type { PublicClosing } from '@nevo/specflow-engine';

import { createHoldTimer } from '../../hold-timer';
import { createAlarms } from './alarms';

/** The Engine ends a cancel at the first look 15 s after the host closed the pull request. */
const AFTER_CANCEL_MS = 16_000;

/**
 * How long the same try to remove the worktree has to stand still before the next one. A removal that
 * the CLI runs now looks like one whose process ended, and a new try would take it over.
 */
const REMOVAL_RESTS_MS = 5 * 60_000;

/** The id of a look at every closing. */
const EVERY_ONE = 'every-one';

export interface ClosingLoopOptions {
  /** Every closing of the project that is not over. */
  readonly closings: () => Promise<readonly PublicClosing[]>;
  /**
   * Goes on with one as far as it gets now, and answers it as it is then; `undefined`: it is over.
   * The worktree is removed only when `mayRemove` says so.
   */
  readonly look: (
    operationId: string,
    mayRemove: (closing: PublicClosing) => boolean,
  ) => Promise<PublicClosing | undefined>;
  /** `operationId` is absent when the closings could not be read at all. */
  readonly onFailure: (error: unknown, operationId?: string) => void;
}

export type ClosingLoop = ReturnType<typeof createClosingLoop>;

/**
 * Goes on with the closings that wait for a pull request: a look at each one a minute, one after
 * another, and one more when the Engine stops waiting for a first check. It reads which ones there are every time, because the CLI or another Runtime can start
 * one; without any that is a look into an empty folder. What only a person can settle is left alone.
 */
export function createClosingLoop({ closings, look, onFailure }: ClosingLoopOptions) {
  let state: 'not-started' | 'runs' | 'stopped' = 'not-started';
  let turn: Promise<unknown> = Promise.resolve();
  const running = new Map<string, Promise<unknown>>();
  const failures = new Map<string, { readonly at: string; readonly inARow: number }>();
  const removals = new Map<string, { readonly attempt: string; readonly since: number }>();
  const lookLater = (id: string) => {
    turn = turn.then(() => (id === EVERY_ONE ? lookAtAll() : lookAt(id)));
  };

  const everyMinute = createHoldTimer(lookLater);
  const afterCancel = createHoldTimer(lookLater, AFTER_CANCEL_MS);
  const firstChecks = createAlarms(lookLater);
  const lookInTime = (operationId: string, closing: PublicClosing | undefined) =>
    firstChecks.set(operationId, closing?.firstCheckUntil);

  /** Runs `action` when nothing else in this Runtime goes on with the same closing. */
  function alone<T>(operationId: string, action: () => Promise<T>): Promise<T> {
    const result = (running.get(operationId) ?? Promise.resolve()).then(action);
    const settled = result
      .catch(() => undefined)
      .finally(() => {
        if (running.get(operationId) === settled) {
          running.delete(operationId);
        }
      });
    running.set(operationId, settled);

    return result;
  }

  function mayRemove({ operationId, removal }: PublicClosing): boolean {
    if (removal?.attempt === undefined) {
      return true;
    }

    const seen = removals.get(operationId);
    if (seen?.attempt === removal.attempt) {
      return Date.now() - seen.since >= REMOVAL_RESTS_MS;
    }

    removals.set(operationId, { attempt: removal.attempt, since: Date.now() });

    return false;
  }

  const lookAt = (operationId: string) =>
    alone(operationId, async () => {
      if (state !== 'runs') {
        return;
      }

      try {
        // It may have ended or got a decision to wait for since: in a request, or in the CLI.
        const known = (await closings()).find((closing) => closing.operationId === operationId);
        const now =
          known === undefined || needsDecision(known)
            ? known
            : await look(operationId, (closing) => !needsDecision(closing) && mayRemove(closing));
        failures.delete(operationId);
        lookInTime(operationId, now);
        if (now === undefined) {
          removals.delete(operationId);
        }
      } catch (error) {
        failures.set(operationId, {
          at: new Date().toISOString(),
          inARow: (failures.get(operationId)?.inARow ?? 0) + 1,
        });
        onFailure(error, operationId);
      }
    });

  async function lookAtAll(): Promise<void> {
    if (state !== 'runs') {
      return;
    }

    everyMinute.hold(EVERY_ONE, true);
    try {
      for (const closing of await closings()) {
        lookInTime(closing.operationId, closing);
        lookLater(closing.operationId);
      }
    } catch (error) {
      onFailure(error);
    }
  }

  return {
    alone,
    /** When the last look at it ended in an error, and not for the first time in a row. */
    failedAt(operationId: string): string | undefined {
      const failure = failures.get(operationId);

      return failure && failure.inARow > 1 ? failure.at : undefined;
    },
    /** A person cancels it, and the host was not sure yet. */
    lookAfterCancel: (operationId: string): void => {
      if (state === 'runs') {
        afterCancel.hold(operationId, true);
      }
    },
    start: (): void => {
      state = 'runs';
      lookLater(EVERY_ONE);
    },
    stop: (): void => {
      state = 'stopped';
      everyMinute.stop();
      afterCancel.stop();
      firstChecks.stop();
    },
  };
}

/** The worktree stays until a person decides about its files. */
export function needsDecision({ removal }: PublicClosing): boolean {
  return removal?.reason === 'files-need-decision' || removal?.reason === 'worktree-changed';
}
