import type { PagePictures } from '../page-pictures';
import { drawContactSheet } from './contact-sheet';
import { imageFacts } from './image-facts';
import { createPhotoNetwork, refusedBy, type PhotoNetwork } from './network';
import { createPexels } from './pexels';
import { PhotoRefusal, type Photos } from './port';
import type { PhotoSource } from './source';
import { createWikimediaCommons } from './wikimedia-commons';

/** For a whole call: an adapter ends a tool call after 30 s. */
const CALL_LIMIT_MS = 24_000;
/** The small photographs may take this much of it, so the sheet can still be drawn. */
const THUMBNAILS_LIMIT_MS = 12_000;
const THUMBNAILS_AT_ONCE = 4;
const THUMBNAIL_BYTES = 512 * 1024;
const PHOTO_BYTES = 5 * 1024 * 1024;

/** Runs `work` for every item, a few at once; one that fails is `undefined`. */
async function eachOf<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<(R | undefined)[]> {
  const results: (R | undefined)[] = items.map(() => undefined);
  const next = items.entries();
  await Promise.all(
    Array.from({ length: THUMBNAILS_AT_ONCE }, async () => {
      for (const [index, item] of next) {
        results[index] = await work(item).catch(() => undefined);
      }
    }),
  );

  return results;
}

export function createPhotos(options: {
  /** The name of the variable with the Pexels key, and its value now; it is read for every call. */
  readonly key: () => { readonly name: string; readonly value: string | undefined };
  readonly pictures: Pick<PagePictures, 'take'>;
  readonly network?: PhotoNetwork;
  readonly limitMs?: number;
  readonly pausesMs?: readonly number[];
}): Photos {
  const { pictures, network = createPhotoNetwork(), limitMs = CALL_LIMIT_MS } = options;
  const commons = createWikimediaCommons(network, options.pausesMs);
  function pexels(): PhotoSource | undefined {
    const { name, value } = options.key();

    return value ? createPexels(network, value, name) : undefined;
  }

  async function image(
    source: PhotoSource,
    address: string,
    maxBytes: number,
    signal: AbortSignal,
  ) {
    const { status, data } = await network.get(address, {
      hosts: source.imageHosts,
      maxBytes,
      signal,
    });
    if (status !== 200) {
      throw refusedBy(source.name, status);
    }

    return { data, ...imageFacts(data) };
  }

  /** Ends the whole call in time, and says so in words for the agent. */
  async function inTime<T>(
    signal: AbortSignal,
    work: (stop: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const limit = AbortSignal.timeout(limitMs);
    try {
      return await work(AbortSignal.any([signal, limit]));
    } catch (error) {
      if (error instanceof PhotoRefusal || !(signal.aborted || limit.aborted)) {
        throw error;
      }

      throw new PhotoRefusal(
        signal.aborted
          ? 'The call was stopped.'
          : 'The photo service was too slow. Try again, or go on without photographs and say so.',
        { cause: error },
      );
    }
  }

  return {
    search: (asked, signal) =>
      inTime(signal, async (stop) => {
        const source = pexels() ?? commons;
        const { photos, more, remarks } = await source.search(asked, stop);
        const found = {
          source: source.name,
          photos: photos.map(({ thumbnail: _thumbnail, ...photo }) => photo),
          more,
          ...(source === commons ? { missingKey: options.key().name } : {}),
        };
        if (photos.length === 0) {
          return { ...found, remarks };
        }

        const inShare = AbortSignal.any([stop, AbortSignal.timeout(THUMBNAILS_LIMIT_MS)]);
        const thumbnails = await eachOf(photos, ({ thumbnail }) =>
          image(source, thumbnail, THUMBNAIL_BYTES, inShare),
        );
        const sheet = thumbnails.some(Boolean)
          ? await drawContactSheet(pictures, thumbnails, stop).catch(() => undefined)
          : undefined;

        return sheet
          ? {
              ...found,
              sheet,
              remarks: thumbnails.every(Boolean)
                ? remarks
                : [...remarks, 'A number without a photograph did not load.'],
            }
          : {
              ...found,
              remarks: [
                ...remarks,
                'There is no picture of them. Choose by the titles, publish one, and look at it with view_artifact.',
              ],
            };
      }),
    fetch: (id, width, signal) =>
      inTime(signal, async (stop) => {
        const [service, number = ''] = id.split(':');
        const source = service === 'pexels' ? pexels() : commons;
        if (!source) {
          throw new PhotoRefusal(
            `A photograph of Pexels needs its key in ${options.key().name}, which is not set any more. Search again.`,
          );
        }

        const { photo, address } = await source.photo(number, width, stop);

        return { ...photo, ...(await image(source, address, PHOTO_BYTES, stop)) };
      }),
  };
}
