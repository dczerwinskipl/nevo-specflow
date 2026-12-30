import type { PublicClosing } from '@nevo/specflow-engine';

import { createHoldTimer } from '../../hold-timer';

/** The Engine ends a cancel at the first look 15 s after the host closed the pull request. */
const AFTER_CANCEL_MS = 16_000;

/**
 * How long the same try to remove the worktree has to stand still before the next one. A removal that
 * the CLI runs now looks like one whose process ended, and a new try would take it over.
 */
const REMOVAL_RESTS_MS = 5 * 60_000;

/** The timer id for a look at every closing. */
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
 * another, and only while there is one. What only a person can settle is left alone.
 */
export function createClosingLoop({ closings, look, onFailure }: ClosingLoopOptions) {
  let state: 'not-started' | 'runs' | 'stopped' = 'not-started';
  let turn: Promise<unknown> = Promise.resolve();
  const running = new Map<string, Promise<unknown>>();
  const failures = new Map<string, string>();
  const removals = new Map<string, { readonly attempt: string; readonly since: number }>();
  const lookLater = (id: string) => {
    turn = turn.then(() => (id === EVERY_ONE ? lookAtAll() : lookAt(id)));
  };

  const everyMinute = createHoldTimer(lookLater);
  const afterCancel = createHoldTimer(lookLater, AFTER_CANCEL_MS);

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

  /** Whoever started or read them: from now on they are looked at. */
  function notice(found: readonly PublicClosing[]): void {
    if (state !== 'runs') {
      return;
    }

    for (const closing of found) {
      everyMinute.hold(closing.operationId, !needsDecision(closing));
    }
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

  function forget(operationId: string): void {
    failures.delete(operationId);
    removals.delete(operationId);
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
        if (now === undefined) {
          forget(operationId);
        } else {
          failures.delete(operationId);
          notice([now]);
        }
      } catch (error) {
        failures.set(operationId, new Date().toISOString());
        onFailure(error, operationId);
        everyMinute.hold(operationId, true);
      }
    });

  async function lookAtAll(): Promise<void> {
    if (state !== 'runs') {
      return;
    }

    try {
      (await closings()).forEach(({ operationId }) => lookLater(operationId));
    } catch (error) {
      onFailure(error);
      everyMinute.hold(EVERY_ONE, true);
    }
  }

  return {
    alone,
    notice,
    /** When the last look at it ended in an error. */
    failedAt: (operationId: string): string | undefined => failures.get(operationId),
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
    },
  };
}

/** The worktree stays until a person decides about its files. */
export function needsDecision({ removal }: PublicClosing): boolean {
  return removal?.reason === 'files-need-decision' || removal?.reason === 'worktree-changed';
}
