import { execFileSync, spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { framedHtml, type HtmlAnswer } from '../../agent-html';
import { findBrowser, usualBrowsers } from '../browser/find';
import { launchBrowser } from '../browser/launch';
import { contentOf } from '../browser/page';
import { click, fill } from '../browser/steps';
import { createPagePictures } from '../page-pictures';
import type { PictureRequest } from '../port';
import type { Drawing } from './port';
import { createDrawerProcess } from './process';
import { createBrowserProfiles } from './profiles';

const installed = usualBrowsers().some((path) => existsSync(path));
const program = process.env.NEVO_TEST_PAGE_DRAWER!;

const owner = `test-${String(process.pid)}-${String(Date.now())}`;
const profiles = createBrowserProfiles(owner);
const example = await profiles.create();
await profiles.remove(example);
const prefix = basename(example).slice(0, -6);
const leftProfiles = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith(prefix));

const html = (content: string): HtmlAnswer =>
  framedHtml({ content: Buffer.from(content), styles: undefined });
const running = new AbortController().signal;
const request = (document: HtmlAnswer, changes: Partial<PictureRequest> = {}): PictureRequest => ({
  document,
  width: 1440,
  height: 900,
  theme: 'light',
  area: 'page',
  steps: [],
  part: 1,
  ...changes,
});
const service = (
  options: Partial<Parameters<typeof createDrawerProcess>[0]> = {},
  limitMs?: number,
) =>
  createPagePictures({
    drawer: createDrawerProcess({ owner, program, ...options }),
    ...(limitMs === undefined ? {} : { limitMs }),
  });

/** The size of a picture, from the header of PNG or the frame of JPEG. */
function sizeOf(data: Buffer): { width: number; height: number } {
  if (data.readUInt32BE(0) === 0x89504e47) {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }

  let at = 2;
  while (![0xc0, 0xc1, 0xc2].includes(data[at + 1]!)) {
    at += 2 + data.readUInt16BE(at + 2);
  }

  return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
}

