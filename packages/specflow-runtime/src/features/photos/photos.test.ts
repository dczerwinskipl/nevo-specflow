import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PagePictures } from '../page-pictures';
import type { PhotoNetwork } from './network';
import { createPhotos } from './photos';
import { wordsOf } from './wikimedia-commons';

const signal = new AbortController().signal;

/** The start of a JPEG that says this size. */
const jpeg = (width: number, height: number) => {
  const frame = Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 0, 0, 0, 3]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);

  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]),
    frame,
    Buffer.alloc(16),
  ]);
};

/** As https://pixabay.com/api/docs/ writes a photograph, with the fields that are read. */
const pixabayPhoto = (changes: object = {}) => ({
  id: 195893,
  pageURL: 'https://pixabay.com/photos/blossom-bloom-flower-195893/',
  type: 'photo',
  tags: 'blossom, bloom, flower',
  webformatURL: 'https://pixabay.com/get/35bbf209e13e39d2_640.jpg',
  webformatWidth: 640,
  webformatHeight: 360,
  largeImageURL: 'https://pixabay.com/get/ed6a99fd0a76647_1280.jpg',
  imageWidth: 4000,
  imageHeight: 2250,
  user_id: 48777,
  user: 'Josch13',
  isAiGenerated: false,
  ...changes,
});
const isApi = ({ hostname, pathname }: URL) => hostname === 'pixabay.com' && pathname === '/api/';

/** As the API of Wikimedia Commons answered on 2026-12-26, shortened. */
const commonsPhoto = (pageid: number, facts: object = {}, info: object = {}) => ({
  pageid,
  ns: 6,
  title: 'File:Lobby hall with couches.jpg',
  index: pageid,
  imageinfo: [
    {
      width: 6217,
      height: 3497,
      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/7/71/${String(pageid)}.jpg/330px-a.jpg?utm_source=commons.wikimedia.org`,
      url: 'https://upload.wikimedia.org/wikipedia/commons/7/71/a.jpg',
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${String(pageid)}.jpg`,
      extmetadata: {
        Artist: {
          value:
            '<a href="//commons.wikimedia.org/wiki/User:Basile_Morin" title="User:Basile Morin">Basile Morin</a>',
        },
        LicenseShortName: { value: 'CC BY-SA 4.0' },
        LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
        License: { value: 'cc-by-sa-4.0' },
        ...facts,
      },
      mime: 'image/jpeg',
      ...info,
    },
  ],
});

let key: string | undefined;
let answers: (url: URL) => { status?: number; json?: unknown; data?: Buffer };
const get = vi.fn<PhotoNetwork['get']>((address) => {
  const { status = 200, json, data } = answers(new URL(address));

  return Promise.resolve({ status, data: data ?? Buffer.from(JSON.stringify(json ?? {})) });
});
const take = vi.fn<PagePictures['take']>();
let photos: ReturnType<typeof createPhotos>;
const search = (asked: object = {}) =>
  photos.search({ query: 'hotel lobby', page: 1, ...asked }, signal);
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'answered',
    (error: Error) => `${error.name}: ${error.message}`,
  );

beforeEach(() => {
  vi.clearAllMocks();
  key = undefined;
  photos = createPhotos({
    key: () => ({ name: 'PIXABAY_API_KEY', value: key }),
    pictures: { take },
    network: { get },
    pauseMs: 1,
  });
  take.mockResolvedValue({
    report: {
      height: 500,
      contentWidth: 960,
      tooWide: [],
      scrolling: [],
      brokenImages: [],
      left: false,
    },
    sizedByWindow: false,
    parts: 1,
    notes: [],
    pictures: [{ data: Buffer.from('sheet'), mediaType: 'image/jpeg' }],
  });
});

