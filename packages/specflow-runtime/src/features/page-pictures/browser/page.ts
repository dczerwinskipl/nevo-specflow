import type { BrowserContext, Frame, Locator, Page } from 'playwright-core';

import {
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameName,
  parseArtifactFrameMessage,
  type ArtifactFrameTheme,
} from '@nevo/specflow-contracts/sessions';

import type { HtmlAnswer } from '../../agent-html';
import { PictureRefusal, type PageStep } from '../port';
import { findBrowser } from './find';
import { launchBrowser } from './launch';
import { CLICKABLE, FIELDS, INSPECT, SETTLED, namesOf, reportOf } from './page-scripts';
import type { BrowserPage, PageBrowser } from './port';
import { createBrowserProfiles } from './profiles';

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

/** The first of `places` that shows something, waiting a little for what an earlier step opens. */
async function visible(places: readonly Locator[]): Promise<Locator | undefined> {
  const until = performance.now() + STEP_LIMIT_MS;
  do {
    for (const place of places) {
      const shown = place.filter({ visible: true });
      if ((await shown.count()) > 0) {
        return shown.first();
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (performance.now() < until);

  return undefined;
}

const limit = { timeout: STEP_LIMIT_MS };

async function click(frame: Frame, text: string) {
  const target = await visible([
    frame.getByText(text, { exact: true }),
    frame.getByLabel(text, { exact: true }),
    // As the picture shows it, for example in capitals of the style.
    frame.getByText(text),
    frame.getByLabel(text),
  ]);
  if (!target) {
    return { reason: `Nothing visible says "${text}".`, found: await offered(frame, CLICKABLE) };
  }

  try {
    await target.click(limit);
  } catch {
    return {
      reason: `"${text}" is there, but it cannot be clicked: it is disabled, moves, or something covers it.`,
      found: await offered(frame, CLICKABLE),
    };
  }

  return undefined;
}

async function fill(frame: Frame, label: string, value: string) {
  const target = await visible([
    frame.getByLabel(label, { exact: true }),
    frame.getByPlaceholder(label, { exact: true }),
    frame.getByLabel(label),
    frame.getByPlaceholder(label),
  ]);
  if (!target) {
    return {
      reason: `No visible field has the label "${label}".`,
      found: await offered(frame, FIELDS),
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
      found: await offered(frame, FIELDS),
    };
  }

  return undefined;
}

const offered = async (frame: Frame, script: string) => namesOf(await frame.evaluate(script));

function browserPage(context: BrowserContext, removeProfile: () => Promise<void>): BrowserPage {
  const page: Page = context.pages()[0]!;
  // The caller has the one limit, for everything together.
  context.setDefaultTimeout(0);
  const content = (): Frame => {
    const frame = page.mainFrame().childFrames()[0];
    if (!frame) {
      throw new PictureRefusal('The page removed itself, so there is nothing to see.');
    }

    return frame;
  };

  const settled = async () => {
    try {
      await content().evaluate(SETTLED);
    } catch {
      // A script sent the page somewhere else meanwhile; what is there now is what there is to see.
      await content().waitForLoadState();
      await content().evaluate(SETTLED);
    }
  };

  return {
    async load() {
      await page.goto(HOST, { waitUntil: 'load' });
      await settled();
    },
    async step(step: PageStep) {
      const failed =
        'click' in step
          ? await click(content(), step.click)
          : await fill(content(), step.fill, step.value);
      await settled();

      return failed;
    },
    async inspect() {
      const measured = reportOf(await content().evaluate(INSPECT));
      if (!measured) {
        throw new PictureRefusal('The page changed the browser functions that measure it.');
      }

      const report = { ...measured, left: content().url().split('#')[0] !== CONTENT };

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
      await content().evaluate(`scrollTo({ top: ${String(top)}, behavior: 'instant' })`);
      await settled();
    },
    picture: ({ top, height }, format) =>
      page.screenshot({
        ...format,
        clip: { x: 0, y: top, width: page.viewportSize()!.width, height },
        animations: 'disabled',
      }),
    async close() {
      await context.close().catch(() => undefined);
      await removeProfile();
    },
  };
}

/** Chrome, Edge or Chromium of this workstation, driven by `playwright-core`. */
export function createInstalledBrowser(options: {
  /** `sessions.browser.executable`; an installed browser without it. */
  readonly executable?: string;
  /** Tells the files of this Runtime from those of another one. */
  readonly owner: string;
  /** Only for a test that switches off a protection of the browser itself, to see those of SpecFlow. */
  readonly extraArguments?: readonly string[];
}): PageBrowser {
  const profiles = createBrowserProfiles(options.owner);

  return {
    sweep: () => profiles.sweep(),
    async open({ document, width, height, theme }) {
      const executable = await findBrowser(options.executable);
      const profile = await profiles.create();
      let context: BrowserContext | undefined;
      try {
        context = await launchBrowser({
          executable,
          profile,
          width,
          height,
          theme,
          ...(options.extraArguments ? { extraArguments: options.extraArguments } : {}),
        });
        await answerOnly(context, document, theme);

        return browserPage(context, () => profiles.remove(profile));
      } catch (error) {
        await context?.close().catch(() => undefined);
        await profiles.remove(profile);

        throw error;
      }
    },
  };
}
