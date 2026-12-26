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

const NAME = 'Pixabay';
const HOST = 'pixabay.com';
const IMAGES = [HOST, 'cdn.pixabay.com'];
const ANSWER_BYTES = 1024 * 1024;
/** Its terms ask for this: the same request is not sent again for a day. */
const KEPT_MS = 24 * 60 * 60 * 1000;
const KEPT_ANSWERS = 200;

const SHAPES = { landscape: 'horizontal', portrait: 'vertical', square: undefined };
/** The colours it can search for, and other names agents use for them. */
const COLOURS = new Set(
  'grayscale transparent red orange yellow green turquoise blue lilac pink white gray black brown'.split(
    ' ',
  ),
);
const ALSO: Readonly<Record<string, string>> = {
  grey: 'gray',
  purple: 'lilac',
  violet: 'lilac',
  teal: 'turquoise',
  cyan: 'turquoise',
};

/** https://pixabay.com/api/docs/. One licence covers every photograph of the service. */
export function createPixabay(
  network: PhotoNetwork,
  key: () => { readonly name: string; readonly value: string | undefined },
): PhotoSource {
  const kept = new Map<string, { readonly answer: Record<string, unknown>; readonly at: number }>();
  let keptFor: string | undefined;

  async function ask(
    parameters: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const { name, value = '' } = key();
    const asked = new URLSearchParams({ ...parameters, image_type: 'photo' }).toString();
    // Another account may see more.
    if (keptFor !== value) {
      kept.clear();
      keptFor = value;
    }

    const known = kept.get(asked);
    if (known && Date.now() - known.at < KEPT_MS) {
      return known.answer;
    }

    // It takes the key in the address only, so the address is never part of a message.
    const { status, data } = await network.get(
      `https://${HOST}/api/?${asked}&key=${encodeURIComponent(value)}`,
      { hosts: [HOST], maxBytes: ANSWER_BYTES, signal },
    );
    if (status === 400 && /api key/iu.test(data.toString('utf8'))) {
      throw new PhotoRefusal(
        `Pixabay refused the key in ${name}. Tell the user, and go on without photographs.`,
      );
    }

    if (status === 400) {
      throw new PhotoRefusal(
        'Pixabay has no such page or photograph. Search with other words, or use an id of a search.',
      );
    }

    if (status !== 200) {
      throw refusedBy(NAME, status);
    }

    const answer = recordOf(jsonOf(data));
    if (!Array.isArray(answer.hits)) {
      throw new PhotoRefusal(
        'The answer of Pixabay is damaged. This says nothing about what it has. Try again, or go on without photographs and say so.',
      );
    }

    kept.delete(asked);
    kept.set(asked, { answer, at: Date.now() });
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT_ANSWERS) {
        break;
      }

      kept.delete(oldest);
    }

    return answer;
  }

  function photoOf(value: unknown): (FoundPhoto & { hit: Record<string, unknown> }) | undefined {
    const hit = recordOf(value);
    const id = sizeOf(hit.id);
    const author = oneLine(hit.user, 200);
    const page = addressOn([HOST], hit.pageURL);
    const [width, height] = [sizeOf(hit.imageWidth), sizeOf(hit.imageHeight)];

    return id && author && page && width && height
      ? {
          id: `pixabay:${String(id)}`,
          title: oneLine(hit.tags, 80) || `Photo by ${oneLine(author, 60)}`,
          width,
          height,
          credit: {
            source: NAME,
            page,
            author,
            licence: 'Pixabay Content License',
            licencePage: 'https://pixabay.com/service/license-summary/',
          },
          hit,
        }
      : undefined;
  }

  return {
    name: NAME,
    imageHosts: IMAGES,
    async search({ query, page, orientation, color }, signal) {
      const shape = orientation && SHAPES[orientation];
      const named = color?.trim().toLowerCase();
      const colour = named === undefined ? undefined : (ALSO[named] ?? named);
      const knownColour = colour !== undefined && COLOURS.has(colour);
      const answer = await ask(
        {
          q: query,
          page: String(page),
          per_page: String(PHOTOS_PER_SHEET),
          safesearch: 'true',
          ...(shape === undefined ? {} : { orientation: shape }),
          ...(knownColour ? { colors: colour } : {}),
        },
        signal,
      );
      const hits = listOf(answer.hits).slice(0, PHOTOS_PER_SHEET);
      const real = hits.filter((hit) => recordOf(hit).isAiGenerated !== true);

      return {
        photos: real.flatMap((value) => {
          const found = photoOf(value);
          const thumbnail = addressOn(IMAGES, found?.hit.webformatURL);
          if (!found || thumbnail === undefined) {
            return [];
          }

          const { hit: _hit, ...photo } = found;

          return [{ ...photo, thumbnail: thumbnail.replace(/_640(?=\.\w+$)/u, '_340') }];
        }),
        more: page * PHOTOS_PER_SHEET < sizeOf(answer.totalHits),
        remarks: [
          ...(orientation === 'square'
            ? ['Pixabay cannot search for square photographs, so orientation was left out.']
            : []),
          ...(colour === undefined || knownColour
            ? []
            : [
                `Pixabay knows only these colours, so color was left out: ${[...COLOURS].join(', ')}.`,
              ]),
          ...(real.length < hits.length
            ? [`Left out because AI made them: ${String(hits.length - real.length)}.`]
            : []),
        ],
      };
    },
    async photo(number, width, signal) {
      const answer = await ask({ id: number }, signal);
      const found = photoOf(listOf(answer.hits)[0]);
      // Each version is limited on its longer side; only an account with full access has the last one.
      const versions = [
        [640, found?.hit.webformatURL],
        [1280, found?.hit.largeImageURL],
        [1920, found?.hit.fullHDURL],
      ] as const;
      const usable = versions.flatMap(([limit, url]) => {
        const address = addressOn(IMAGES, url);

        return found && address
          ? [
              {
                address,
                width: found.width * Math.min(1, limit / Math.max(found.width, found.height)),
              },
            ]
          : [];
      });
      const address = (usable.find((version) => version.width >= width) ?? usable.at(-1))?.address;
      if (!found || address === undefined) {
        throw new PhotoRefusal(
          'Pixabay has no such photograph with an author. Use an id of a search.',
        );
      }

      const { hit: _hit, ...photo } = found;

      return { photo, address };
    },
  };
}
