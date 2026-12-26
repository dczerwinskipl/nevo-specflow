import { artifactAddress, type ArtifactCredit } from '@nevo/specflow-contracts/sessions';

import { htmlFile, pathBeside, pictureReferences, withReferences } from '../../agent-html';
import type { HandedOverPicture, HandedOverVersion, HandOverTarget } from './handed-over';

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

/** The folder of the pictures of some page, or in a Task what their names begin with. */
const OF_A_PAGE = /^(?:.*-photos\/|.*?-photos-)/u;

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

/** How the line of a file in `SOURCES.md` begins. */
const lineOf = (file: string) => `- \`${file}\`: `;

const credited = (file: string, { author, licence, licencePage, source, page }: ArtifactCredit) =>
  `${lineOf(file)}${plain(author)}, ${
    licencePage === undefined ? plain(licence) : `[${plain(licence)}](<${licencePage}>)`
  }, ${plain(source)}: <${page}>`;

/** Who made the photographs: the page does not have to say it, the project has to know it. */
const sourcesOf = (of: string, lines: readonly string[]) =>
  Buffer.from(
    `# Photographs of ${plain(of)}\n\nFile, author, licence and page.\n\n${lines.join('\n')}\n`,
  );

/** What a photograph handed over by itself brings along: its author and licence. */
export function sourcesBeside(path: string, credit: ArtifactCredit | undefined): PageFile[] {
  const name = path.slice(path.lastIndexOf('/') + 1);

  return credit
    ? [{ path: `${path}.SOURCES.md`, content: sourcesOf(name, [credited(name, credit)]) }]
    : [];
}

/**
 * An HTML artifact as a document at `path`: its pictures become files beside it, and the page refers
 * to them by relative paths, as any browser and any editor of the project understands them. A page
 * made from such a document has relative paths already: `uses` names those files.
 */
export async function pageWithPictures(
  { content, styles, pictures = [] }: HandedOverVersion,
  path: string,
  { toTask, textAt }: HandOverTarget,
): Promise<{
  readonly content: Buffer;
  readonly files: readonly PageFile[];
  readonly uses: readonly string[];
}> {
  const page = htmlFile({ content, styles }).toString('utf8');
  const at = path.lastIndexOf('/') + 1;
  const name = path.slice(at);
  const beside = `${name.replace(/\.html$/iu, '')}-photos${toTask ? '-' : '/'}`;
  const named = new Map<string, HandedOverPicture>();
  const references = new Map<string, string>();
  for (const picture of pictures) {
    const file = fileNameOf(picture);
    named.set(file, picture);
    references.set(picture.reference, encoded(`${beside}${file}`));
  }

  const inFolder = (file: string) => `${path.slice(0, at)}${beside}${file}`;
  const sourcesPath = inFolder('SOURCES.md');
  // A script may write the folder once and then only names, so a name alone counts too.
  const addresses = pictureReferences({ html: page }).files;
  const shown = new Set([
    ...addresses.flatMap((address) => pathBeside(path, address) ?? []),
    ...addresses.map((address) => inFolder(address.slice(address.lastIndexOf('/') + 1))),
  ]);
  const kept = [...shown].flatMap((file) =>
    file.startsWith(inFolder('')) ? [file.slice(inFolder('').length)] : [],
  );
  // A page that was renamed since still shows the files of its old name, which have their own list.
  const earlierSources = [...shown].flatMap((file) => {
    const [folder] = OF_A_PAGE.exec(file) ?? [];

    return folder === undefined || folder === inFolder('') ? [] : [`${folder}SOURCES.md`];
  });
  const written = kept.length > 0 ? await textAt?.(sourcesPath) : undefined;
  const sources = [
    ...(written ?? '')
      .split(/\r?\n/u)
      .filter((line) => kept.some((file) => !named.has(file) && line.startsWith(lineOf(file)))),
    ...[...named].flatMap(([file, { credit }]) => (credit ? [credited(file, credit)] : [])),
  ];

  return {
    content: Buffer.from(withReferences(page, references)),
    files: [
      ...[...named].map(([file, { data, artifactId, version }]) => ({
        path: inFolder(file),
        content: data,
        ref: artifactAddress(artifactId, version),
      })),
      ...(sources.length > 0 ? [{ path: sourcesPath, content: sourcesOf(name, sources) }] : []),
    ],
    uses: [...new Set([...shown, ...earlierSources])],
  };
}
