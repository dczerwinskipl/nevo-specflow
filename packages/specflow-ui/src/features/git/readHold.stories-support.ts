/** What the page asks for again after an operation; the rest of an API is passed on. */
const READS: ReadonlySet<string> = new Set(['state', 'status', 'list', 'details', 'form']);
const OPERATIONS: ReadonlySet<string> = new Set([
  'update',
  'continue',
  'abort',
  'recover',
  'resolver',
  'stopAndAbort',
  'fetch',
  'push',
  'pull',
  'pullIntegration',
  'commit',
  'create',
  'markReady',
]);

type Call = (...args: unknown[]) => Promise<unknown>;

/** The fetch the page makes on its own: nothing waits for it. */
const isOwnFetch = (input: unknown) =>
  typeof input === 'object' && input !== null && 'ifOlderThanSeconds' in input;

/**
 * The time between the answer of an operation and the reads after it. Once an operation answered,
 * also with a refusal, every read of the APIs passed through `over` waits until `release`.
 */
export function createReadHold() {
  const asked: string[] = [];
  let isHeld = false;
  let waiting: { go: () => void; fail: (error: Error) => void }[] = [];
  const end = (each: (one: (typeof waiting)[number]) => void) => {
    isHeld = false;
    const ended = waiting;
    waiting = [];
    ended.forEach(each);
  };

  return {
    /** The names of the reads since the last operation answered. */
    asked: (): readonly string[] => asked,
    release: () => end(({ go }) => go()),
    fail: () => end(({ fail }) => fail(new Error('The Runtime did not answer.'))),
    over: <T extends object>(api: T): T =>
      Object.fromEntries(
        Object.entries(api as Record<string, Call>).map(([name, call]) => [
          name,
          async (...args: unknown[]) => {
            if (READS.has(name)) {
              asked.push(name);
              if (isHeld) {
                await new Promise<void>((go, fail) => waiting.push({ go, fail }));
              }

              return call(...args);
            }

            try {
              return await call(...args);
            } finally {
              if (OPERATIONS.has(name) && !isOwnFetch(args[0])) {
                isHeld = true;
                asked.length = 0;
              }
            }
          },
        ]),
      ) as T,
  };
}

export type ReadHold = ReturnType<typeof createReadHold>;
