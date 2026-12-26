import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { findBrowser, usualBrowsers } from './browser/find';
import { reportOf } from './browser/page-scripts';
import type { BrowserPage, PictureFormat } from './browser/port';
import { createPagePictures } from './page-pictures';
import type { PageReport, PictureRequest } from './port';

const KIB = 1024;
const report = (height: number): PageReport => ({
  height,
  contentWidth: 1440,
  tooWide: [],
  scrolling: [],
  brokenImages: [],
  left: false,
});
/** A page of this height, whose pictures have the size that `bytes` gives them. */
function fakePage(
  height: number | (() => number),
  bytes: (format: PictureFormat, top: number) => number = () => 10 * KIB,
) {
  const strips: { top: number; height: number }[] = [];
  let window = 900;
  let scrolled = 0;
  const page = {
    load: vi.fn(() => Promise.resolve()),
    step: vi.fn<BrowserPage['step']>(() => Promise.resolve(undefined)),
    inspect: vi.fn(() => Promise.resolve(report(typeof height === 'number' ? height : height()))),
    resize: vi.fn((next: number) => {
      window = next;

      return Promise.resolve();
    }),
    scrollTo: vi.fn((top: number) => {
      scrolled = top;

      return Promise.resolve();
    }),
    picture: vi.fn<BrowserPage['picture']>((strip, format) => {
      if (format.type === 'png') {
        strips.push({ top: scrolled + strip.top, height: strip.height });
      }

      return Promise.resolve(Buffer.alloc(bytes(format, strip.top)));
    }),
    close: vi.fn(() => Promise.resolve()),
  } satisfies BrowserPage;

  return { page, strips, window: () => window };
}

const request = (changes: Partial<PictureRequest> = {}): PictureRequest => ({
  document: { body: '', headers: {} },
  width: 1440,
  theme: 'light',
  area: 'page',
  steps: [],
  part: 1,
  ...changes,
});
const service = (page: BrowserPage, limitMs?: number) =>
  createPagePictures({
    browser: { open: () => Promise.resolve(page), sweep: () => Promise.resolve() },
    ...(limitMs === undefined ? {} : { limitMs }),
  });
const running = new AbortController().signal;
const never = () => new Promise<never>(() => undefined);

describe('pictures of a page', () => {
  it('cuts a page into even parts, three in one answer', async () => {
    const { page, strips } = fakePage(7000);
    const first = await service(page).take(request(), running);
    expect(first.parts).toBe(5);
    expect(strips).toEqual([
      { top: 0, height: 1400 },
      { top: 1400, height: 1400 },
      { top: 2800, height: 1400 },
    ]);
    strips.length = 0;
    expect((await service(page).take(request({ part: 4 }), running)).pictures).toHaveLength(2);
    expect(strips.at(-1)).toEqual({ top: 5600, height: 1400 });
    await expect(service(page).take(request({ part: 6 }), running)).rejects.toThrow('only 5 parts');

    const short = fakePage(300);
    await service(short.page).take(request(), running);
    expect(short.strips).toEqual([{ top: 0, height: 300 }]);
    expect(short.page.resize).not.toHaveBeenCalled();
    const phone = fakePage(5000);
    await service(phone.page).take(request({ area: 'screen', width: 390 }), running);
    expect(phone.strips).toEqual([{ top: 0, height: 844 }]);
    await expect(service(fakePage(16_001).page).take(request(), running)).rejects.toThrow('16001');
  });

  it('scrolls a page that grows with its window, and not one with a margin over a whole screen', async () => {
    const hero = fakePage(() => hero.window() + 1500);
    const taken = await service(hero.page).take(request(), running);
    expect(taken).toMatchObject({ sizedByWindow: true, parts: 3, report: { height: 2400 } });
    expect(hero.strips.map(({ top }) => top)).toEqual([0, 900, 1800]);

    const margin = fakePage(() => margin.window() + 21);
    const whole = await service(margin.page).take(request(), running);
    expect(whole).toMatchObject({ sizedByWindow: false, parts: 1, report: { height: 921 } });
    expect(margin.strips).toEqual([{ top: 0, height: 921 }]);
  });

  it('returns the smaller format within the limits of one picture and of one answer', async () => {
    const take = async (bytes: Parameters<typeof fakePage>[1]) =>
      (await service(fakePage(4800, bytes).page).take(request(), running)).pictures.map(
        ({ data, mediaType }) => [mediaType, data.length / KIB],
      );
    const png = 'image/png';
    const jpeg = 'image/jpeg';
    expect(await take(({ type }) => (type === 'png' ? 20 : 30) * KIB)).toEqual(
      Array(3).fill([png, 20]),
    );
    // Three of 256 KiB would pass the limit of an answer.
    expect(await take(({ type }) => (type === 'png' ? 900 : 256) * KIB)).toEqual(
      Array(2).fill([jpeg, 256]),
    );
    const heavy = (format: PictureFormat) =>
      (format.type === 'png' ? 900 : format.quality * 5) * KIB;
    expect((await take(heavy))[0]).toEqual([jpeg, 200]);
    await expect(take(() => 257 * KIB)).rejects.toThrow('smaller width');
    // What does not fit begins the next answer.
    expect(await take((_format, top) => (top === 0 ? 10 : 257) * KIB)).toEqual([[png, 10]]);
  });

  it('stops at the first step that fails and still shows the page', async () => {
    const { page } = fakePage(500);
    page.step.mockResolvedValueOnce(undefined);
    page.step.mockResolvedValueOnce({ reason: 'Nothing says "Menu".', found: ['Book'] });
    const steps = [{ click: 'A' }, { click: 'Menu' }, { click: 'B' }];
    const taken = await service(page).take(request({ steps }), running);
    expect(taken.failedStep).toEqual({ step: 2, reason: 'Nothing says "Menu".', found: ['Book'] });
    expect(taken.pictures).toHaveLength(1);
    expect(page.step).toHaveBeenCalledTimes(2);
  });
});

