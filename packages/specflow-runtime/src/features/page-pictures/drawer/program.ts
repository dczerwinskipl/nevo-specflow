import { PictureRefusal } from '../port';
import { openPage } from '../browser/page';
import { oneLine } from '../browser/page-scripts';
import { drawPictures } from '../drawing';
import type { DrawerMessage, DrawerOrder } from './messages';

const MEMORY_CHECK_MS = 50;

const UNSEEN =
  'Go on without a picture, and say in your answer that you have not seen how it looks.';

const TOO_MUCH = `The page gives the browser far too much at once, such as an endless console.log or a text of many megabytes in one. Correct it. ${UNSEEN}`;

function refusalOf(error: unknown): string {
  if (error instanceof PictureRefusal) {
    return error.message;
  }

  if ((error as NodeJS.ErrnoException).code === 'ERR_STRING_TOO_LONG') {
    return TOO_MUCH;
  }

  const [reason] = (error instanceof Error ? error.message : String(error)).split('\n', 1);

  return /crashed|has been closed/iu.test(reason!)
    ? `The browser stopped while it was drawing this page. ${UNSEEN}`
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
    const { pictures, ...taken } = await drawPictures(page, order.request);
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
