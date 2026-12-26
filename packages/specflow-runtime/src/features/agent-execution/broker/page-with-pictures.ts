import { artifactAddress } from '@nevo/specflow-contracts/sessions';

import { htmlFile, withReferences } from '../../agent-html';
import type { HandedOverPicture, HandedOverVersion } from './handed-over';

interface PageFile {
  /** Relative to the folder of the Specification or Task. */
  readonly path: string;
  readonly content: Buffer;
  /** The artifact version the file is; a file made for the page has none. */
  readonly ref?: string;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

/** Words of a title as a file name on every system. */
const slugOf = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, 40)
    .replace(/^-|-$/gu, '') || 'picture';

function fileNameOf({ title, artifactId, version, mediaType }: HandedOverPicture): string {
  // The id keeps two pictures with one title apart, and the version two sizes of one photograph.
  const tail = `${artifactId.slice(0, 8)}${version > 1 ? `-${String(version)}` : ''}`;

  return `${slugOf(title)}-${tail}.${EXTENSIONS[mediaType] ?? 'bin'}`;
}

/** A path as an address: also what an unquoted `url()` ends at is encoded. */
const encoded = (path: string) =>
  path
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /['()!*]/gu,
        (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join('/');

const plain = (text: string) => text.replace(/[\\`*_{}[\]<>#|~&!]/gu, String.raw`\$&`);

/** Who made the photographs: the page does not have to say it, the project has to know it. */
function sourcesOf(page: string, pictures: ReadonlyMap<string, HandedOverPicture>): string {
  const lines = [...pictures].flatMap(([name, { credit }]) =>
    credit
      ? [
          `- \`${name}\`: ${plain(credit.author)}, ${
            credit.licencePage === undefined
              ? plain(credit.licence)
              : `[${plain(credit.licence)}](<${credit.licencePage}>)`
          }, ${plain(credit.source)}: <${credit.page}>`,
        ]
      : [],
  );

  return lines.length > 0
    ? `# Photographs of ${plain(page)}\n\nFile, author, licence and page.\n\n${lines.join('\n')}\n`
    : '';
}

/**
 * An HTML artifact as a document at `path`: its pictures become files beside it, and the page refers
 * to them by relative paths, as any browser and any editor of the project understands them.
 */
export function pageWithPictures(
  { content, styles, pictures = [] }: HandedOverVersion,
  path: string,
  /** A Task has no folders: the files stand beside the page, with its name in front. */
  flat: boolean,
): { readonly content: Buffer; readonly files: readonly PageFile[] } {
  const page = htmlFile({ content, styles });
  if (pictures.length === 0) {
    return { content: page, files: [] };
  }

  const at = path.lastIndexOf('/') + 1;
  const name = path.slice(at);
  const beside = `${name.replace(/\.html$/iu, '')}-photos${flat ? '-' : '/'}`;
  const named = new Map<string, HandedOverPicture>();
  const references = new Map<string, string>();
  for (const picture of pictures) {
    const file = fileNameOf(picture);
    named.set(file, picture);
    references.set(picture.reference, encoded(`${beside}${file}`));
  }

  const sources = sourcesOf(name, named);
  const inFolder = (file: string) => `${path.slice(0, at)}${beside}${file}`;

  return {
    content: Buffer.from(withReferences(page.toString('utf8'), references)),
    files: [
      ...[...named].map(([file, { data, artifactId, version }]) => ({
        path: inFolder(file),
        content: data,
        ref: artifactAddress(artifactId, version),
      })),
      ...(sources ? [{ path: inFolder('SOURCES.md'), content: Buffer.from(sources) }] : []),
    ],
  };
}
