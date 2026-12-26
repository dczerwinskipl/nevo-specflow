import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { PictureRefusal } from '../port';
import { openPage } from '../browser/page';
import { oneLine } from '../browser/page-scripts';
import { drawPictures } from '../drawing';
import type { DrawerMessage, DrawerOrder } from './messages';

const MEMORY_CHECK_MS = 50;
/** Each check starts a program. */
const BROWSER_MEMORY_CHECK_MS = 250;

const UNSEEN =
  'Go on without a picture, and say in your answer that you have not seen how it looks.';

const TOO_MUCH = `The page gives the browser far too much at once, such as an endless console.log or a text of many megabytes in one. Correct it. ${UNSEEN}`;

const TOO_HEAVY = `The page takes far too much memory. Make it lighter. ${UNSEEN}`;

function refusalOf(error: unknown): string {
  if (error instanceof PictureRefusal) {
    return error.message;
  }

  if ((error as NodeJS.ErrnoException).code === 'ERR_STRING_TOO_LONG') {
    return TOO_MUCH;
  }

  const [reason] = (error instanceof Error ? error.message : String(error)).split('\n', 1);

  return /crashed|has been closed/iu.test(reason!)
    ? `The browser stopped while it was drawing this page, which may take too much memory. ${UNSEEN}`
    : `The page could not be drawn: ${oneLine(reason)}. ${UNSEEN}`;
}

const send = (message: DrawerMessage) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

/** The order is one line. After it the Runtime writes nothing, and an end means that it is gone. */
function readOrder(): Promise<DrawerOrder> {
  const chunks: Buffer[] = [];

  return new Promise((resolve) => {
    process.stdin.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      if (chunk.at(-1) === 0x0a) {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as DrawerOrder);
      }
    });
  });
}

/**
 * Ends the look when the browser takes too much. On Windows the job object of the program refuses the
 * memory itself. Elsewhere the browser leads a process group, whose resident memory is added up.
 */
async function watchBrowser(group: number, most: number): Promise<never> {
  for (;;) {
    const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'pgid=,rss='], {
      maxBuffer: 16 * 1024 * 1024,
    });
    const kib = stdout.split('\n').reduce((sum, line) => {
      const [owner, size] = line.trim().split(/\s+/u);

      return Number(owner) === group ? sum + Number(size) : sum;
    }, 0);
    if (kib > most * 1024) {
      throw new PictureRefusal(TOO_HEAVY);
    }

    await delay(BROWSER_MEMORY_CHECK_MS);
  }
}

/**
 * Draws one page and waits to be ended. Every exit takes the browser along, which `playwright-core`
 * kills then: a page can keep it busy so that it does not close when it is asked to.
 */
export async function runPageDrawer(): Promise<void> {
  const exit = () => process.exit();
  process.stdin.once('close', exit);
  process.once('SIGINT', exit);
  process.once('SIGTERM', exit);
  // `playwright-core` reads a message of any length in a handler of its own, where nothing catches it.
  process.on('uncaughtException', (error) => {
    send({ refusal: refusalOf(error) });
  });

  const order = await readOrder();
  const memory = setInterval(() => {
    if (process.memoryUsage.rss() > order.memory * 1024 * 1024) {
      clearInterval(memory);
      send({ refusal: TOO_MUCH });
    }
  }, MEMORY_CHECK_MS);

  try {
    const { page, browser } = await openPage(order);
    send({ browser });
    const { pictures, ...taken } = await Promise.race([
      drawPictures(page, order.request),
      ...(process.platform === 'win32' ? [] : [watchBrowser(browser, order.browserMemory)]),
    ]);
    send({
      taken: {
        ...taken,
        pictures: pictures.map(({ data, mediaType }) => ({
          data: data.toString('base64'),
          mediaType,
        })),
      },
    });
  } catch (error) {
    send({ refusal: refusalOf(error) });
  }
}
