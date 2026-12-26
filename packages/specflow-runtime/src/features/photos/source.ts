import type { FoundPhoto, PhotoSearch } from './port';

/** A photograph with the addresses of its bytes, which never leave the Runtime. */
export interface SourcePhoto extends FoundPhoto {
  readonly thumbnail: string;
}

/** One photo service. A photograph without an author or a free licence is not an answer. */
export interface PhotoSource {
  readonly name: string;
  /** The hosts its photographs come from. */
  readonly imageHosts: readonly string[];
  search(
    asked: PhotoSearch,
    signal: AbortSignal,
  ): Promise<{
    readonly photos: readonly SourcePhoto[];
    readonly more: boolean;
    readonly remarks: readonly string[];
  }>;
  /** The photograph with this number, and the address of its bytes at about this width. */
  photo(
    number: string,
    width: number,
    signal: AbortSignal,
  ): Promise<{ readonly photo: FoundPhoto; readonly address: string }>;
}

/** The photographs of one contact sheet. */
export const PHOTOS_PER_SHEET = 12;

/** Text of a photo service on one line, without control characters, cut at a word. */
export function oneLine(value: unknown, length: number): string {
  if (typeof value !== 'string') {
    return '';
  }

  const text = value
    .slice(0, 10_000)
    .replace(/[\p{C}\p{Z}\s]+/gu, ' ')
    .trim();
  if (text.length <= length) {
    return text;
  }

  const cut = text.slice(0, length - 1).replace(/\p{Cs}$/u, '');

  return `${cut.replace(/\s\S*$/u, '')}…`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** A part of an answer of a photo service, whatever it is: nothing in it is trusted. */
export const recordOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
export const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
export const sizeOf = (value: unknown): number =>
  Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;

/** The address when it is one of `hosts` over https. */
export function addressOn(hosts: readonly string[], value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2_048 || !URL.canParse(value)) {
    return undefined;
  }

  const { protocol, hostname, port, username, href } = new URL(value);

  return protocol === 'https:' && port === '' && username === '' && hosts.includes(hostname)
    ? href
    : undefined;
}
