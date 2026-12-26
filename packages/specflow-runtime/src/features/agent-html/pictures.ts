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
/** A relative path to an image, alone between quotes, brackets, spaces or commas. */
const FILE = String.raw`(?<=["'(=,;\s])[^"'()=,;&\s<>\\:]{1,400}\.(?:jpe?g|png|gif|webp|svg)(?=["'),&\s>])`;

/**
 * Where the markup, styles or scripts of a page name a picture. The text is not parsed: a script may
 * hold the list of a gallery as well as an attribute, and a reference means the same everywhere.
 */
function replaceEach(text: string, replacement: (reference: string) => string | undefined): string {
  return text.replace(
    new RegExp(`${ARTIFACT}|${FILE}`, 'giu'),
    (found) => replacement(found) ?? found,
  );
}

const TO_ARTIFACT = new RegExp(`^${ARTIFACT}$`, 'u');

/** How often a page names each artifact as a picture, and each relative path to an image. */
export function pictureReferences(texts: readonly string[]): {
  readonly artifacts: ReadonlyMap<string, number>;
  readonly files: readonly string[];
} {
  const artifacts = new Map<string, number>();
  const files = new Set<string>();
  for (const text of texts) {
    replaceEach(text, (reference) => {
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

/** The page with other references in place of its own, such as the paths of files beside it. */
export const withReferences = (text: string, references: ReadonlyMap<string, string>): string =>
  references.size === 0 ? text : replaceEach(text, (reference) => references.get(reference));

/**
 * Puts the pictures into a page as data. The styles and the content of one page share a budget: what
 * is over it stays a reference, which loads nothing. A publication over it was refused before.
 */
export function createEmbedding(pictures: EmbeddedPictures | undefined): (text: string) => string {
  const addresses = new Map<string, string>();
  let left: number = ArtifactLimits.pictureBytes;

  return (text) =>
    pictures?.size
      ? replaceEach(text, (reference) => {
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
