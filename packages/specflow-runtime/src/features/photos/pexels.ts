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

const NAME = 'Pexels';
const API = 'api.pexels.com';
const IMAGES = ['images.pexels.com'];
const PAGES = ['www.pexels.com'];
const ANSWER_BYTES = 1024 * 1024;

/** https://www.pexels.com/api/documentation. One licence covers every photograph of the service. */
export function createPexels(network: PhotoNetwork, key: string, keyName: string): PhotoSource {
  async function ask(path: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const { status, data } = await network.get(`https://${API}/v1/${path}`, {
      hosts: [API],
      maxBytes: ANSWER_BYTES,
      signal,
      headers: { Authorization: key },
    });
    if (status === 401 || status === 403) {
      throw new PhotoRefusal(
        `Pexels refused the key in ${keyName}. Tell the user, and go on without photographs.`,
      );
    }

    if (status === 404) {
      throw new PhotoRefusal('Pexels has no such photograph. Use an id of a search.');
    }

    if (status !== 200) {
      throw refusedBy(NAME, status);
    }

    return recordOf(jsonOf(data));
  }

  function photoOf(value: unknown): (FoundPhoto & { src: Record<string, unknown> }) | undefined {
    const { id, width, height, url, photographer, alt, src } = recordOf(value);
    const author = oneLine(photographer, 200);
    const page = addressOn(PAGES, url);

    return author && page && sizeOf(id) && sizeOf(width) && sizeOf(height)
      ? {
          id: `pexels:${String(sizeOf(id))}`,
          title: oneLine(alt, 80) || `Photo by ${oneLine(author, 60)}`,
          width: sizeOf(width),
          height: sizeOf(height),
          credit: {
            source: NAME,
            page,
            author,
            licence: 'Pexels License',
            licencePage: 'https://www.pexels.com/license/',
          },
          src: recordOf(src),
        }
      : undefined;
  }

  return {
    name: NAME,
    imageHosts: IMAGES,
    async search({ query, page, orientation, color }, signal) {
      const parameters = new URLSearchParams({
        query,
        page: String(page),
        per_page: String(PHOTOS_PER_SHEET),
        ...(orientation === undefined ? {} : { orientation }),
        ...(color === undefined ? {} : { color: color.replace(/^#?(?=[0-9a-f]{6}$)/iu, '#') }),
      });
      const answer = await ask(`search?${parameters.toString()}`, signal);

      return {
        photos: listOf(answer.photos)
          .slice(0, PHOTOS_PER_SHEET)
          .flatMap((value) => {
            const found = photoOf(value);
            const thumbnail = addressOn(IMAGES, found?.src.medium);
            if (!found || thumbnail === undefined) {
              return [];
            }

            const { src: _src, ...photo } = found;

            return [{ ...photo, thumbnail }];
          }),
        more: typeof answer.next_page === 'string',
        remarks: [],
      };
    },
    async photo(number, width, signal) {
      const found = photoOf(await ask(`photos/${number}`, signal));
      const original = addressOn(IMAGES, found?.src.original);
      if (!found || original === undefined) {
        throw new PhotoRefusal(
          'Pexels names no author of this photograph, so it cannot be used. Choose another one.',
        );
      }

      const address = new URL(original);
      address.search = new URLSearchParams({
        auto: 'compress',
        cs: 'tinysrgb',
        w: String(Math.min(width, found.width)),
      }).toString();
      const { src: _src, ...photo } = found;

      return { photo, address: address.href };
    },
  };
}
