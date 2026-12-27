import type { BrowserContext, Frame } from 'playwright-core';
import { describe, expect, it } from 'vitest';

import { contentOf } from './page';

/** A browser whose page has one frame, and the arrival of its next document. */
function fakeBrowser() {
  const main = { childFrames: () => [frame] };
  const frame = { parentFrame: () => main, waitForLoadState: () => Promise.resolve() };
  let arrive: (frame: unknown) => void = () => undefined;
  const page = {
    mainFrame: () => main,
    on: (_event: 'framenavigated', listener: typeof arrive) => {
      arrive = listener;
    },
  };

  return {
    content: contentOf({ pages: () => [page] } as unknown as BrowserContext),
    arrive: () => {
      arrive(frame);
    },
  };
}

const destroyed = () =>
  new Error('frame.evaluate: Execution context was destroyed, most likely because of a navigation');

describe('a look into a page that goes somewhere else', () => {
  it('waits for the next document, however often it looks before that is there', async () => {
    const { content, arrive } = fakeBrowser();
    let looks = 0;
    const look = (_frame: Frame) => {
      looks += 1;
      if (looks === 15) {
        arrive();
      }

      return looks > 15 ? Promise.resolve('drawn') : Promise.reject(destroyed());
    };

    expect(await content.look(look)).toBe('drawn');
  });

  it('refuses a page that goes on and on', async () => {
    const { content, arrive } = fakeBrowser();
    const look = () => {
      arrive();

      return Promise.reject(destroyed());
    };

    await expect(content.look(look)).rejects.toThrow('over and over');
  });
});
