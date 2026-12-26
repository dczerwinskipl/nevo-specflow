import { ArtifactLimits } from '@nevo/specflow-contracts/sessions';

import {
  pictureArtifact,
  pictureReferences,
  type EmbeddedPicture,
  type EmbeddedPictures,
  type HtmlContent,
} from '../agent-html';
import { SessionError, type ShownPicture, type StoredArtifactVersion } from '../sessions';

const mib = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

const textsOf = ({ content, styles }: Omit<HtmlContent, 'pictures'>) => ({
  html: content.toString('utf8'),
  ...(styles ? { css: styles.toString('utf8') } : {}),
});

/** The artifacts a page refers to as pictures, in the versions it shows from now on. */
export async function resolvePictures(
  page: Omit<HtmlContent, 'pictures'>,
  stored: (asked: { id: string; version?: number }) => Promise<StoredArtifactVersion>,
): Promise<{ readonly pictures: readonly ShownPicture[]; readonly missing: readonly string[] }> {
  const { artifacts } = pictureReferences(textsOf(page));
  if (artifacts.size > ArtifactLimits.picturesPerPage) {
    throw new SessionError(
      'SESSION_PAYLOAD_TOO_LARGE',
      `The page refers to ${String(artifacts.size)} pictures, and it may show at most ${String(ArtifactLimits.picturesPerPage)}.`,
    );
  }

  const pictures: ShownPicture[] = [];
  const missing: string[] = [];
  let bytes = 0;
  for (const [reference, times] of artifacts) {
    const { artifactId, version } = pictureArtifact(reference);
    const found = await stored({
      id: artifactId,
      ...(version !== undefined ? { version } : {}),
    }).catch((error: unknown) => {
      if (error instanceof SessionError && error.code === 'SESSION_RESOURCE_NOT_FOUND') {
        return undefined;
      }

      throw error;
    });
    if (!found) {
      missing.push(`${reference}: there is no such artifact in this conversation`);
    } else if (found.artifact.type !== 'image') {
      missing.push(`${reference}: it is ${found.artifact.type}, not an image`);
    } else {
      const { artifact, digest } = found;
      bytes += artifact.bytes * times;
      pictures.push({
        reference,
        artifactId,
        version: artifact.version,
        title: artifact.title,
        digest,
        mediaType: artifact.mediaType,
        bytes: artifact.bytes,
        ...(artifact.credit ? { credit: artifact.credit } : {}),
      });
    }
  }

  if (bytes > ArtifactLimits.pictureBytes) {
    throw new SessionError(
      'SESSION_PAYLOAD_TOO_LARGE',
      `The pictures of the page have ${mib(bytes)} MiB together, each as often as the page names it, and at most ${mib(ArtifactLimits.pictureBytes)} MiB are possible. Fetch photographs with a smaller width, or show fewer.`,
    );
  }

  return { pictures, missing };
}

/** The bytes of the pictures; one whose file is gone is left out. */
export async function embeddedPictures(
  pictures: readonly ShownPicture[],
  read: (digest: string) => Promise<Buffer | undefined>,
): Promise<EmbeddedPictures> {
  const embedded = new Map<string, EmbeddedPicture>();
  for (const { reference, digest, mediaType } of pictures) {
    const data = await read(digest);
    if (data) {
      embedded.set(reference, { mediaType, data });
    }
  }

  return embedded;
}

/** What a page refers to and does not show. */
export const unshownPictures = ({ content, styles, pictures }: HtmlContent): readonly string[] =>
  [...pictureReferences(textsOf({ content, styles })).artifacts.keys()].filter(
    (reference) => !pictures?.has(reference),
  );
