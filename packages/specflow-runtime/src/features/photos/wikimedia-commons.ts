import { setTimeout as pause } from 'node:timers/promises';

import { jsonOf, refusedBy, type PhotoNetwork } from './network';
import { PhotoRefusal, type FoundPhoto } from './port';
import {
  PHOTOS_PER_SHEET,
  addressOn,
  listOf,
  oneLine,
  recordOf,
  sizeOf,
  type PhotoSource,
} from './source';

const NAME = 'Wikimedia Commons';
const HOST = 'commons.wikimedia.org';
const IMAGES = ['thumb.wikimedia.org', 'upload.wikimedia.org'];
const ANSWER_BYTES = 2 * 1024 * 1024;
const KNOWN_PAGES = 200;
/** More than a sheet has: some are left out for their licence, their author or their shape. */
const ASKED = 30;
const SMALLEST_WIDTH = 1200;
/** The only widths the service makes: https://www.mediawiki.org/wiki/Common_thumbnail_sizes. */
const WIDTHS = [330, 500, 960, 1280, 1920];
/**
 * The search is often too busy for a moment. The service wants at least this pause before the next
 * try, and there is one try only: a client without contact data has 10 requests in a minute
 * (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).
 */
const PAUSE_MS = 5_000;
const FACTS = 'License|LicenseShortName|LicenseUrl|Artist|NonFree';

/** Licences that allow anybody to use and change the photograph, also for money. */
const FREE_LICENCE = /^(?:cc0|pd|pd-[a-z0-9-]+|cc-by(?:-sa)?-\d\.\d(?:-[a-z]{2,8})?)$/u;
const NOBODY =
  /^(?:unknown|anonymous|n\/a|none|see below|not provided)?(?: author| photographer)?\.?$/iu;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: ' ',
};

/** The words of a field that the service writes as HTML. */
export function wordsOf(html: unknown, length: number): string {
  if (typeof html !== 'string') {
    return '';
  }

  const text = html
    .slice(0, 10_000)
    .replace(/<(style|script)\b[^<]*<\/\1>/giu, ' ')
    .replace(/<[^<>]*>/gu, ' ')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/giu, (entity: string, ...parts) => {
      const [ten, hex, name] = parts as (string | undefined)[];
      const code = ten !== undefined ? Number(ten) : hex !== undefined ? parseInt(hex, 16) : 0;
      if (code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }

      return ENTITIES[String(name).toLowerCase()] ?? entity;
    });

  return oneLine(text, length);
}

/** The page of a licence is only shown, never opened by the Runtime. */
function licencePageOf(value: unknown): { licencePage?: string } {
  const page = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined;

  return page && /^https?:$/u.test(page.protocol) && page.href.length <= 2_048
    ? { licencePage: page.href }
    : {};
}

const shapeOf = (width: number, height: number) => {
  const ratio = width / height;

  return ratio > 1.1 ? 'landscape' : ratio < 0.9 ? 'portrait' : 'square';
};

