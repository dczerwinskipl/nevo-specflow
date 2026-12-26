import { createSocket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { framedHtml, type HtmlAnswer } from '../../agent-html';
import { createPagePictures } from '../page-pictures';
import type { PictureRequest } from '../port';
import { usualBrowsers } from './find';
import { createInstalledBrowser } from './page';
import type { BrowserPage } from './port';
import { createBrowserProfiles } from './profiles';

const installed = usualBrowsers().find((path) => existsSync(path));
const SKIPPED = 'no Chrome, Edge or Chromium is installed here';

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
  theme: 'light',
  area: 'page',
  steps: [],
  part: 1,
  ...changes,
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

describe.skipIf(!installed)(
  `a page in an installed browser${installed ? '' : ` (skipped: ${SKIPPED})`}`,
  { timeout: 60_000 },
  () => {
    const browser = createInstalledBrowser({ owner });
    const pictures = createPagePictures({ browser });
    /** Calls `look` inside the page, below the service that the other tests go through. */
    async function open<T>(
      document: HtmlAnswer,
      look: (page: BrowserPage) => Promise<T>,
      theme: 'light' | 'dark' = 'light',
    ): Promise<T> {
      const page = await browser.open({ document, width: 800, height: 600, theme });
      try {
        await page.load();

        return await look(page);
      } finally {
        await page.close();
      }
    }

    afterAll(async () => {
      await pictures.close();
      expect(await leftProfiles()).toEqual([]);
    });

    it('draws the whole page in parts at the width it is asked for', async () => {
      const long = html(
        '<main data-page><h1>Rooms</h1><div style="height:2000px;background:linear-gradient(red,blue)"></div></main>',
      );
      const wide = await pictures.take(request(long), running);
      expect(wide).toMatchObject({ parts: 2, sizedByWindow: false });
      expect(wide.report).toMatchObject({ contentWidth: 1440, tooWide: [], left: false });
      expect(wide.report.height).toBeGreaterThan(2000);
      expect(wide.pictures.map(({ data }) => sizeOf(data).width)).toEqual([1440, 1440]);
      const drawn = wide.pictures.reduce((sum, { data }) => sum + sizeOf(data).height, 0);
      expect(drawn).toBe(wide.report.height);

      const phone = await pictures.take(request(long, { width: 390, area: 'screen' }), running);
      expect(sizeOf(phone.pictures[0]!.data)).toEqual({ width: 390, height: 844 });

      // Nothing of the window that the content does not use.
      const small = await pictures.take(request(html('<button>Save</button>')), running);
      expect(sizeOf(small.pictures[0]!.data).height).toBeLessThan(200);
    });

    it('scrolls a page that sizes itself by the window', async () => {
      const hero = html(
        '<main data-page><div style="height:100vh;background:teal"></div><div style="height:1000px"></div></main>',
      );
      const taken = await pictures.take(request(hero, { part: 2 }), running);
      expect(taken).toMatchObject({ sizedByWindow: true, parts: 3 });
      expect(taken.pictures.map(({ data }) => sizeOf(data).height)).toEqual([900, 900]);
    });

    it('gives the page its theme', async () => {
      const page = html(
        '<style>[data-theme=dark] p::after{content:"dark"}</style><p>Theme </p><script>document.title=getComputedStyle(document.querySelector("p"),"::after").content;document.querySelector("p").append(document.documentElement.dataset.theme, matchMedia("(prefers-color-scheme: dark)").matches)</script><button>Theme darktrue</button>',
      );
      const seen = async (theme: 'light' | 'dark') =>
        open(
          page,
          (shown) => shown.step({ click: `Theme ${theme}${String(theme === 'dark')}` }),
          theme,
        );
      expect(await seen('light')).toBeUndefined();
      expect(await seen('dark')).toBeUndefined();
    });

    it('clicks, fills and says what is there instead', async () => {
      const form = html(
        `<label>Guests <input id="n"></label><label>Room <select id="r"><option>One</option><option>Two</option></select></label>
         <button aria-label="Close menu">x</button><button style="text-transform:uppercase" onclick="this.after(n.value + ' in ' + r.value)">Book</button><button disabled>Pay</button>`,
      );
      await open(form, async (page) => {
        expect(await page.step({ fill: 'Guests', value: '4' })).toBeUndefined();
        expect(await page.step({ fill: 'Room', value: 'Two' })).toBeUndefined();
        expect(await page.step({ click: 'Close menu' })).toBeUndefined();
        expect(await page.step({ click: 'BOOK' })).toBeUndefined();
        expect(await page.step({ click: '4 in Two' })).toBeUndefined();
        expect(await page.step({ click: 'Pay' })).toMatchObject({
          reason: expect.stringContaining('cannot be clicked') as string,
        });
        const missing = await page.step({ click: 'Search' });
        expect(missing?.reason).toContain('"Search"');
        expect(missing?.found.map((text) => text.toLowerCase())).toContain('book');
        expect(await page.step({ fill: 'Name', value: 'x' })).toMatchObject({
          found: [expect.stringContaining('Guests'), expect.stringContaining('Room')],
        });
      });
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
      const exposed = createPagePictures({
        browser: createInstalledBrowser({
          owner,
          extraArguments: ['--disable-features=LocalNetworkAccessChecks'],
        }),
      });
      try {
        const body = attempts(`http://127.0.0.1:${String(port)}`);
        const named = attempts(`http://localhost:${String(port)}`);
        for (const document of [{ body, headers: {} }, { body: named, headers: {} }, html(body)]) {
          const taken = await exposed.take(request(document, { area: 'screen' }), running);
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

    it('ends a page that never ends, and leaves no profile behind', async () => {
      const impatient = createPagePictures({ browser, limitMs: 4_000 });
      await expect(
        impatient.take(request(html('<h1>Loop</h1><script>for(;;);</script>')), running),
      ).rejects.toThrow('never end');
      await impatient.close();
      expect(await leftProfiles()).toEqual([]);

      const ended = new AbortController();
      const stopped = pictures.take(
        request(html('<h1>Loop</h1><script>for(;;);</script>')),
        ended.signal,
      );
      setTimeout(() => {
        ended.abort();
      }, 1_500);
      await expect(stopped).rejects.toThrow('stopped');
    });

    it('refuses a page that is too high to draw', async () => {
      const endless = html('<div style="height:40000px">Endless</div>');
      await expect(pictures.take(request(endless), running)).rejects.toThrow('area "screen"');
    });
  },
);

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
