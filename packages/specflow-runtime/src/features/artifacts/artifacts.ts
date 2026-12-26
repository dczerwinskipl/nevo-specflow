import { createHash } from 'node:crypto';
import {
  ArtifactLimits,
  type ArtifactVersion,
  type ReadArtifact,
} from '@nevo/specflow-contracts/sessions';

import {
  SessionError,
  type ArtifactTurn,
  type ListedArtifact,
  type PublishedArtifact,
  type PublishedPhoto,
  type SessionArtifacts,
  type SessionStore,
  type StoredArtifactVersion,
  type TurnArtifacts,
} from '../sessions';
import type { HandedOverArtifacts } from '../agent-execution';
import type { HtmlContent } from '../agent-html';
import type { PagePictures } from '../page-pictures';
import { PhotoRefusal, type FetchedPhoto, type Photos } from '../photos';
import { createContentFiles } from './content-files';
import {
  parseFetchImage,
  parsePublication,
  parseRead,
  parseView,
  publicationContent,
} from './publication';
import { embeddedPictures, resolvePictures } from './shown-pictures';
import { viewArtifact } from './view';

export interface ArtifactWithContent extends StoredArtifactVersion {
  readonly content: () => Promise<Buffer>;
  /** The page of `html` with its style file and what it shows. */
  readonly html: () => Promise<HtmlContent>;
}

/** The one application service of artifacts: agents use it through a Turn, people through a Session. */
export interface Artifacts extends SessionArtifacts, HandedOverArtifacts {
  /** What this Session published or shows, newest first. The caller authorized the Session. */
  list(sessionId: string): Promise<readonly ListedArtifact[]>;
  /** One of these artifacts; anything else is not found, whether or not it exists. */
  read(sessionId: string, artifactId: string, version?: number): Promise<ArtifactWithContent>;
}

type PublishCommand = Extract<
  Parameters<SessionStore['call']>[0],
  { readonly op: 'publish-artifact' }
>;

