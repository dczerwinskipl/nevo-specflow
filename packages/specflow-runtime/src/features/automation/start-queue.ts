/** A start that takes longer lets the next one go, which judges the checkout as it is then. */
const HOLD_MAX_MS = 60_000;

/** Keeps the turn after the work returned, until `held` settles. */
export type HoldTurn = (held: Promise<unknown>) => void;

/**
 * One start at a time in this Runtime, in the order asked, from its check until the next check sees what
 * it took. Not per checkout: agents in different checkouts share the limit of agents at once.
 *
 * Answers `undefined`, without the work, once the Runtime shuts down.
 */
export function createStartQueue(stopping: AbortSignal, holdMaxMs = HOLD_MAX_MS) {
  let last = Promise.resolve();

  return async function inTurn<T>(work: (hold: HoldTurn) => Promise<T>): Promise<T | undefined> {
    const before = last;
    const turn = Promise.withResolvers<void>();
    last = turn.promise;
    if (!stopping.aborted) {
      await settledOrAborted(before, stopping);
    }

    if (stopping.aborted) {
      turn.resolve();

      return undefined;
    }

    const timer = setTimeout(turn.resolve, holdMaxMs).unref();
    let held: Promise<unknown> | undefined;
    try {
      return await work((until) => {
        held = until;
      });
    } finally {
      void Promise.allSettled([held]).then(() => {
        clearTimeout(timer);
        turn.resolve();
      });
    }
  };
}

function settledOrAborted(before: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener('abort', done);
      resolve();
    };

    signal.addEventListener('abort', done);
    void before.then(done);
  });
}
