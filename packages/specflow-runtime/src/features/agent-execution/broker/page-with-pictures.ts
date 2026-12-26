import { artifactAddress, type ArtifactCredit } from '@nevo/specflow-contracts/sessions';

import { htmlFile, withReferences } from '../../agent-html';
import type { HandedOverPicture, HandedOverVersion, HandOverTarget } from './handed-over';
import { sourcesList } from './sources-list';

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

/** The list of a folder of pictures, of a page in a Task, or of a photograph by itself. */
const SOURCES = 'SOURCES.md';
/** A document that can show a picture beside it. */
const SHOWS_PICTURES = /\.(?:html?|md)$/iu;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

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

/** The text as it is and decoded, so a name is found in either form. */
function searchable(text: string): string {
  const decoded = text.replace(/(?:%[0-9a-f]{2})+/giu, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

  return `${text}\n${decoded}`.toLowerCase();
}

/**
 * Whether the text has the name of the file, with or without its extension, anywhere: a script can
 * put an address together in ways nobody recognises, and a file kept too long does no harm.
 */
const mentions = (searched: string, file: string) =>
  searched.includes(
    nameOf(file)
      // In a Task the name begins with the one of the page.
      .replace(/^.*?-photos-|\.[^.]+$/gu, '')
      .toLowerCase(),
  );

/** What a photograph handed over by itself brings along: its author and licence. */
export async function sourcesBeside(
  path: string,
  credit: ArtifactCredit | undefined,
  { files }: HandOverTarget,
): Promise<PageFile[]> {
  const name = nameOf(path);
  const beside = `${path}.${SOURCES}`;
  const project = await files?.();
  // Without an author there is only an earlier list to bring up to date.
  if (
    !credit &&
    !project?.documents.some((file) => file.path === beside && file.broughtBy === path)
  ) {
    return [];
  }

  const text = sourcesList(name, await project?.text(beside), {
    gone: new Set([name]),
    ...(credit ? { credits: new Map([[name, credit]]) } : {}),
  });

  return text === undefined ? [] : [{ path: beside, content: Buffer.from(text) }];
}

/**
 * An HTML artifact as a document at `path`: its pictures become files beside it, and the page refers
 * to them by relative paths, as any browser and any editor of the project understands them. A page
 * made from such a document has relative paths already: `uses` names the files it still needs.
 */
export async function pageWithPictures(
  { content, styles, pictures = [] }: HandedOverVersion,
  path: string,
  { toTask, files, pages }: HandOverTarget,
): Promise<{
  readonly content: Buffer;
  readonly files: readonly PageFile[];
  readonly uses: readonly string[];
}> {
  const page = htmlFile({ content, styles }).toString('utf8');
  const name = nameOf(path);
  const beside = `${name.replace(/\.html$/iu, '')}-photos${toTask ? '-' : '/'}`;
  const folder = `${path.slice(0, -name.length)}${beside}`;
  const named = new Map<string, HandedOverPicture>();
  const references = new Map<string, string>();
  for (const picture of pictures) {
    const file = fileNameOf(picture);
    named.set(file, picture);
    references.set(picture.reference, encoded(`${beside}${file}`));
  }

  const project = await files?.();
  const brought = (project?.documents ?? []).filter((file) => file.broughtBy === path);
  const isList = (file: string) => file.endsWith(SOURCES);
  const searched = searchable(page);
  let unused = brought.filter(
    (file) =>
      !isList(file.path) &&
      !(file.path.startsWith(folder) && named.has(file.path.slice(folder.length))) &&
      !mentions(searched, file.path),
  );
  // Another page may show the same files, such as a copy of this one.
  for (const { path: other } of project?.documents ?? []) {
    if (unused.length === 0) {
      break;
    }

    if (other !== path && SHOWS_PICTURES.test(other) && !isList(other) && !pages?.has(other)) {
      const text = searchable((await project?.text(other)) ?? '');
      unused = unused.filter((file) => !mentions(text, file.path));
    }
  }

  for (const [other, html] of pages ?? []) {
    if (other !== path && unused.length > 0) {
      const text = searchable(html);
      unused = unused.filter((file) => !mentions(text, file.path));
    }
  }

  const gone = new Set<string>();
  for (const file of unused) {
    // The Engine leaves a file that somebody changed, so its author and licence stay too.
    if (!(await file.changed())) {
      gone.add(file.path);
    }
  }

  const credits = new Map(
    [...named].flatMap(([file, { credit }]) => (credit ? [[file, credit] as const] : [])),
  );
  const lists: PageFile[] = [];
  const own = `${folder}${SOURCES}`;
  // A page that was renamed since has another list for the files of its earlier name.
  for (const list of new Set([
    ...brought.map((file) => file.path).filter(isList),
    ...(credits.size > 0 ? [own] : []),
  ])) {
    const beginning = list.slice(0, -SOURCES.length);
    const text = sourcesList(name, await project?.text(list), {
      gone: new Set(
        [...gone]
          .filter((file) => file.startsWith(beginning))
          .map((file) => file.slice(beginning.length)),
      ),
      ...(list === own ? { credits } : {}),
    });
    if (text !== undefined) {
      lists.push({ path: list, content: Buffer.from(text) });
    }
  }

  return {
    content: Buffer.from(withReferences(page, references)),
    files: [
      ...[...named].map(([file, { data, artifactId, version }]) => ({
        path: `${folder}${file}`,
        content: data,
        ref: artifactAddress(artifactId, version),
      })),
      ...lists,
    ],
    uses: brought.map((file) => file.path).filter((file) => !isList(file) && !gone.has(file)),
  };
}
