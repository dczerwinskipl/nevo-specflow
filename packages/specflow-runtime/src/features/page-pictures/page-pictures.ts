import type { PageBrowser } from './browser/port';
import { drawPictures, windowHeight } from './drawing';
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

/** `work`, or the reason of `signal`: a page can hang so that `work` never settles. */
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
  readonly browser: PageBrowser;
  readonly limitMs?: number;
}): PagePictures {
  const { browser, limitMs = CALL_LIMIT_MS } = options;
  const slots = createSlots(BROWSERS);
  const closing = new AbortController();
  /** The browsers that are not closed yet, also of calls that already ended. */
  const open = new Set<Promise<void>>();

  return {
    async take(request, signal) {
      const limit = AbortSignal.timeout(limitMs);
      const stop = AbortSignal.any([signal, closing.signal, limit]);
      const refusal = (duringWait: boolean, error: unknown) => {
        if (error instanceof PictureRefusal) {
          return error;
        }

        if (signal.aborted || closing.signal.aborted) {
          return new PictureRefusal('The call was stopped before there was a picture.');
        }

        if (!limit.aborted) {
          return new PictureRefusal(
            'The browser stopped while it was drawing this page. Go on without a picture, and say in your answer that you have not seen how it looks.',
            { cause: error },
          );
        }

        const seconds = `${String(Math.round(limitMs / 1000))} s`;

        return new PictureRefusal(
          duringWait
            ? `Other pictures are being taken, and none of them ended within ${seconds}. Try again.`
            : `There was no picture within ${seconds}. A script of the page may never end, or the page may be too heavy to draw. Correct it, or look at a smaller part with area "screen".`,
        );
      };

      try {
        await slots.take(stop);
      } catch (error) {
        throw refusal(true, error);
      }

      const opening = browser.open({
        document: request.document,
        width: request.width,
        height: windowHeight(request.width),
        theme: request.theme,
      });
      try {
        return await unlessAborted(
          opening.then((page) => drawPictures(page, request)),
          stop,
        );
      } catch (error) {
        throw refusal(false, error);
      } finally {
        // The answer does not wait for it, the next browser does.
        const closed = opening
          .then((page) => page.close())
          .catch(() => undefined)
          .finally(() => {
            open.delete(closed);
            slots.release();
          });
        open.add(closed);
      }
    },
    sweep: () => browser.sweep(),
    async close() {
      closing.abort();
      await Promise.all(open);
    },
  };
}
