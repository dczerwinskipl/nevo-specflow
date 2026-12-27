import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserContext, Frame } from 'playwright-core';

import {
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameName,
  parseArtifactFrameMessage,
  type ArtifactFrameTheme,
} from '@nevo/specflow-contracts/sessions';

import type { HtmlAnswer } from '../../agent-html';
import type { DrawerOrder } from '../drawer/messages';
import { PictureRefusal } from '../port';
import { launchBrowser } from './launch';
import {
  INSPECT,
  KEEP_MIN_HEIGHTS,
  LAYOUT,
  SETTLED,
  namesOf,
  reportOf,
  scrollScript,
} from './page-scripts';
import type { BrowserPage } from './port';
import { click, fill } from './steps';

const HOST = 'https://view.invalid/';
const CONTENT = `${HOST}content`;

/** The place of the frame in the application, with nothing around it. */
function hostPage(theme: ArtifactFrameTheme): string {
  const name = artifactFrameName({ view: 'window', theme }).replaceAll('"', '&quot;');

  return `<!doctype html><meta charset="utf-8"><style>:root{color-scheme:${theme}}html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%;color-scheme:${theme}}</style><script>const failures=[];addEventListener('message',(event)=>{if(event.source===frames[0]&&event.data?.type==='error'&&failures.length<1)failures.push(event.data)})</script><iframe title="content" sandbox="${ARTIFACT_FRAME_SANDBOX}" allow="" referrerpolicy="no-referrer" name="${name}" src="${CONTENT}"></iframe>`;
}

/** Answers the two documents of a picture; anything else has no answer, whatever asks for it. */
async function answerOnly(
  context: BrowserContext,
  document: HtmlAnswer,
  theme: ArtifactFrameTheme,
): Promise<void> {
  await context.route('**', async (route) => {
    const url = route.request().url();
    if (url === HOST) {
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: hostPage(theme) });
    } else if (url === CONTENT) {
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        headers: { ...document.headers },
        body: document.body,
      });
    } else {
      await route.abort('blockedbyclient');
    }
  });
}

/** How often a page may go somewhere else during one look into it. */
const MOST_NAVIGATIONS = 10;
/** Before the next look, when what the page went to is not there yet. */
const ARRIVAL_CHECK_MS = 20;

/** The frame with the content, and looks into it that a navigation of the page does not end. */
export interface Content {
  frame(): Frame;
  /**
   * A script can send the page somewhere else at any moment, which ends what runs in it. What is there
   * then is what there is to see, so `look` begins again; a page that never stays is refused.
   */
  look<T>(look: (frame: Frame) => Promise<T>): Promise<T>;
}

/** What `playwright-core` says when a navigation ended what ran. An error of the page has its own words. */
const NAVIGATED =
  /execution context was destroyed|cannot find context|frame (?:was|has been) detached|interrupted by another navigation|navigated or closed/iu;

export function contentOf(context: BrowserContext): Content {
  let arrived = 0;
  const [host] = context.pages();
  host?.on('framenavigated', (frame) => {
    if (frame.parentFrame() === host.mainFrame()) {
      arrived += 1;
    }
  });
  const frame = () => {
    const [page] = context.pages();
    if (!page) {
      throw new Error('The browser has been closed.');
    }

    const [content] = page.mainFrame().childFrames();
    if (!content) {
      throw new PictureRefusal('The page removed itself, so there is nothing to see.');
    }

    return content;
  };

  return {
    frame,
    async look(look) {
      let navigations = 0;
      let seen = arrived;
      while (navigations < MOST_NAVIGATIONS) {
        try {
          await frame().waitForLoadState();

          return await look(frame());
        } catch (error) {
          if (!NAVIGATED.test((error as Error).message)) {
            throw error;
          }
        }

        // Between two documents every look fails at once, however long a slow browser takes there, so
        // only a document that arrived counts.
        if (arrived === seen) {
          await delay(ARRIVAL_CHECK_MS);
        } else {
          seen = arrived;
          navigations += 1;
        }
      }

      throw new PictureRefusal(
        'The page goes to another address, or loads itself again, over and over, so there is nothing that stays to be drawn. Remove that navigation.',
      );
    },
  };
}

function browserPage(context: BrowserContext): BrowserPage {
  const page = context.pages()[0]!;
  // The Runtime has the one limit, for everything together.
  context.setDefaultTimeout(0);
  const content = contentOf(context);
  const settled = () => content.look((frame) => frame.evaluate(SETTLED));

  return {
    async load() {
      await page.goto(HOST, { waitUntil: 'commit' });
      await page.locator('iframe').waitFor({ state: 'attached' });
      await settled();
    },
    async step(step) {
      const outcome = 'click' in step ? await click(content, step) : await fill(content, step);
      await settled();

      return outcome;
    },
    async inspect() {
      const measured = reportOf(await content.look((frame) => frame.evaluate(INSPECT)));
      if (!measured) {
        throw new PictureRefusal('The page changed the browser functions that measure it.');
      }

      const report = { ...measured, left: content.frame().url().split('#')[0] !== CONTENT };

      const failure = parseArtifactFrameMessage(await page.evaluate('failures[0]'));
      if (failure?.type !== 'error') {
        return report;
      }

      const [detail = ''] = namesOf([failure.detail]);

      return {
        ...report,
        scriptError:
          failure.reason === 'blocked'
            ? `a script was refused, because it comes by address: ${detail}`
            : detail,
      };
    },
    async resize(height) {
      await page.setViewportSize({ width: page.viewportSize()!.width, height });
      await settled();
    },
    async enlarge(height) {
      const layout = () => content.look((frame) => frame.evaluate(LAYOUT));
      await content.look((frame) => frame.evaluate(KEEP_MIN_HEIGHTS));
      const before = await layout();
      await this.resize(height);

      return (await layout()) === before;
    },
    async scrollTo(top) {
      await content.look((frame) => frame.evaluate(scrollScript(top)));
      await settled();
    },
    picture: ({ top, height }, format) =>
      page.screenshot({
        ...format,
        clip: { x: 0, y: top, width: page.viewportSize()!.width, height },
        animations: 'disabled',
      }),
  };
}

/** The process of the browser: the Runtime ends it when this program no longer can. */
async function processOf(context: BrowserContext): Promise<number> {
  const session = await context.browser()!.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');

  return processInfo.find(({ type }) => type === 'browser')!.id;
}

/** The document of the order, in a browser that only this program uses. */
export async function openPage(
  order: DrawerOrder,
): Promise<{ readonly page: BrowserPage; readonly browser: number }> {
  const { document, width, height, theme } = order.request;
  const context = await launchBrowser({ ...order, width, height, theme });
  const browser = await processOf(context);
  await answerOnly(context, document, theme);

  return { page: browserPage(context), browser };
}