/** https://www.mediawiki.org/wiki/API:Imageinfo. Every file has a licence and an author of its own. */
export function createWikimediaCommons(network: PhotoNetwork, pauseMs = PAUSE_MS): PhotoSource {
  async function ask(
    parameters: Readonly<Record<string, string>>,
    thumbnail: number,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const search = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(thumbnail),
      iiextmetadatafilter: FACTS,
      iiextmetadatalanguage: 'en',
      ...parameters,
    });
    for (const wait of [pauseMs, undefined]) {
      const { status, data } = await network.get(`https://${HOST}/w/api.php?${search.toString()}`, {
        hosts: [HOST],
        maxBytes: ANSWER_BYTES,
        signal,
      });
      if (status !== 200) {
        throw refusedBy(NAME, status);
      }

      // Its errors are a 200 too, such as "Search is currently too busy".
      const answer = recordOf(jsonOf(data));
      if (Object.keys(answer).length > 0 && answer.error === undefined) {
        return answer;
      }

      if (wait !== undefined) {
        await pause(wait, undefined, { signal });
      }
    }

    throw new PhotoRefusal(
      `${NAME} is too busy at the moment. This says nothing about what it has. Try the same again later, or go on without photographs and say so.`,
    );
  }

  function photoOf(value: unknown): (FoundPhoto & { address: string }) | undefined {
    const { pageid, title, imageinfo } = recordOf(value);
    const info = recordOf(listOf(imageinfo)[0]);
    const facts = recordOf(info.extmetadata);
    const fact = (name: string) => recordOf(facts[name]).value;
    const author = wordsOf(fact('Artist'), 200);
    const page = addressOn([HOST], info.descriptionurl);
    const address = addressOn(IMAGES, info.thumburl);
    const licence = oneLine(fact('LicenseShortName'), 100);
    const [width, height] = [sizeOf(info.width), sizeOf(info.height)];
    if (
      !FREE_LICENCE.test(String(fact('License')).toLowerCase()) ||
      ![undefined, 'false', ''].includes(fact('NonFree') as string | undefined) ||
      NOBODY.test(author) ||
      !licence ||
      !page ||
      !address ||
      info.mime !== 'image/jpeg' ||
      !sizeOf(pageid) ||
      !width ||
      !height
    ) {
      return undefined;
    }

    return {
      id: `commons:${String(sizeOf(pageid))}`,
      title: oneLine(String(title).replace(/^File:|\.\w{3,4}$/gu, ''), 80) || 'Photo',
      width,
      height,
      credit: {
        source: NAME,
        page,
        author,
        licence,
        ...licencePageOf(fact('LicenseUrl')),
      },
      address,
    };
  }

  /** Where a page of a search begins, once the page before it was shown. */
  const starts = new Map<string, number>();
  const startOf = (key: string, page: number) =>
    // Unknown after a restart: then it may repeat some, and leaves none out.
    starts.get(`${String(page)} ${key}`) ?? (page - 1) * PHOTOS_PER_SHEET;
  function begin(key: string, page: number, start: number): void {
    starts.set(`${String(page)} ${key}`, start);
    for (const oldest of starts.keys()) {
      if (starts.size <= KNOWN_PAGES) {
        break;
      }

      starts.delete(oldest);
    }
  }

  return {
    name: NAME,
    imageHosts: IMAGES,
    async search({ query, page, orientation, color }, signal) {
      // The service reads `word:` as an operator of its own, and quotes as an exact phrase.
      const words = query.replace(/[:"~\\|*?]/gu, ' ');
      const key = `${orientation ?? ''} ${words}`;
      const start = startOf(key, page);
      const answer = await ask(
        {
          generator: 'search',
          gsrnamespace: '6',
          gsrlimit: String(ASKED),
          gsroffset: String(start),
          gsrsearch: `${words} filemime:image/jpeg filew:>${String(SMALLEST_WIDTH)}`,
        },
        WIDTHS[0]!,
        signal,
      );
      const pages = [...listOf(recordOf(answer.query).pages)].sort(
        (a, b) => sizeOf(recordOf(a).index) - sizeOf(recordOf(b).index),
      );

      const photos: (FoundPhoto & { thumbnail: string })[] = [];
      let looked = 0;
      for (const value of pages) {
        if (photos.length === PHOTOS_PER_SHEET) {
          break;
        }

        looked++;
        const found = photoOf(value);
        if (found && (!orientation || shapeOf(found.width, found.height) === orientation)) {
          const { address, ...photo } = found;
          photos.push({ ...photo, thumbnail: address });
        }
      }

      const all = looked === pages.length;
      // Of all that were asked for, the service leaves out those it cannot describe.
      begin(key, page + 1, start + (all ? ASKED : looked));

      return {
        photos,
        more: !all || answer.continue !== undefined,
        remarks:
          color === undefined
            ? []
            : ['Wikimedia Commons has no search by colour, so color was left out.'],
      };
    },
    async photo(number, width, signal) {
      const answer = await ask(
        { pageids: number },
        WIDTHS.find((step) => step >= width) ?? WIDTHS.at(-1)!,
        signal,
      );
      const found = photoOf(listOf(recordOf(answer.query).pages)[0]);
      if (!found) {
        throw new PhotoRefusal(
          'This is no photograph of Wikimedia Commons with an author and a free licence, so it cannot be used. Choose another one.',
        );
      }

      const { address, ...photo } = found;

      return { photo, address };
    },
  };
}
