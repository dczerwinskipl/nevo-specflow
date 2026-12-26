import type { BrowserPage, PictureFormat } from './browser/port';
import type { Picture } from './port';

/**
 * What one answer may carry, before base64. A provider repeats a tool result in one message, and an
 * adapter accepts 1 MiB of it (#535).
 */
export const PictureLimits = {
  pictureBytes: 256 * 1024,
  answerBytes: 600 * 1024,
  pictures: 3,
  /** CSS pixels; also the height a model still reads without the picture being scaled down much. */
  partHeight: 1_600,
} as const;

/** Text stays sharp enough to read at the first; the others are for a picture full of detail. */
const JPEG_QUALITIES = [80, 60, 40, 25];

const jpeg = (quality: number): PictureFormat => ({ type: 'jpeg', quality });

/** The smaller of PNG and JPEG that fits the limit of one picture; `undefined` when nothing fits. */
export async function smallestPicture(
  draw: (format: PictureFormat) => ReturnType<BrowserPage['picture']>,
): Promise<Picture | undefined> {
  const [first, ...lower] = JPEG_QUALITIES;
  const png = await draw({ type: 'png' });
  const photo = await draw(jpeg(first!));
  if (Math.min(png.length, photo.length) <= PictureLimits.pictureBytes) {
    return png.length <= photo.length
      ? { data: png, mediaType: 'image/png' }
      : { data: photo, mediaType: 'image/jpeg' };
  }

  for (const quality of lower) {
    const data = await draw(jpeg(quality));
    if (data.length <= PictureLimits.pictureBytes) {
      return { data, mediaType: 'image/jpeg' };
    }
  }

  return undefined;
}
