import type { BrowserContext, Frame, Locator } from 'playwright-core';

import {
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameName,
  parseArtifactFrameMessage,
  type ArtifactFrameTheme,
} from '@nevo/specflow-contracts/sessions';

import type { HtmlAnswer } from '../../agent-html';
import type { DrawerOrder } from '../drawer/messages';
import { windowHeight } from '../drawing';
import { PictureRefusal } from '../port';
import { launchBrowser } from './launch';
import { CLICKABLE, FIELDS, INSPECT, SETTLED, namesOf, reportOf } from './page-scripts';
import type { BrowserPage } from './port';

const HOST = 'https://view.invalid/';
const CONTENT = `${HOST}content`;
const STEP_LIMIT_MS = 2_000;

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

/** The frame with the content, and looks into it that a navigation of the page does not end. */
interface Content {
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

function contentOf(context: BrowserContext): Content {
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
      for (let navigations = 0; navigations < MOST_NAVIGATIONS; navigations += 1) {
        try {
          await frame().waitForLoadState();

          return await look(frame());
        } catch (error) {
          if (!NAVIGATED.test((error as Error).message)) {
            throw error;
          }
        }
      }

      throw new PictureRefusal(
        'The page goes to another address, or loads itself again, over and over, so there is nothing that stays to be drawn. Remove that navigation.',
      );
    },
  };
}

/** The first of `places` that shows something, waiting a little for what an earlier step opens. */
async function visible(
  content: Content,
  placesIn: (frame: Frame) => readonly Locator[],
): Promise<Locator | undefined> {
  const until = performance.now() + STEP_LIMIT_MS;
  do {
    const found = await content.look(async (frame) => {
      for (const place of placesIn(frame)) {
        const shown = place.filter({ visible: true });
        if ((await shown.count()) > 0) {
          return shown.first();
        }
      }

      return undefined;
    });
    if (found) {
      return found;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (performance.now() < until);

  return undefined;
}

const limit = { timeout: STEP_LIMIT_MS };
const offered = (content: Content, script: string) =>
  content.look(async (frame) => namesOf(await frame.evaluate(script)));

async function click(content: Content, text: string) {
  const target = await visible(content, (frame) => [
    frame.getByText(text, { exact: true }),
    frame.getByLabel(text, { exact: true }),
    // As the picture shows it, for example in capitals of the style.
    frame.getByText(text),
    frame.getByLabel(text),
  ]);
  if (!target) {
    return { reason: `Nothing visible says "${text}".`, found: await offered(content, CLICKABLE) };
  }

  try {
    await target.click(limit);
  } catch {
    return {
      reason: `"${text}" is there, but it cannot be clicked: it is disabled, moves, or something covers it.`,
      found: await offered(content, CLICKABLE),
    };
  }

  return undefined;
}

async function fill(content: Content, label: string, value: string) {
  const target = await visible(content, (frame) => [
    frame.getByLabel(label, { exact: true }),
    frame.getByPlaceholder(label, { exact: true }),
    frame.getByLabel(label),
    frame.getByPlaceholder(label),
  ]);
  if (!target) {
    return {
      reason: `No visible field has the label "${label}".`,
      found: await offered(content, FIELDS),
    };
  }

  try {
    if ((await target.evaluate(({ localName }: { localName: string }) => localName)) === 'select') {
      await target.selectOption(value, limit);
    } else {
      await target.fill(value, limit);
    }
  } catch {
    return {
      reason: `The field "${label}" is there, but it does not take "${value.slice(0, 60)}".`,
      found: await offered(content, FIELDS),
    };
  }

  return undefined;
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
      const failed =
        'click' in step
          ? await click(content, step.click)
          : await fill(content, step.fill, step.value);
      await settled();

      return failed;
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
    async scrollTo(top) {
      await content.look((frame) =>
        frame.evaluate(`scrollTo({ top: ${String(top)}, behavior: 'instant' })`),
      );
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
  const { document, width, theme } = order.request;
  const context = await launchBrowser({ ...order, width, height: windowHeight(width), theme });
  const browser = await processOf(context);
  await answerOnly(context, document, theme);

  return { page: browserPage(context), browser };
}