// A machine of CI has a browser: without one these tests fail there instead of saying nothing.
describe.skipIf(!installed && !process.env.CI)(
  'a page in an installed browser (skipped without Chrome, Edge or Chromium)',
  { timeout: 60_000 },
  () => {
    const pictures = service();

    // The first start on a machine reads the whole browser from the disk, which took CI past the
    // limit of a call when two browsers did it at once. It is no part of what is tested here.
    beforeAll(async () => {
      const first = service({}, 100_000);
      await first.take(request(html('<h1>Rooms</h1>')), running);
      await first.close();
    }, 120_000);

    afterAll(async () => {
      await pictures.close();
      expect(await leftProfiles()).toEqual([]);
    });

    it('draws a long page in parts, and one that sizes itself by the window as it scrolls', async () => {
      const long = html(
        '<main data-page><h1>Rooms</h1><div style="height:2000px;background:linear-gradient(red,blue)"></div></main>',
      );
      const hero = html(
        '<main data-page><div style="height:100vh;background:teal"></div><div style="height:1000px"></div></main>',
      );
      const [wide, phone, scrolled] = await Promise.all([
        pictures.take(request(long), running),
        pictures.take(request(long, { width: 390, height: 844, area: 'screen' }), running),
        pictures.take(request(hero, { part: 2 }), running),
      ]);
      expect(wide).toMatchObject({ parts: 2, sizedByWindow: false });
      expect(wide.report).toMatchObject({ contentWidth: 1440, tooWide: [], left: false });
      expect(wide.pictures.map(({ data }) => sizeOf(data).width)).toEqual([1440, 1440]);
      const drawn = wide.pictures.reduce((sum, { data }) => sum + sizeOf(data).height, 0);
      expect(drawn).toBe(wide.report.height);
      expect(drawn).toBeGreaterThan(2000);
      expect(sizeOf(phone.pictures[0]!.data)).toEqual({ width: 390, height: 844 });
      expect(scrolled).toMatchObject({ sizedByWindow: true, parts: 3 });
      expect(scrolled.pictures.map(({ data }) => sizeOf(data).height)).toEqual([
        900,
        scrolled.report.height - 1500,
      ]);
    });

    it('shows a page whole that a higher window would change', async () => {
      const heightsOf = async (content: string, changes: Partial<PictureRequest> = {}) => {
        const taken = await pictures.take(request(html(content), changes), running);

        return { ...taken, heights: taken.pictures.map(({ data }) => sizeOf(data).height) };
      };

      const [footer, grown, side, snapping, still, low] = await Promise.all([
        // The footer was once cut off: the page grew again with the window that was as high as it.
        heightsOf(
          '<main data-page>Rooms</main><footer style="position:absolute;height:60px">End</footer>',
        ),
        heightsOf('<main style="height:100vh"></main><footer style="height:60px">End</footer>'),
        // As high as before in any window, yet the menu is not.
        heightsOf(
          '<div style="display:flex"><nav style="position:sticky;top:0;height:100vh">Menu</nav><div style="height:2000px">Rows</div></div>',
        ),
        heightsOf(
          '<style>html{scroll-snap-type:y mandatory}section{height:100vh;scroll-snap-align:start}</style><section>1</section><section>2</section>',
        ),
        heightsOf(
          '<header style="position:sticky;top:0">Top</header><div style="height:2000px">Rows</div><style>@keyframes turn{to{transform:rotate(1turn)}}</style><b style="display:block;width:20px;animation:turn 1s infinite">o</b>',
        ),
        heightsOf('<main data-page>Dialog</main>', { height: 400 }),
      ]);
      expect(footer).toMatchObject({ sizedByWindow: false, heights: [960] });
      expect(grown.sizedByWindow).toBe(true);
      expect(grown.heights).toEqual([900, grown.report.height - 750]);
      expect(side).toMatchObject({ sizedByWindow: true, parts: 3 });
      expect(snapping.heights).toEqual([900, 900, snapping.report.height - 1500]);
      expect(still).toMatchObject({ sizedByWindow: false, parts: 2 });
      expect(low).toMatchObject({ sizedByWindow: false, heights: [400] });
    });

    it('acts in the page as a person in its theme, and says what is there instead', async () => {
      const form = html(
        `<label>Guests <input id="n"></label><label>Room <select id="r"><option>One</option><option>Two</option></select></label>
         <button aria-label="Close menu">x</button><button style="text-transform:uppercase" onclick="this.after(n.value + ' in ' + r.value)">Book</button><a href="#t">4 in Two, seen</a>
         <button id="t"></button><script>t.append('Theme ', document.documentElement.dataset.theme, ' ', matchMedia('(prefers-color-scheme: dark)').matches)</script>`,
      );
      const steps = [
        { fill: 'Guests', value: '4' },
        { fill: 'Room', value: 'Two' },
        { click: 'Close menu' },
        { click: 'BOOK' },
        { click: '4 in Two' },
        { click: 'Theme dark true' },
      ];
      const [done, failed] = await Promise.all([
        pictures.take(request(form, { steps, theme: 'dark' }), running),
        pictures.take(request(form, { steps: [{ fill: 'Name', value: 'x' }] }), running),
      ]);
      expect(done.failedStep).toBeUndefined();
      // Nothing of the window that the content does not use.
      expect(sizeOf(done.pictures[0]!.data).height).toBeLessThan(200);
      expect(failed.failedStep).toEqual({
        step: 1,
        reason: 'No visible field has the label "Name".',
        found: [expect.stringContaining('Guests'), expect.stringContaining('Room')],
      });
    });

    it('shows the end of a page that grows when it is seen, in the layout of its window', async () => {
      const bar = '<div style="position:fixed;bottom:0;height:20px">Bar</div>';
      const [opens, hero, own] = await Promise.all(
        [
          // 500 px open when the lower part comes into view.
          `<div style="height:1500px">Rows</div><section id="late" style="height:1px"></section><script>new IntersectionObserver(([entry]) => { if (entry.isIntersecting) late.style.height = '500px'; }).observe(late)</script>`,
          `<main style="min-height:calc(100vh - 900px)">Hero</main><div style="height:1500px">Rows</div>${bar}`,
          `<div style="height:2000px">Rows</div>${bar}<script>function scrollTo(id) { document.getElementById(id).scrollIntoView(); }</script>`,
        ].map((content) => pictures.take(request(html(content)), running)),
      );
      expect(opens!.report.height).toBeGreaterThan(1999);
      expect(hero!.report.height).toBeLessThan(1650);
      expect(own).toMatchObject({ sizedByWindow: true, parts: 3 });
      expect(own!.pictures[0]!.data).not.toEqual(own!.pictures[1]!.data);
    });

    it('clicks a control and never only a text, and asks which one of several is meant', async () => {
      const rows = html(
        `<h1>Reserve</h1><button onclick="log('button')">Reserve</button>
         <ul><li>Room 101 <button onclick="log('101')">Edit</button></li><li>Room 102 <button onclick="log('102')">Edit</button></li></ul>
         <p>Only words</p><h2>Open</h2><div id="card" style="cursor:pointer"><span>Open</span></div>
         <label style="position:relative"><input type="radio" onchange="log('radio')" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)"><div>Deluxe</div></label>
         <label><input type="checkbox" onchange="log('terms')" style="opacity:0;position:absolute;width:0;height:0">I accept the <a href="#t" onclick="log('link')">terms of service and the privacy policy</a></label>
         <div onclick="log('menu')" aria-label="Menu" style="width:20px;height:20px"></div><button onclick="log('pay')">Pay in 4:12</button>
         <label>Guests <input oninput="log(value)"></label><label>Guests <input oninput="log('second ' + value)"></label>
         <script>const log = (text) => document.body.insertAdjacentHTML('beforeend', '<button>did ' + text + '</button>');card.addEventListener('click', () => log('card'))</script>`,
      );
      const after = (...steps: PictureRequest['steps']) =>
        pictures.take(request(rows, { steps, area: 'screen' }), running);
      const failureOf = async (step: PictureRequest['steps'][number]) =>
        (await after(step)).failedStep;
      const [done, more, several, words, tooHigh, fields] = await Promise.all([
        after(
          { click: 'Reserve' },
          { click: 'did button' },
          { click: 'Edit', nth: 2 },
          { click: 'did 102' },
          { click: 'Open' },
          { click: 'did card' },
          { fill: 'Guests', value: '4', nth: 2 },
          { click: 'did second 4' },
        ),
        after(
          { click: 'Deluxe' },
          { click: 'did radio' },
          { click: 'Menu' },
          { click: 'did menu' },
          { click: 'Pay' },
          { click: 'did pay' },
          { click: 'I accept' },
          { click: 'did terms' },
        ),
        failureOf({ click: 'Edit' }),
        failureOf({ click: 'Only words' }),
        failureOf({ click: 'Edit', nth: 3 }),
        failureOf({ fill: 'Guests', value: '4' }),
      ]);
      expect(done.failedStep).toBeUndefined();
      expect(done.notes).toEqual([]);
      expect(more.failedStep).toBeUndefined();
      expect(more.notes).toEqual([
        'Step 5 clicked "Pay in 4:12": nothing is called exactly "Pay".',
        'Step 7 clicked "I accept the terms of service and the privacy policy": nothing is called exactly "I accept".',
      ]);
      expect(several).toEqual({
        step: 1,
        reason:
          '"Edit" is there 2 times. Say which one with nth, the number in this list of what stands around each.',
        found: ['1: Room 101 Edit', '2: Room 102 Edit'],
      });
      expect(words?.reason).toContain('only a text');
      expect(tooHigh?.reason).toContain('only 2 times');
      expect(fields?.reason).toContain('2 times');
    });

    it('waits for a page that is slow to take a step', async () => {
      const slow = html(
        `<script>const busy = () => { const until = performance.now() + 2100; while (performance.now() < until); };
           const log = (text) => document.body.insertAdjacentHTML('afterbegin', '<button>did ' + text + '</button>');
           addEventListener('scroll', busy, { once: true });</script>
         <button onclick="log('answer');busy()">Answers late</button><div style="height:2000px"></div><button onclick="log('scroll')">Comes late</button>`,
      );
      const after = async (...steps: PictureRequest['steps']) =>
        (await pictures.take(request(slow, { steps, area: 'screen' }), running)).failedStep;
      expect(
        await Promise.all([
          after({ click: 'Answers late' }, { click: 'did answer' }),
          after({ click: 'Comes late' }, { click: 'did scroll' }),
        ]),
      ).toEqual([undefined, undefined]);
    });

    it('tells a click the browser did not confirm from a control that takes no step', async () => {
      const profile = await profiles.create();
      const context = await launchBrowser({
        driver: createRequire(import.meta.url).resolve('playwright-core'),
        executable: await findBrowser(undefined),
        profile,
        width: 800,
        height: 600,
        theme: 'light',
      });
      const page = context.pages()[0]!;
      const locators = Object.getPrototypeOf(page.locator('button')) as Locator;
      const clicked = Promise.withResolvers<void>();
      // The page takes this click and goes on drawing, and the answer of the browser never comes.
      vi.spyOn(locators, 'click').mockImplementationOnce(async function (this: Locator, options) {
        const signal = options!.signal!;
        await this.click(options);
        clicked.resolve();
        signal.throwIfAborted();
        await once(signal, 'abort');
        signal.throwIfAborted();
      });
      try {
        await page.setContent(
          `<iframe srcdoc="<button onclick='this.textContent += 1'>Pay</button><label>Guests <input disabled></label>
            <div style='position:relative'><button>Covered</button><div style='position:absolute;inset:0'></div></div>"></iframe>`,
        );
        const content = contentOf(context);
        const unconfirmed = click(content, { click: 'Pay' });
        await Promise.race([clicked.promise, unconfirmed]);
        const [taken, covered, disabled] = await Promise.all([
          unconfirmed,
          click(content, { click: 'Covered' }),
          fill(content, { fill: 'Guests', value: '4' }),
        ]);
        expect(taken).toBeUndefined();
        expect(await content.frame().getByRole('button').first().textContent()).toBe('Pay1');
        expect(covered).toMatchObject({
          reason:
            '"Covered" is there, but it cannot be clicked: it is disabled, moves, or something covers it.',
        });
        expect(disabled).toMatchObject({
          reason: 'The field "Guests" is there, but it does not take "4".',
        });
      } finally {
        vi.restoreAllMocks();
        await context.close();
        await profiles.remove(profile);
      }
    });

    it('reports what a picture does not tell', async () => {
      const broken = html(
        `<div id="table" class="wide" style="width:3000px">Prices</div><img alt="Hotel" src="data:image/png;base64,AAAA">
         <div style="height:100px;overflow:auto"><div style="height:900px">Rows</div></div><script>undefinedCall()</script>`,
      );
      const { report } = await pictures.take(request(broken), running);
      expect(report.contentWidth).toBeGreaterThan(2999);
      expect(report.tooWide).toEqual([{ name: 'div#table.wide "Prices"', size: 3000 }]);
      expect(report.scrolling).toEqual([{ name: 'div "Rows"', size: 900 }]);
      expect(report.brokenImages).toEqual([expect.stringContaining('"Hotel" data:')]);
      expect(report.scriptError).toContain('undefinedCall is not defined');
    });

    it('reaches no address, also when the document has none of its protective headers', async () => {
      const reached: string[] = [];
      const server = createServer((socket) => {
        reached.push('tcp');
        socket.destroy();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const datagrams = createSocket('udp4', () => reached.push('udp'));
      await new Promise<void>((resolve) => datagrams.bind(0, '127.0.0.1', resolve));
      const stun = datagrams.address().port;
      const attempts = (address: string) => `<!doctype html>
        <link rel="stylesheet" href="${address}/sheet.css"><link rel="preconnect" href="${address}">
        <style>@import "${address}/import.css";@font-face{font-family:x;src:url(${address}/font)}body{font-family:x;background:url(${address}/background)}</style>
        <p>Text</p><img src="${address}/img"><iframe src="${address}/iframe"></iframe><video src="${address}/video"></video>
        <form id="form" action="${address}/form" method="post"></form>
        <script src="${address}/script.js"></script>
        <script>
          fetch('${address}/fetch').catch(() => {});
          navigator.sendBeacon('${address}/beacon');
          try { new WebSocket('${address.replace('http', 'ws')}/socket'); } catch {}
          try { new EventSource('${address}/events'); } catch {}
          try { window.open('${address}/open'); } catch {}
          try {
            const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${String(stun)}' }] });
            peer.createDataChannel('x');
            peer.createOffer().then((offer) => peer.setLocalDescription(offer));
          } catch {}
          setTimeout(() => form.submit(), 50);
          setTimeout(() => { location.href = '${address}/navigation'; }, 150);
        </script>
        <meta http-equiv="refresh" content="0;url=${address}/refresh">`;
      // Chrome itself refuses most requests to this workstation, which would hide a hole in the walls.
      const exposed = service({
        extraArguments: ['--disable-features=LocalNetworkAccessChecks'],
      });
      try {
        const body = attempts(`http://127.0.0.1:${String(port)}`);
        const named = attempts(`http://localhost:${String(port)}`);
        const documents = [{ body, headers: {} }, { body: named, headers: {} }, html(body)];
        for (const taken of await Promise.all(
          documents.map((document) => exposed.take(request(document, { area: 'screen' }), running)),
        )) {
          expect(taken.pictures).toHaveLength(1);
          expect(taken.report.left).toBe(true);
        }

        expect(reached).toEqual([]);
      } finally {
        await exposed.close();
        server.close();
        datagrams.close();
      }
    });

    it('names the navigation of a page that never stays', async () => {
      const restless = '<h1>Again</h1><script>setTimeout(() => location.reload(), 20)</script>';
      await expect(
        pictures.take(request({ body: restless, headers: {} }), running),
      ).rejects.toThrow('loads itself again');
    });

    it('does not take an error of the page for a navigation', async () => {
      const own = `<h1>Own</h1><script>Array.prototype.map = () => { throw new Error('No context to navigate'); }</script>`;
      await expect(pictures.take(request(html(own)), running)).rejects.toThrow(
        /could not be drawn: .*No context to navigate/u,
      );
    });

    it('ends the browser of a page that never ends right after the answer', async () => {
      const drawer = createDrawerProcess({ owner, program });
      const started = Promise.withResolvers<Drawing>();
      const impatient = createPagePictures({
        drawer: {
          ...drawer,
          async start(...order) {
            const drawing = await drawer.start(...order);
            started.resolve(drawing);

            return drawing;
          },
        },
        limitMs: 4_000,
      });
      const limit = new AbortController();
      const clock = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(limit.signal);
      const flood = html('<h1>Loop</h1><script>for(;;)console.log("abc")</script>');
      const refused = expect(impatient.take(request(flood), running)).rejects.toThrow('never end');
      clock.mockRestore();
      // The page is to blame when it had half of the limit. The start of a browser alone can take that
      // long, so the limit is over when the page had its half.
      const pageHadHalf = async () => {
        const drawing = await started.promise;
        while (performance.now() - (drawing.browserSince() ?? Infinity) < 2_000) {
          await delay(20);
        }
      };

      await Promise.race([refused, pageHadHalf()]);
      limit.abort(new DOMException('The limit is over.', 'TimeoutError'));
      await refused;
      const answered = performance.now();
      await impatient.close();
      expect(performance.now() - answered).toBeLessThan(4_000);
      expect(await leftProfiles()).toEqual([]);
      if (process.platform !== 'win32') {
        // A profile that is gone proves it on Windows, where an open file cannot be removed.
        const processes = execFileSync('ps', ['-A', '-o', 'args'], { encoding: 'utf8' });
        expect(processes).not.toContain(prefix);
      }
    });

    it('refuses a page that sends far too much, by its console or as an answer', async () => {
      const small = service({ memory: 200 });
      // Not more: with its copies the browser itself would come near its own limit.
      const scripts = [
        `console.log('x'.repeat(6e7))`,
        `Array.prototype.map = () => ['x'.repeat(6e7)]`,
      ];
      await Promise.all(
        scripts.map((script) =>
          expect(
            small.take(request(html(`<h1>Text</h1><script>${script}</script>`)), running),
          ).rejects.toThrow('far too much'),
        ),
      );
      await small.close();
    });

    it('lets a page take only so much memory with every process of the browser', async () => {
      const most = 1_100;
      const small = service({ browserMemory: most }, 10_000);
      // Enough for a usual page.
      expect((await small.take(request(html('<h1>Rooms</h1>')), running)).pictures).toHaveLength(1);
      // As high as the MiB it got, in steps, so that the watching elsewhere than on Windows sees them.
      const greedy = html(
        `<div id="got">x</div><script>const kept = [];const more = () => {
           try { for (let i = 0; i < 4; i++) kept.push(new Uint8Array(1 << 24).fill(7)); } catch { return; }
           got.style.height = kept.length * 16 + 'px';
           if (kept.length < 250) setTimeout(more, 10);
         };more();</script>`,
      );
      const outcome = await small
        .take(request(greedy, { steps: [{ click: 'never there' }] }), running)
        .then(
          ({ report }) => report.height,
          (error: Error) => error.message,
        );
      await small.close();
      if (typeof outcome === 'number') {
        expect(outcome).toBeLessThan(most);
      } else {
        // On Windows a browser without memory may also just stop to answer, have none left for the
        // picture, or the program ends with it.
        expect(outcome).toMatch(/too much memory|too heavy to draw|Unable to capture screenshot/u);
      }
    });
  },
);

describe('the program that draws', () => {
  it.each([
    ['dies at once', 'process.exit(3)', 'did not start'],
    ['answers rubbish', 'console.log("picture")', 'did not start'],
    [
      'dies with its browser',
      `console.log('{"browser":2147483000}'); setTimeout(() => process.exit(3), 50)`,
      'ended before there was a picture',
    ],
    [
      'answers without end',
      'setInterval(() => process.stdout.write("x".repeat(1e6)), 1)',
      'ended before there was a picture',
    ],
  ])('is a refusal when it %s', async (_way, source, reason) => {
    const directory = await mkdtemp(join(tmpdir(), 'nevo-drawer-'));
    try {
      const controlled = join(directory, 'program.mjs');
      await writeFile(controlled, source);
      const pictures = service({ program: controlled, executable: process.execPath });
      await expect(pictures.take(request(html('')), running)).rejects.toThrow(reason);
      await pictures.close();
      expect(await leftProfiles()).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('ends with the Runtime', async () => {
    const child = spawn(process.execPath, [program], { stdio: ['pipe', 'ignore', 'inherit'] });
    child.stdin.end();
    expect(await once(child, 'exit')).toEqual([0, null]);
  });
});

describe('the profiles of browsers', () => {
  it('sweeps those of its own Runtime only', async () => {
    const other = createBrowserProfiles(`${owner}-other`);
    const kept = await other.create();
    const left = await profiles.create();
    await mkdir(join(left, 'Default'));
    await profiles.sweep();
    expect(await leftProfiles()).toEqual([]);
    expect(await readdir(kept)).toEqual([]);
    await other.sweep();
    await expect(readdir(kept)).rejects.toThrow();
  });
});