describe('photographs from Pixabay', () => {
  beforeEach(() => {
    key = 'the-key';
  });

  it('are searched with the key, and shown on one numbered sheet', async () => {
    answers = (url) =>
      isApi(url)
        ? {
            json: {
              total: 900,
              totalHits: 500,
              hits: [pixabayPhoto(), pixabayPhoto({ id: 2, isAiGenerated: true })],
            },
          }
        : { data: jpeg(340, 191) };
    const found = await search({ orientation: 'portrait', color: 'Purple' });
    expect(found).toEqual({
      source: 'Pixabay',
      photos: [
        {
          id: 'pixabay:195893',
          title: 'blossom, bloom, flower',
          width: 4000,
          height: 2250,
          credit: {
            source: 'Pixabay',
            page: 'https://pixabay.com/photos/blossom-bloom-flower-195893/',
            author: 'Josch13',
            licence: 'Pixabay Content License',
            licencePage: 'https://pixabay.com/service/license-summary/',
          },
        },
      ],
      sheet: { data: Buffer.from('sheet'), mediaType: 'image/jpeg' },
      more: true,
      remarks: ['Left out because AI made them: 1.'],
    });
    expect(Object.fromEntries(new URL(get.mock.calls[0]![0]).searchParams)).toEqual({
      key: 'the-key',
      q: 'hotel lobby',
      page: '1',
      per_page: '12',
      safesearch: 'true',
      image_type: 'photo',
      orientation: 'vertical',
      colors: 'lilac',
    });
    // The key goes to the API alone, never along with a picture.
    expect(get.mock.calls[1]![0]).toBe('https://pixabay.com/get/35bbf209e13e39d2_340.jpg');
    expect(take.mock.calls[0]![0].document.body).toContain('<b>1</b><img alt="" src="data:image/');
  });

  it('say which filter the service does not have', async () => {
    answers = () => ({ json: { totalHits: 0, hits: [] } });
    const { remarks, more } = await search({ orientation: 'square', color: 'olive' });
    expect(remarks).toEqual([
      expect.stringContaining('square'),
      expect.stringContaining('only these colours'),
    ]);
    expect(more).toBe(false);
    const asked = new URL(get.mock.calls[0]![0]).searchParams;
    expect([asked.has('orientation'), asked.has('colors')]).toEqual([false, false]);
  });

  it('are fetched in the size that fits, the largest one only when the account has it', async () => {
    const large = 'https://pixabay.com/get/ed6a99fd0a76647_1280.jpg';
    const full = 'https://pixabay.com/get/ed6a99fd0a76647_1920.jpg';
    for (const [width, changes, address] of [
      [600, {}, 'https://pixabay.com/get/35bbf209e13e39d2_640.jpg'],
      [1280, { fullHDURL: full }, large],
      [1600, {}, large],
      [1600, { fullHDURL: full }, full],
      // 640 on the longer side is only 427 wide here.
      [600, { imageWidth: 2667, imageHeight: 4000 }, large],
      [1200, { imageWidth: 2667, imageHeight: 4000, fullHDURL: full }, full],
    ] as const) {
      answers = (url) =>
        isApi(url) ? { json: { hits: [pixabayPhoto(changes)] } } : { data: jpeg(1280, 720) };
      photos = createPhotos({
        key: () => ({ name: 'KEY', value: key }),
        pictures: { take },
        network: { get },
      });
      expect(await photos.fetch('pixabay:195893', width, signal)).toMatchObject({
        mediaType: 'image/jpeg',
        width: 1280,
        height: 720,
      });
      expect(get.mock.lastCall![0]).toBe(address);
    }
  });

  it('are asked for once in a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      answers = () => ({ json: { totalHits: 0, hits: [] } });
      await search();
      await search();
      expect(get).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
      await search();
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are asked for again after a damaged answer, and with another key', async () => {
    answers = () => ({ data: Buffer.from('<html>') });
    expect(await refusal(search())).toContain('damaged');
    answers = () => ({ json: { totalHits: 1, hits: [pixabayPhoto()] } });
    expect((await search()).photos).toHaveLength(1);
    const asked = () =>
      get.mock.calls.filter(([address]) => address.startsWith('https://pixabay.com/api/')).length;
    expect(asked()).toBe(2);
    key = 'another-key';
    await search();
    expect(asked()).toBe(3);
  });

  it('without an author, or from another host, are no answer', async () => {
    answers = () => ({
      json: {
        hits: [
          pixabayPhoto({ user: ' ' }),
          pixabayPhoto({ pageURL: 'https://evil.test/' }),
          pixabayPhoto({ webformatURL: 'http://127.0.0.1/a.jpg' }),
          null,
        ],
      },
    });
    expect((await search()).photos).toEqual([]);
    answers = () => ({ json: { hits: [pixabayPhoto({ user: undefined })] } });
    expect(await refusal(photos.fetch('pixabay:1', 1600, signal))).toContain('with an author');
  });

  it('say what is wrong with the key and with too many requests, and never the key', async () => {
    for (const [status, text, reason] of [
      [400, '[ERROR 400] Invalid or missing API key', 'refused the key in PIXABAY_API_KEY'],
      [400, '[ERROR 400] "page" is out of valid range.', 'no such page'],
      [429, '', 'no more requests for about a minute'],
      [500, '', 'an error (500)'],
    ] as const) {
      answers = () => ({ status, data: Buffer.from(text) });
      const message = await refusal(search());
      expect(message).toContain(reason);
      expect(message).not.toContain('the-key');
    }
  });
});

