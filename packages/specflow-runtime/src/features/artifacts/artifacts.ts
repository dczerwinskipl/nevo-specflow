import { createHash } from 'node:crypto';
import type { ArtifactVersion, ReadArtifact } from '@nevo/specflow-contracts/sessions';

import {
  SessionError,
  type ArtifactTurn,
  type ListedArtifact,
  type SessionArtifacts,
  type SessionStore,
  type StoredArtifactVersion,
  type TurnArtifacts,
} from '../sessions';
import type { HandedOverArtifacts } from '../agent-execution';
import type { PagePictures } from '../page-pictures';
import { createContentFiles } from './content-files';
import { parsePublication, parseRead, parseView, publicationContent } from './publication';
import { viewArtifact } from './view';

export interface ArtifactWithContent extends StoredArtifactVersion {
  readonly content: () => Promise<Buffer>;
  /** The style file of `html`; `undefined` when it has none. */
  readonly styles: () => Promise<Buffer | undefined>;
}

/** The one application service of artifacts: agents use it through a Turn, people through a Session. */
export interface Artifacts extends SessionArtifacts, HandedOverArtifacts {
  /** What this Session published or shows, newest first. The caller authorized the Session. */
  list(sessionId: string): Promise<readonly ListedArtifact[]>;
  /** One of these artifacts; anything else is not found, whether or not it exists. */
  read(sessionId: string, artifactId: string, version?: number): Promise<ArtifactWithContent>;
}

const digestOf = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function createArtifacts(options: {
  /** Holds the metadata; `undefined` until the Sessions feature opened it, or without Sessions. */
  sessionStore: () => Pick<SessionStore, 'call'> | undefined;
  /** Holds the content files and nothing else, beside the Session database. */
  directory: string;
  /** Draws what an agent asks to look at. */
  pictures: Pick<PagePictures, 'take'>;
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

    async function publish(input: unknown): Promise<ArtifactVersion> {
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
        try {
          await files.write(digest, data);
          if (styles && stylesDigest) {
            await files.write(stylesDigest, styles);
          }

          return await store().call<ArtifactVersion>({
            op: 'publish-artifact',
            sessionId,
            turnId,
            invocationId,
            ...(modelId !== undefined ? { modelId } : {}),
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
            },
          });
        } catch (error) {
          await removeUnused().catch(() => undefined);

          throw error;
        }
      });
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
        const { artifact, digest, stylesDigest } = await stored(asked);

        return viewArtifact(options.pictures, asked, {
          artifact,
          content: () => content(digest),
          styles: async () => (stylesDigest ? content(stylesDigest) : undefined),
          stopped: cancelled ? AbortSignal.any([turn.ended, cancelled]) : turn.ended,
        });
      },
    };
  }

  return {
    forTurn,
    sweep: () => queued(removeUnused),
    list: async (sessionId) =>
      store().call<ListedArtifact[]>({ op: 'artifacts', sessionId, reader: 'person' }),
    async version(sessionId, artifactId, version) {
      const { artifact, sourceSessionId, digest, stylesDigest } =
        await store().call<StoredArtifactVersion>({
          op: 'artifact',
          sessionId,
          reader: 'agent',
          artifactId,
          version,
        });
      const { type, title, mediaType } = artifact;

      return {
        type,
        title,
        mediaType,
        sourceSessionId,
        content: await content(digest),
        ...(stylesDigest !== undefined ? { styles: await content(stylesDigest) } : {}),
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

      const { digest, stylesDigest } = stored;

      return {
        ...stored,
        content: () => content(digest),
        styles: async () => (stylesDigest ? content(stylesDigest) : undefined),
      };
    },
  };
}
