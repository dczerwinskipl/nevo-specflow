/** A line over the frame limit: the reader stops there instead of keeping it in memory. */
export class ProviderFrameLimitError extends Error {
  constructor() {
    super('Provider protocol frame exceeds its byte budget.');
    this.name = 'ProviderFrameLimitError';
  }
}

/**
 * The most bytes one line may bring in all when the adapter can shorten it. The largest legitimate
 * line repeats the content of a file the provider sends to its model; a model request is at most
 * 32 MB, and Claude writes that content twice in one line.
 */
export const MAX_SHORTENED_LINE_BYTES = 64 * 1024 * 1024;

/**
 * Drops content SpecFlow does not read from a line that reached the frame limit, given the line as
 * read so far (it may go on, inside that very content). `complete`: nothing after it is needed, the
 * rest of the line is skipped. Undefined: the line is not one to shorten.
 */
export type ShortenLine = (line: Buffer) => { line: Buffer; complete: boolean } | undefined;

/**
 * Pull-based UTF-8 line framing. No async event queue and no transcript-sized residual string.
 * Output that ends in the middle of a line still yields that rest, after `onUnterminated`.
 * A line over `maxFrameBytes` is refused, unless `shorten` brings it back under that limit while it
 * is read: no more than `maxFrameBytes` of a line is ever kept.
 */
export async function* readProviderLines(
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  maxFrameBytes = 1024 * 1024,
  onUnterminated?: () => void,
  shorten?: ShortenLine,
): AsyncGenerator<string> {
  if (
    !Number.isSafeInteger(maxFrameBytes) ||
    maxFrameBytes < 1 ||
    maxFrameBytes > 8 * 1024 * 1024
  ) {
    throw new Error('Invalid provider frame limit.');
  }

  let pieces: Buffer[] = [],
    size = 0,
    received = 0,
    skipping = false;
  function append(piece: Uint8Array) {
    received += piece.length;
    if (received > Math.max(maxFrameBytes, MAX_SHORTENED_LINE_BYTES)) {
      throw new ProviderFrameLimitError();
    }

    if (skipping) {
      return;
    }

    size += piece.length;
    if (size > maxFrameBytes) {
      const shorter = shorten?.(Buffer.concat([...pieces, piece], size));
      if (!shorter || shorter.line.length > maxFrameBytes) {
        throw new ProviderFrameLimitError();
      }

      pieces = [shorter.line];
      size = shorter.line.length;
      skipping = shorter.complete;

      return;
    }

    if (piece.length) {
      pieces.push(Buffer.from(piece));
    }

    if (pieces.length >= 1024) {
      pieces = [Buffer.concat(pieces)];
    }
  }

  function take(unterminated = false) {
    let bytes = Buffer.concat(pieces, size);
    pieces = [];
    size = 0;
    received = 0;
    skipping = false;
    if (bytes.at(-1) === 13) {
      bytes = bytes.subarray(0, -1);
    }

    try {
      // `stream`: output cut inside a character is a cut line, not malformed text.
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: unterminated });
    } catch {
      throw new Error('Provider protocol frame contains invalid UTF-8.');
    }
  }

  for await (const chunk of source) {
    const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    let start = 0;
    for (;;) {
      const end = bytes.indexOf(10, start);
      if (end === -1) {
        append(bytes.subarray(start));
        break;
      }

      append(bytes.subarray(start, end));
      yield take();
      start = end + 1;
    }
  }

  if (size) {
    onUnterminated?.();
    yield take(true);
  }
}
