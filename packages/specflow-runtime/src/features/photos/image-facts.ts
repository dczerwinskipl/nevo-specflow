import { PhotoRefusal } from './port';

/** Far more than 1920 px in any usual shape; a small file can still claim a giant image. */
const MAX_PIXELS = 12_000_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ImageFacts {
  readonly mediaType: 'image/jpeg' | 'image/png';
  readonly width: number;
  readonly height: number;
}

/** The size in the frame header of a JPEG, after any other segment. */
function jpegSize(data: Buffer): { width: number; height: number } | undefined {
  let at = 2;
  while (at + 9 <= data.length && data[at] === 0xff) {
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at += 1;
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    } else {
      at += 2 + data.readUInt16BE(at + 2);
    }
  }

  return undefined;
}

/** What the bytes are, whatever the service says of them. */
export function imageFacts(data: Buffer): ImageFacts {
  let facts: ImageFacts | undefined;
  if (data.length > 24 && data.subarray(0, 8).equals(PNG)) {
    facts = {
      mediaType: 'image/png',
      width: data.readUInt32BE(16),
      height: data.readUInt32BE(20),
    };
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    const size = jpegSize(data);
    facts = size && { mediaType: 'image/jpeg', ...size };
  }

  if (!facts || facts.width === 0 || facts.height === 0) {
    throw new PhotoRefusal('What the photo service sent is no JPEG or PNG. Choose another one.');
  }

  if (facts.width * facts.height > MAX_PIXELS) {
    throw new PhotoRefusal('This photograph has too many pixels. Choose another one.');
  }

  return facts;
}