describe('the browsers of a Runtime', () => {
  it('runs two at once and starts the next when one is closed', async () => {
    let open = 0;
    let most = 0;
    const closes: (() => void)[] = [];
    const pictures = createPagePictures({
      browser: {
        sweep: () => Promise.resolve(),
        open: () => {
          most = Math.max(most, ++open);

          return Promise.resolve({
            ...fakePage(100).page,
            close: () =>
              new Promise<void>((resolve) =>
                closes.push(() => {
                  open--;
                  resolve();
                }),
              ),
          });
        },
      },
    });
    const calls = [1, 2, 3].map(() => pictures.take(request(), running));
    const stopped = new AbortController();
    const waiting = pictures.take(request(), stopped.signal);
    await Promise.all(calls.slice(0, 2));
    // Both have their pictures, and neither browser is gone yet.
    expect(open).toBe(2);
    stopped.abort();
    await expect(waiting).rejects.toThrow('stopped');
    closes.shift()!();
    await calls[2];
    expect(most).toBe(2);
    const closed = pictures.close();
    closes.splice(0).forEach((close) => {
      close();
    });
    await closed;
    expect(open).toBe(0);
  });

  it.each([
    ['never loads', { load: never }],
    ['never answers', { inspect: never }],
  ])('ends a page that %s at the limit and closes its browser', async (_name, hang) => {
    const { page } = fakePage(100);
    const pictures = service({ ...page, ...hang }, 50);
    await expect(pictures.take(request(), running)).rejects.toThrow('may never end');
    await pictures.close();
    expect(page.close).toHaveBeenCalledOnce();
    await expect(pictures.take(request(), running)).rejects.toThrow('stopped');
  });

  it('says so when only the wait took too long, and when the browser crashed', async () => {
    const { page } = fakePage(100);
    const busy = service({ ...page, load: never }, 100);
    const calls = [1, 2].map(() => busy.take(request(), running).catch(() => undefined));
    page.close.mockImplementation(never);
    await expect(busy.take(request(), running)).rejects.toThrow('Other pictures');
    await Promise.all(calls);

    const crashed = service({ ...page, load: () => Promise.reject(new Error('Target crashed')) });
    await expect(crashed.take(request(), running)).rejects.toThrow('The browser stopped');
  });
});

describe('the browser of the workstation', () => {
  let directory = '';
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('is the named one or none, else the first that is installed', async () => {
    directory = await mkdtemp(join(tmpdir(), 'nevo-find-'));
    const installed = join(directory, 'browser.exe');
    const absent = join(directory, 'absent.exe');
    await writeFile(installed, '', { mode: 0o755 });
    expect(await findBrowser(undefined, [absent, installed])).toBe(installed);
    expect(await findBrowser(installed, [])).toBe(installed);
    await expect(findBrowser(absent, [installed])).rejects.toThrow('sessions.browser.executable');
    await expect(findBrowser(undefined, [absent])).rejects.toThrow('have not seen how it looks');

    const windows = usualBrowsers('win32', { ProgramFiles: String.raw`C:\Programs` });
    expect(windows).toContain(String.raw`C:\Programs\Google\Chrome\Application\chrome.exe`);
    expect(windows).toHaveLength(3);
  });

  it('takes no answer of the page that is not a measurement', () => {
    const measured = { height: 10, contentWidth: 20, tooWide: [], scrolling: [], brokenImages: [] };
    expect(reportOf(measured)).toEqual(measured);
    expect(
      reportOf({
        ...measured,
        tooWide: [{ name: 'a\nb', size: 1 }, null, { name: 'c', size: 'x' }],
        brokenImages: Array(50).fill('x'.repeat(500)),
      }),
    ).toMatchObject({ tooWide: [{ name: 'a b', size: 1 }], brokenImages: { length: 20 } });
    for (const changed of [
      undefined,
      'x',
      { ...measured, height: 'high' },
      { ...measured, height: 1e300 },
    ]) {
      expect(reportOf(changed)).toBeUndefined();
    }
  });
});
