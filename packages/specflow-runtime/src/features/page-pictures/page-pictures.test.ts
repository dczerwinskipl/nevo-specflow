import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { findBrowser, usualBrowsers } from './browser/find';
import { reportOf } from './browser/page-scripts';
import type { BrowserPage, PictureFormat } from './browser/port';
import type { Drawing } from './drawer/port';
import { drawPictures } from './drawing';
import { createPagePictures } from './page-pictures';
import type { PagePicturesTaken, PageReport, PictureRequest } from './port';

const KIB = 1024;
const report = (height: number): PageReport => ({
  height,
  contentWidth: 1440,
  tooWide: [],
  scrolling: [],
  brokenImages: [],
  left: false,
});
/** A page of this height, whose pictures have the size that `bytes` gives them. One that is a function moves with its window. */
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
    enlarge: vi.fn((next: number) => {
      window = next;

      return Promise.resolve(typeof height === 'number');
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
  } satisfies BrowserPage;

  return { page, strips, window: () => window };
}

const request = (changes: Partial<PictureRequest> = {}): PictureRequest => ({
  document: { body: '', headers: {} },
  width: 1440,
  height: 900,
  theme: 'light',
  area: 'page',
  steps: [],
  part: 1,
  ...changes,
});
describe('pictures of a page', () => {
  it('cuts a page into even parts, three in one answer', async () => {
    const { page, strips } = fakePage(7000);
    const first = await drawPictures(page, request());
    expect(first.parts).toBe(5);
    expect(strips).toEqual([
      { top: 0, height: 1400 },
      { top: 1400, height: 1400 },
      { top: 2800, height: 1400 },
    ]);
    strips.length = 0;
    expect((await drawPictures(page, request({ part: 4 }))).pictures).toHaveLength(2);
    expect(strips.at(-1)).toEqual({ top: 5600, height: 1400 });
    await expect(drawPictures(page, request({ part: 6 }))).rejects.toThrow('only 5 parts');

    const short = fakePage(300);
    await drawPictures(short.page, request());
    expect(short.strips).toEqual([{ top: 0, height: 300 }]);
    expect(short.page.enlarge).not.toHaveBeenCalled();
    const phone = fakePage(5000);
    await drawPictures(phone.page, request({ area: 'screen', width: 390, height: 844 }));
    expect(phone.strips).toEqual([{ top: 0, height: 844 }]);
    await expect(drawPictures(fakePage(16_001).page, request())).rejects.toThrow('16001');
  });

  it('scrolls a page whose layout follows its window, and leaves nothing out', async () => {
    const hero = fakePage(() => hero.window() + 1500);
    const taken = await drawPictures(hero.page, request());
    expect(taken).toMatchObject({ sizedByWindow: true, parts: 3, report: { height: 2400 } });
    expect(hero.strips).toEqual([
      { top: 0, height: 900 },
      { top: 750, height: 900 },
      { top: 1500, height: 900 },
    ]);
    expect(hero.window()).toBe(900);

    // A footer under a whole screen: only what the first picture did not show, with some of it again.
    const footer = fakePage(() => footer.window() + 60);
    expect(await drawPictures(footer.page, request())).toMatchObject({ parts: 2 });
    expect(footer.strips).toEqual([
      { top: 0, height: 900 },
      { top: 750, height: 210 },
    ]);

    const low = fakePage(() => low.window() + 400);
    await drawPictures(low.page, request({ height: 400, part: 3 }));
    expect(low.strips).toEqual([{ top: 500, height: 300 }]);
  });

  it('returns the smaller format within the limits of one picture and of one answer', async () => {
    const take = async (bytes: Parameters<typeof fakePage>[1]) =>
      (await drawPictures(fakePage(4800, bytes).page, request())).pictures.map(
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
    page.step.mockResolvedValueOnce({ note: 'clicked "A b"' });
    page.step.mockResolvedValueOnce({ reason: 'Nothing says "Menu".', found: ['Book'] });
    const steps = [{ click: 'A' }, { click: 'Menu' }, { click: 'B' }];
    const taken = await drawPictures(page, request({ steps }));
    expect(taken.failedStep).toEqual({ step: 2, reason: 'Nothing says "Menu".', found: ['Book'] });
    expect(taken.notes).toEqual(['Step 1 clicked "A b"']);
    expect(taken.pictures).toHaveLength(1);
    expect(page.step).toHaveBeenCalledTimes(2);
  });
});

describe('the browsers of a Runtime', () => {
  const running = new AbortController().signal;
  const never = () => new Promise<never>(() => undefined);
  const taken: PagePicturesTaken = {
    report: report(100),
    notes: [],
    sizedByWindow: false,
    parts: 1,
    pictures: [],
  };
  const service = (start: () => Promise<Drawing>, limitMs?: number) =>
    createPagePictures({
      drawer: { start, sweep: () => Promise.resolve() },
      ...(limitMs === undefined ? {} : { limitMs }),
    });

  it('runs two at once and starts the next when one is gone', async () => {
    let open = 0;
    let most = 0;
    const ends: (() => void)[] = [];
    const pictures = service(() => {
      most = Math.max(most, ++open);

      return Promise.resolve({
        answer: Promise.resolve(taken),
        browserSince: () => 0,
        end: () =>
          new Promise<void>((resolve) =>
            ends.push(() => {
              open--;
              resolve();
            }),
          ),
      });
    });
    const calls = [1, 2, 3].map(() => pictures.take(request(), running));
    const stopped = new AbortController();
    const waiting = pictures.take(request(), stopped.signal);
    await Promise.all(calls.slice(0, 2));
    // Both have their pictures, and neither browser is gone yet.
    expect(open).toBe(2);
    stopped.abort();
    await expect(waiting).rejects.toThrow('stopped');
    ends.shift()!();
    await calls[2];
    expect(most).toBe(2);
    const closed = pictures.close();
    ends.splice(0).forEach((end) => {
      end();
    });
    await closed;
    expect(open).toBe(0);
  });

  it('ends at the limit, and says so when only the wait or the browser took too long', async () => {
    const end = vi.fn(never);
    const busy = service(
      () => Promise.resolve({ answer: never(), browserSince: () => 0, end }),
      100,
    );
    const calls = [1, 2].map(() => busy.take(request(), running));
    const waiting = busy.take(request(), running);
    await Promise.all([
      ...calls.map((call) => expect(call).rejects.toThrow('may never end')),
      expect(waiting).rejects.toThrow('Other pictures'),
    ]);
    expect(end).toHaveBeenCalledTimes(2);

    const withBrowser = (browserSince: Drawing['browserSince']) =>
      service(() => Promise.resolve({ answer: never(), browserSince, end }), 100).take(
        request(),
        running,
      );
    await expect(withBrowser(() => undefined)).rejects.toThrow('did not start in time');
    // It came just before the limit, so the page is not to blame.
    await expect(withBrowser(() => performance.now())).rejects.toThrow('started late');
  });

  it('waits at its end for a call that still runs, and takes no more', async () => {
    const starting = Promise.withResolvers<Drawing>();
    const pictures = service(() => starting.promise);
    const call = pictures.take(request(), running).catch((error: Error) => error.message);
    await Promise.resolve();
    let closed = false;
    const closing = pictures.close().then(() => {
      closed = true;
    });
    expect(await call).toContain('stopped');
    expect(closed).toBe(false);
    starting.resolve({
      answer: never(),
      browserSince: () => undefined,
      end: () => Promise.resolve(),
    });
    await closing;
    await expect(pictures.take(request(), running)).rejects.toThrow('stopped');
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
