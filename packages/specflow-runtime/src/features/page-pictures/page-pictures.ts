import type { Drawing, PageDrawer } from './drawer/port';
import { PictureRefusal, type PagePictures } from './port';

/** Browsers at once in one Runtime. */
const BROWSERS = 2;
/** For a whole call with its wait: an adapter ends a tool call after 30 s. */
const CALL_LIMIT_MS = 25_000;

/** Lets `count` run at once; the rest waits in its order. */
function createSlots(count: number) {
  let free = count;
  const waiting: (() => void)[] = [];

  return {
    async take(signal: AbortSignal): Promise<void> {
      signal.throwIfAborted();
      if (free > 0) {
        free -= 1;

        return;
      }

      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          signal.removeEventListener('abort', leave);
          resolve();
        };

        const leave = () => {
          waiting.splice(waiting.indexOf(enter), 1);
          reject(signal.reason as Error);
        };

        waiting.push(enter);
        signal.addEventListener('abort', leave, { once: true });
      });
    },
    release() {
      const next = waiting.shift();
      if (next) {
        next();
      } else {
        free += 1;
      }
    },
  };
}

/** `work`, or the reason of `signal` at once: `work` ends only when its program is gone. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      reject(signal.reason as Error);
    };

    work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', stop);
    });
    if (signal.aborted) {
      stop();
    } else {
      signal.addEventListener('abort', stop, { once: true });
    }
  });
}

export function createPagePictures(options: {
  readonly drawer: PageDrawer;
  readonly limitMs?: number;
}): PagePictures {
  const { drawer, limitMs = CALL_LIMIT_MS } = options;
  const slots = createSlots(BROWSERS);
  const closing = new AbortController();
  /** The calls whose browser may still run, also when they already answered. */
  const open = new Set<Promise<void>>();

  return {
    async take(request, signal) {
      const limit = AbortSignal.timeout(limitMs);
      const stop = AbortSignal.any([signal, closing.signal, limit]);
      let drawing: Drawing | undefined;
      const refusal = (duringWait: boolean, error: unknown) => {
        if (error instanceof PictureRefusal) {
          return error;
        }

        if (signal.aborted || closing.signal.aborted) {
          return new PictureRefusal('The call was stopped before there was a picture.');
        }

        if (!limit.aborted) {
          return new PictureRefusal(
            'The program that draws this page ended before there was a picture. The page may take too much memory, or write or return far too much at once. Correct it, or go on without a picture and say in your answer that you have not seen how it looks.',
            { cause: error },
          );
        }

        const seconds = `${String(Math.round(limitMs / 1000))} s`;

        if (duringWait) {
          return new PictureRefusal(
            `Other pictures are being taken, and none of them ended within ${seconds}. Try again.`,
          );
        }

        const since = drawing?.browserSince();
        // Most of the limit went to a wait for other pictures or to the start of the browser.
        if (since === undefined || performance.now() - since < limitMs / 2) {
          return new PictureRefusal(
            `There was no picture within ${seconds}. The browser ${
              since === undefined
                ? 'did not start in time'
                : 'started late, so there was little time left to draw the page'
            }. Look once more. If that fails too, go on without a picture, and say in your answer that you have not seen how it looks.`,
          );
        }

        return new PictureRefusal(
          `There was no picture within ${seconds}. A script of the page may never end, or the page may be too heavy to draw. Correct it, or look at a smaller part with area "screen".`,
        );
      };

      const gone = Promise.withResolvers<void>();
      open.add(gone.promise);
      const leave = () => {
        open.delete(gone.promise);
        gone.resolve();
      };

      try {
        await slots.take(stop);
      } catch (error) {
        leave();

        throw refusal(true, error);
      }

      const starting = drawer.start(request, stop);
      try {
        return await unlessAborted(
          starting.then((started) => {
            drawing = started;

            return started.answer;
          }),
          stop,
        );
      } catch (error) {
        throw refusal(false, error);
      } finally {
        // The answer does not wait for it, the next browser does.
        void starting
          .then((started) => started.end())
          .catch(() => undefined)
          .finally(() => {
            slots.release();
            leave();
          });
      }
    },
    sweep: () => drawer.sweep(),
    async close() {
      closing.abort();
      await Promise.all(open);
    },
  };
}