describe('photographs from Wikimedia Commons', () => {
  it('serve without a key, only those with an author and a free licence', async () => {
    answers = ({ hostname }) =>
      hostname === 'commons.wikimedia.org'
        ? {
            json: {
              continue: { gsroffset: 30 },
              query: {
                pages: [
                  commonsPhoto(9),
                  commonsPhoto(2, { License: { value: 'fair use' } }),
                  commonsPhoto(3, { License: undefined }),
                  commonsPhoto(4, { Artist: { value: '<i>Unknown author</i>' } }),
                  commonsPhoto(5, { Artist: undefined }),
                  commonsPhoto(6, { NonFree: { value: 'true' } }),
                  commonsPhoto(7, {}, { mime: 'image/tiff' }),
                  commonsPhoto(8, { License: { value: 'cc-by-nc-4.0' } }),
                  commonsPhoto(1, {
                    License: { value: 'cc0' },
                    LicenseShortName: { value: 'CC0' },
                  }),
                ],
              },
            },
          }
        : { data: jpeg(330, 186) };
    const found = await search({ color: 'green', query: 'incategory:x "lobby"' });
    expect(found.photos.map(({ id }) => id)).toEqual(['commons:1', 'commons:9']);
    expect(found.photos[1]!.credit).toEqual({
      source: 'Wikimedia Commons',
      page: 'https://commons.wikimedia.org/wiki/File:9.jpg',
      author: 'Basile Morin',
      licence: 'CC BY-SA 4.0',
      licencePage: 'https://creativecommons.org/licenses/by-sa/4.0',
    });
    expect(found).toMatchObject({ missingKey: 'PIXABAY_API_KEY', more: true });
    expect(found.remarks).toEqual([expect.stringContaining('no search by colour')]);
    expect(new URL(get.mock.calls[0]![0]).searchParams.get('gsrsearch')).toBe(
      'incategory x  lobby  filemime:image/jpeg filew:>1200',
    );
  });

  it('are fetched in a width the service makes, and checked again', async () => {
    answers = ({ hostname }) =>
      hostname === 'commons.wikimedia.org'
        ? { json: { query: { pages: [commonsPhoto(7)] } } }
        : { data: jpeg(1920, 1080) };
    expect(await photos.fetch('commons:7', 1600, signal)).toMatchObject({
      id: 'commons:7',
      title: 'Lobby hall with couches',
      width: 1920,
      height: 1080,
    });
    expect(new URL(get.mock.calls[0]![0]).searchParams.get('iiurlwidth')).toBe('1920');

    answers = () => ({
      json: { query: { pages: [commonsPhoto(7, { License: { value: 'copyrighted' } })] } },
    });
    expect(await refusal(photos.fetch('commons:7', 1600, signal))).toContain('free licence');
  });

  it('are what their bytes say, whatever the service calls them', async () => {
    for (const [data, reason] of [
      [Buffer.from('<svg onload="alert(1)"/>'), 'no JPEG or PNG'],
      [Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'no JPEG or PNG'],
      [jpeg(20_000, 20_000), 'too many pixels'],
    ] as const) {
      answers = ({ hostname }) =>
        hostname === 'commons.wikimedia.org'
          ? { json: { query: { pages: [commonsPhoto(7)] } } }
          : { data };
      expect(await refusal(photos.fetch('commons:7', 1600, signal))).toContain(reason);
    }
  });

  it('come as a list when no browser draws the sheet, or not at all for a damaged answer', async () => {
    answers = ({ hostname }) =>
      hostname === 'commons.wikimedia.org'
        ? { json: { query: { pages: [commonsPhoto(1)] } } }
        : { data: jpeg(330, 186) };
    take.mockRejectedValueOnce(new Error('no browser'));
    const found = await search();
    expect(found.sheet).toBeUndefined();
    expect(found.remarks).toEqual([expect.stringContaining('no picture of them')]);

    answers = () => ({ data: Buffer.from('<html>') });
    expect(await refusal(search())).toContain('too busy');
  });

  it('go on after the last one that was looked at, so none is left out', async () => {
    const free = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => commonsPhoto(from + index));
    const pages: Record<string, unknown[]> = {
      '0': [commonsPhoto(1, { License: undefined }), ...free(2, 29)],
      '13': free(14, 5),
    };
    answers = ({ hostname, searchParams }) =>
      hostname === 'commons.wikimedia.org'
        ? { json: { query: { pages: pages[searchParams.get('gsroffset')!] ?? [] } } }
        : { data: jpeg(330, 186) };
    const query = 'a quay';
    const ids = async (page: number) => {
      const { photos: found, more } = await search({ query, page });

      return [found[0]?.id, found.at(-1)?.id, more];
    };

    expect(await ids(1)).toEqual(['commons:2', 'commons:13', true]);
    expect(await ids(2)).toEqual(['commons:14', 'commons:18', false]);
    await ids(3);
    await search({ query: 'another quay', page: 3 });
    const asked = get.mock.calls.flatMap(
      ([address]) => new URL(address).searchParams.get('gsroffset') ?? [],
    );
    // The page after nobody knows which: it may repeat some.
    expect(asked).toEqual(['0', '13', '43', '24']);
  });

  it('are asked for once more when the service is too busy, which is never "none found"', async () => {
    const busy = { json: { error: { code: 'cirrussearch-too-busy-error' } } };
    let calls = 0;
    answers = () => (++calls < 2 ? busy : { json: { batchcomplete: true } });
    expect((await search()).photos).toEqual([]);
    expect(calls).toBe(2);

    answers = () => busy;
    expect(await refusal(search())).toContain('too busy');
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('a photograph of Pixabay needs the key again', async () => {
    expect(await refusal(photos.fetch('pixabay:1', 1600, signal))).toContain('PIXABAY_API_KEY');
    expect(get).not.toHaveBeenCalled();
  });

  it('end in time', async () => {
    const slow = createPhotos({
      key: () => ({ name: 'KEY', value: undefined }),
      pictures: { take },
      limitMs: 20,
      network: {
        get: (_url, options) =>
          new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () => {
              reject(options.signal.reason as Error);
            });
          }),
      },
    });
    expect(await refusal(slow.search({ query: 'a', page: 1 }, signal))).toContain('too slow');
  });
});

it('reads the words of a field that is written as HTML', () => {
  expect(wordsOf('<b>Ann&nbsp;&amp; Bob</b>\n<script>x</script>&#65;&#x42;&bogus;', 99)).toBe(
    'Ann & Bob AB&bogus;',
  );
  expect(wordsOf('word '.repeat(100), 20)).toBe('word word word…');
});
