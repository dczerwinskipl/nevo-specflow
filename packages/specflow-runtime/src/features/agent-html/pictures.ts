import { posix } from 'node:path';

import { ArtifactLimits } from '@nevo/specflow-contracts/sessions';

/** A picture a page shows. The page has no network, so the Runtime puts the bytes into it. */
export interface EmbeddedPicture {
  readonly mediaType: string;
  readonly data: Buffer;
}
/** The pictures of a page by the reference to each, exactly as the page writes it. */
export type EmbeddedPictures = ReadonlyMap<string, EmbeddedPicture>;

export interface ArtifactPictureReference {
  readonly artifactId: string;
  readonly version?: number;
}

const ARTIFACT =
  'artifact:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:@[1-9][0-9]{0,6})?';
/** What a list, a string or an attribute ends an address with. */
const EDGE = '"\'`(),;|\\\\\\s';
/** A relative path to an image, alone between quotes, brackets, spaces or the separators of a list. */
const FILE = String.raw`(?<=[=${EDGE}])[^=:&<>#?${EDGE}]{1,400}\.(?:jpe?g|png|gif|webp|svg)(?=[&>#?${EDGE}])`;
/** The query after an address. The bytes in place of the address have none. */
const QUERY = String.raw`(?:\?(?:[^&<>#${EDGE}]|&(?:amp;)?(?=[\w-]+=))*)?`;

const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]*))?/gu;
/** Attributes that are words for a person, or the name of a file. */
const WORDS = new Set(['alt', 'title', 'download']);

/**
 * The parts of a page that name nothing to load, in their order: text, comments and the attributes of
 * `WORDS`. One pass from tag to tag; what never ends reaches to the end of the page, as in a browser.
 */
function wordsOf(html: string): readonly (readonly [from: number, to: number])[] {
  const markup = /<(?:!--|\/?([a-z][^\s/>]*))/giu;
  const tagEnd = />|=\s*(?:"[^"]*"|'[^']*')/gu;
  const parts: [number, number][] = [];
  let at = 0;
  for (;;) {
    markup.lastIndex = at;
    const open = markup.exec(html);
    parts.push([at, open?.index ?? html.length]);
    if (!open) {
      return parts;
    }

    const name = open[1]?.toLowerCase();
    if (name === undefined) {
      const end = html.indexOf('-->', markup.lastIndex);
      at = end === -1 ? html.length : end + 3;
      parts.push([open.index, at]);
      continue;
    }

    tagEnd.lastIndex = markup.lastIndex;
    let end = tagEnd.exec(html);
    while (end && end[0] !== '>') {
      end = tagEnd.exec(html);
    }

    at = end ? end.index + 1 : html.length;
    for (const attribute of html.slice(markup.lastIndex, at).matchAll(ATTRIBUTE)) {
      if (WORDS.has(attribute[1]!.toLowerCase())) {
        const from = markup.lastIndex + attribute.index;
        parts.push([from, from + attribute[0].length]);
      }
    }

    // What a script or a style holds is no text of the page.
    if (open[0][1] !== '/' && (name === 'script' || name === 'style')) {
      const close = name === 'script' ? /<\/script/giu : /<\/style/giu;
      close.lastIndex = at;
      at = close.exec(html)?.index ?? html.length;
    }
  }
}

type TextKind = 'html' | 'css';

/**
 * Where the attributes, styles or scripts of a page name a picture. Nothing more is parsed: a script
 * may hold the list of a gallery as well as an attribute, and a reference means the same in both.
 */
function replaceEach(
  kind: TextKind,
  text: string,
  replacement: (reference: string) => string | undefined,
): string {
  const words = kind === 'html' ? wordsOf(text) : [];
  let next = 0;

  return text.replace(
    new RegExp(`(${ARTIFACT}|${FILE})${QUERY}`, 'giu'),
    (found, reference: string, offset: number) => {
      while (next < words.length && words[next]![1] <= offset) {
        next++;
      }

      return (words[next]?.[0] ?? Infinity) <= offset ? found : (replacement(reference) ?? found);
    },
  );
}

const TO_ARTIFACT = new RegExp(`^${ARTIFACT}$`, 'u');

/** How often a page names each artifact as a picture, and each relative path to an image. */
export function pictureReferences(page: { readonly html: string; readonly css?: string }): {
  readonly artifacts: ReadonlyMap<string, number>;
  readonly files: readonly string[];
} {
  const artifacts = new Map<string, number>();
  const files = new Set<string>();
  for (const [kind, text] of [
    ['html', page.html],
    ['css', page.css ?? ''],
  ] as const) {
    replaceEach(kind, text, (reference) => {
      if (TO_ARTIFACT.test(reference)) {
        artifacts.set(reference, (artifacts.get(reference) ?? 0) + 1);
      } else {
        files.add(reference);
      }

      return undefined;
    });
  }

  return { artifacts, files: [...files] };
}

/** The artifact a reference of `pictureReferences().artifacts` names; the latest without a version. */
export function pictureArtifact(reference: string): ArtifactPictureReference {
  const [artifactId = '', version] = reference.slice('artifact:'.length).split('@');

  return { artifactId, ...(version !== undefined ? { version: Number(version) } : {}) };
}

/** The path an address in the page at `page` leads to; `undefined` when it leaves the folder. */
export function pathBeside(page: string, address: string): string | undefined {
  let path: string;
  try {
    path = posix.join(posix.dirname(page), decodeURIComponent(address));
  } catch {
    return undefined;
  }

  return address.startsWith('/') || path.startsWith('../') ? undefined : path;
}

/** The page with other references in place of its own, such as the paths of files beside it. */
export const withReferences = (html: string, references: ReadonlyMap<string, string>): string =>
  references.size === 0
    ? html
    : replaceEach('html', html, (reference) => references.get(reference));

/**
 * Puts the pictures into a page as data. The styles and the content of one page share a budget: what
 * is over it stays a reference, which loads nothing. A publication over it was refused before.
 */
export function createEmbedding(
  pictures: EmbeddedPictures | undefined,
): (kind: TextKind, text: string) => string {
  const addresses = new Map<string, string>();
  let left: number = ArtifactLimits.pictureBytes;

  return (kind, text) =>
    pictures?.size
      ? replaceEach(kind, text, (reference) => {
          const picture = pictures.get(reference);
          if (!picture || picture.data.length > left) {
            return undefined;
          }

          left -= picture.data.length;
          const address =
            addresses.get(reference) ??
            `data:${picture.mediaType};base64,${picture.data.toString('base64')}`;
          addresses.set(reference, address);

          return address;
        })
      : text;
}
