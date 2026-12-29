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
  'merge',
]);

type Call = (...args: unknown[]) => Promise<unknown>;

/** Of a read: the API it was asked of, and its name there. */
export type ReadName =
  | 'checkout.state'
  | 'branch.status'
  | 'remote.state'
  | 'pulls.list'
  | 'pulls.details'
  | 'pulls.form';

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
  let waiting: { name: string; go: () => void; fail: (error: Error) => void }[] = [];
  const end = (each: (one: (typeof waiting)[number]) => void) => {
    const ended = waiting;
    waiting = [];
    ended.forEach(each);
  };

  return {
    /** The names of the reads since the last operation answered. */
    asked: (): readonly string[] => asked,
    /** Reads wait from now on, without an operation. */
    hold: () => {
      isHeld = true;
    },
    /** With names: these alone; the others go on waiting. */
    release: (...names: readonly ReadName[]) => {
      const isMeant = ({ name }: { readonly name: string }) =>
        names.length === 0 || (names as readonly string[]).includes(name);
      isHeld = names.length > 0;
      const others = waiting.filter((one) => !isMeant(one));
      waiting = waiting.filter(isMeant);
      end(({ go }) => go());
      waiting = others;
    },
    /** With names: these alone; the others come. */
    fail: (...names: readonly ReadName[]) => {
      isHeld = false;
      end(({ name, go, fail }) =>
        names.length === 0 || (names as readonly string[]).includes(name)
          ? fail(new Error('The Runtime did not answer.'))
          : go(),
      );
    },
    over: <T extends object>(of: 'checkout' | 'branch' | 'remote' | 'pulls', api: T): T =>
      Object.fromEntries(
        Object.entries(api as Record<string, Call>).map(([method, call]) => [
          method,
          async (...args: unknown[]) => {
            const name = `${of}.${method}`;
            if (READS.has(method)) {
              asked.push(name);
              if (isHeld) {
                await new Promise<void>((go, fail) => waiting.push({ name, go, fail }));
              }

              return call(...args);
            }

            try {
              return await call(...args);
            } finally {
              if (OPERATIONS.has(method) && !isOwnFetch(args[0])) {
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