const digestOf = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function createArtifacts(options: {
  /** Holds the metadata; `undefined` until the Sessions feature opened it, or without Sessions. */
  sessionStore: () => Pick<SessionStore, 'call'> | undefined;
  /** Holds the content files and nothing else, beside the Session database. */
  directory: string;
  /** Draws what an agent asks to look at. */
  pictures: Pick<PagePictures, 'take'>;
  /** Searches and fetches photographs for an agent. */
  photos: Photos;
}): Artifacts {
  const files = createContentFiles(options.directory);
  let queue: Promise<unknown> = Promise.resolve();
  /**
   * Publishing and sweeping run one after another, so the file of a publication is never taken for
   * an unused one between its write and its row.
   */
  function queued<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run);
    queue = result.catch(() => undefined);

    return result;
  }

  function store() {
    const opened = options.sessionStore();
    if (!opened) {
      throw new SessionError('SESSION_DISABLED', 'Managed Sessions are disabled.');
    }

    return opened;
  }

  async function removeUnused(): Promise<void> {
    await files.keepOnly(new Set(await store().call<string[]>({ op: 'artifact-digests' })));
  }

  async function content(digest: string): Promise<Buffer> {
    const data = await files.read(digest);
    if (!data) {
      // Its last Session was deleted while it was being read.
      throw new SessionError(
        'SESSION_RESOURCE_NOT_FOUND',
        'There is no such artifact in this Session.',
      );
    }

    return data;
  }

  const htmlOf = async ({
    digest,
    stylesDigest,
    pictures,
  }: StoredArtifactVersion): Promise<HtmlContent> => ({
    content: await content(digest),
    styles: stylesDigest === undefined ? undefined : await content(stylesDigest),
    pictures: await embeddedPictures(pictures, (file) => files.read(file)),
  });

  function forTurn(turn: ArtifactTurn): TurnArtifacts {
    const { sessionId, turnId, invocationId, modelId } = turn;
    function running(): void {
      if (turn.ended.aborted) {
        throw new SessionError('TURN_CONFLICT', 'The Turn of these artifacts has ended.');
      }
    }

    const stored = ({ id, version }: Pick<ReadArtifact, 'id' | 'version'>) =>
      store().call<StoredArtifactVersion>({
        op: 'artifact',
        sessionId,
        reader: 'agent',
        artifactId: id,
        ...(version !== undefined ? { version } : {}),
      });

    /** The publications that began so far: an agent may ask for one before it has its answer. */
    let published: Promise<unknown> = Promise.resolve();

    async function add({
      files: written,
      ...command
    }: Pick<PublishCommand, 'publication' | 'content'> & {
      files: ReadonlyMap<string, Buffer>;
    }): Promise<ArtifactVersion> {
      try {
        for (const [digest, data] of written) {
          await files.write(digest, data);
        }

        return await store().call<ArtifactVersion>({
          op: 'publish-artifact',
          sessionId,
          turnId,
          invocationId,
          ...(modelId !== undefined ? { modelId } : {}),
          ...command,
        });
      } catch (error) {
        await removeUnused().catch(() => undefined);

        throw error;
      }
    }

    /** The styles a next version keeps when it names none; a wrong id is refused by the store. */
    async function keptStyles(artifactId: string | undefined): Promise<Buffer | undefined> {
      const before =
        artifactId === undefined
          ? undefined
          : await stored({ id: artifactId }).catch(() => undefined);

      return before?.stylesDigest === undefined ? undefined : content(before.stylesDigest);
    }

    async function publish(input: unknown): Promise<PublishedArtifact> {
      running();
      const { type, title, artifactId, ...source } = parsePublication(input);
      const { data, mediaType, styles } = await publicationContent(
        { type, ...source },
        turn.workspace,
      );
      const digest = digestOf(data);
      const stylesDigest = styles && digestOf(styles);

      return queued(async () => {
        running();
        const { pictures, missing } =
          type === 'html'
            ? await resolvePictures(
                { content: data, styles: styles ?? (await keptStyles(artifactId)) },
                stored,
              )
            : { pictures: [], missing: [] };
        const artifact = await add({
          files: new Map([
            [digest, data],
            ...(styles && stylesDigest ? [[stylesDigest, styles] as const] : []),
          ]),
          publication: {
            type,
            ...(title !== undefined ? { title } : {}),
            ...(artifactId !== undefined ? { artifactId } : {}),
          },
          content: {
            digest,
            bytes: data.length,
            mediaType,
            ...(stylesDigest ? { stylesDigest } : {}),
            pictures,
          },
        });

        return { ...artifact, ...(missing.length > 0 ? { missingPictures: missing } : {}) };
      });
    }

    /** One artifact per photograph: the same one again, or in another size, is its next version. */
    async function publishPhoto(photo: FetchedPhoto): Promise<PublishedPhoto> {
      const { data, mediaType, width, height, credit, title, id } = photo;
      const digest = digestOf(data);

      return queued(async () => {
        running();
        const before = (
          await store().call<ListedArtifact[]>({ op: 'artifacts', sessionId, reader: 'agent' })
        ).find((artifact) => artifact.credit?.page === credit.page);
        const artifact = await add({
          files: new Map([[digest, data]]),
          publication: {
            type: 'image',
            ...(before
              ? { artifactId: before.artifactId }
              : { title: `${title} (${id.replace(':', ' ')})` }),
          },
          content: { digest, bytes: data.length, mediaType, credit },
        });

        return { artifact, width, height };
      });
    }

    let searches = 0;
    let photos = 0;
    let toldOfKey = false;
    async function fetchImage(input: unknown, cancelled?: AbortSignal) {
      running();
      const asked = parseFetchImage(input);
      const stopped = cancelled ? AbortSignal.any([turn.ended, cancelled]) : turn.ended;
      const { photoSearchesPerTurn, photosPerTurn } = ArtifactLimits;
      if ('photo' in asked ? ++photos > photosPerTurn : ++searches > photoSearchesPerTurn) {
        throw new SessionError(
          'SESSION_PAYLOAD_TOO_LARGE',
          `At most ${String(photosPerTurn)} photographs and ${String(photoSearchesPerTurn)} searches are possible in one Turn. Go on with those you have.`,
        );
      }

      try {
        if ('photo' in asked) {
          return await publishPhoto(await options.photos.fetch(asked.photo, asked.width, stopped));
        }

        const { missingKey, remarks, ...found } = await options.photos.search(asked, stopped);
        const tell = missingKey !== undefined && !toldOfKey;
        toldOfKey ||= tell;

        return {
          ...found,
          remarks: tell
            ? [
                `Pixabay usually has better photographs, but there is no key for it. The user can add one: a free account at https://pixabay.com shows a key at https://pixabay.com/api/docs/, which goes as the line ${missingKey}=<key> in .nevo/local/.env. Say so once in your answer, and never ask for the key itself.`,
                ...remarks,
              ]
            : remarks,
        };
      } catch (error) {
        throw error instanceof PhotoRefusal
          ? new SessionError('CAPABILITY_UNSUPPORTED', error.message, undefined, { cause: error })
          : error;
      }
    }

    return {
      publish(input) {
        const publication = publish(input);
        published = Promise.allSettled([published, publication]);

        return publication;
      },
      async list() {
        await published;
        running();

        return store().call<ListedArtifact[]>({ op: 'artifacts', sessionId, reader: 'agent' });
      },
      async read(input) {
        await published;
        running();
        const { offset = 0, ...asked } = parseRead(input);
        const { artifact, digest, stylesDigest } = await stored(asked);

        return {
          artifact,
          data: await content(digest),
          hasStyles: stylesDigest !== undefined,
          offset,
        };
      },
      async view(input, cancelled) {
        await published;
        running();
        const asked = parseView(input);
        const version = await stored(asked);

        return viewArtifact(options.pictures, asked, {
          artifact: version.artifact,
          content: () => content(version.digest),
          html: () => htmlOf(version),
          stopped: cancelled ? AbortSignal.any([turn.ended, cancelled]) : turn.ended,
        });
      },
      ...(turn.webAllowed === false
        ? {}
        : {
            fetchImage,
          }),
    };
  }

  return {
    forTurn,
    sweep: () => queued(removeUnused),
    list: async (sessionId) =>
      store().call<ListedArtifact[]>({ op: 'artifacts', sessionId, reader: 'person' }),
    async version(sessionId, artifactId, version) {
      const { artifact, sourceSessionId, digest, stylesDigest, pictures } =
        await store().call<StoredArtifactVersion>({
          op: 'artifact',
          sessionId,
          reader: 'agent',
          artifactId,
          version,
        });
      const { type, title, mediaType, credit } = artifact;

      return {
        type,
        title,
        mediaType,
        ...(credit ? { credit } : {}),
        sourceSessionId,
        content: await content(digest),
        ...(stylesDigest !== undefined ? { styles: await content(stylesDigest) } : {}),
        pictures: await Promise.all(
          pictures.map(async ({ digest: file, ...picture }) => ({
            ...picture,
            data: await content(file),
          })),
        ),
      };
    },
    async read(sessionId, artifactId, version) {
      const stored = await store().call<StoredArtifactVersion>({
        op: 'artifact',
        sessionId,
        reader: 'person',
        artifactId,
        ...(version !== undefined ? { version } : {}),
      });

      return { ...stored, content: () => content(stored.digest), html: () => htmlOf(stored) };
    },
  };
}
