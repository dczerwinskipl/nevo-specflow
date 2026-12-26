import { randomUUID } from 'node:crypto';
import {
  ArtifactLimits,
  referencedArtifacts,
  type ArtifactCredit,
  type ArtifactMediaType,
  type ArtifactType,
  type ArtifactVersion,
} from '@nevo/specflow-contracts/sessions';
import type { StoreDatabase } from './database';
import type { SessionIdentity } from './catalogue';
import { fail, type Row } from './encoding';

/**
 * The artifact sidecar of the Session store: what agents published, its immutable versions and the
 * Sessions that refer to it. The content is not here: a version names its file by `digest`, and that
 * of its styles by `styles`, and those of the pictures it shows in `pictures`.
 *
 * A reference is a Session that published a version or whose answer shows one. References alone keep
 * an artifact alive, and they are the only artifacts a person sees through a Session. The agent of a
 * Session also reads the artifacts of its Specification, whichever Session published them.
 */
export type ArtifactReader = 'agent' | 'person';

/**
 * A picture an `html` version shows, as it was when that version was published. Its file stays as
 * long as the version does, whatever happens to the artifact it comes from.
 */
export interface ShownPicture {
  /** As the page writes it: `artifact:<id>`, with or without a version. */
  reference: string;
  artifactId: string;
  version: number;
  title: string;
  digest: string;
  mediaType: ArtifactMediaType;
  bytes: number;
  credit?: ArtifactCredit;
}
/** What the Runtime knows of content it checked and is about to publish. */
export interface PublishedContent {
  digest: string;
  bytes: number;
  mediaType: ArtifactMediaType;
  /** The style file of `html`; without it a next version keeps that of the version before. */
  stylesDigest?: string;
  /** The author and licence, for a photograph the Runtime fetched. */
  credit?: ArtifactCredit;
  /** What `html` shows; none when it is absent. */
  pictures?: readonly ShownPicture[];
}
export interface ArtifactPublication {
  type: ArtifactType;
  title?: string;
  artifactId?: string;
}
/** An artifact by its latest version. */
export interface ListedArtifact extends ArtifactVersion {
  /** The Session that published it first; it may be deleted by now. */
  sourceSessionId: string;
  /** Every Session with a reference to it, for the caller to decide which of them it may name. */
  sessions: ReferringSession[];
}
export interface ReferringSession extends SessionIdentity {
  title?: string;
}
export interface StoredArtifactVersion {
  artifact: ArtifactVersion;
  /** The Session that published this version; it may be deleted by now. */
  sourceSessionId: string;
  digest: string;
  stylesDigest?: string;
  pictures: readonly ShownPicture[];
  /** Every version, newest first. */
  versions: { version: number; createdAt: string }[];
}

const DIGEST = /^[0-9a-f]{64}$/;
/** Same name: without case and outer spaces. */
const sameName = (a: string, b: string) =>
  a.trim().normalize('NFC').toLowerCase() === b.trim().normalize('NFC').toLowerCase();

const VERSION_COLUMNS =
  'a.id,a.type,a.title,v.version,v.digest,v.styles,v.bytes,v.media_type,v.credit,v.pictures,v.created AS published,v.session AS publisher';
const LATEST =
  'JOIN artifact_versions v ON v.artifact=a.id AND v.version=(SELECT max(version) FROM artifact_versions WHERE artifact=a.id)';
/** `?1` is the Session; the agent also reaches the artifacts of its home Specification. */
const READABLE: Readonly<Record<ArtifactReader, string>> = {
  person: 'a.id IN (SELECT artifact FROM artifact_references WHERE session=?1)',
  agent:
    '(a.id IN (SELECT artifact FROM artifact_references WHERE session=?1) OR a.spec=(SELECT spec FROM session_associations WHERE session=?1))',
};

function versionOf(row: Row): ArtifactVersion {
  return {
    artifactId: String(row.id),
    type: row.type as ArtifactType,
    title: String(row.title),
    version: Number(row.version),
    mediaType: row.media_type as ArtifactMediaType,
    bytes: Number(row.bytes),
    createdAt: new Date(Number(row.published)).toISOString(),
    ...(row.credit != null ? { credit: JSON.parse(String(row.credit)) as ArtifactCredit } : {}),
  };
}

export function createSessionArtifacts({ get, all, run }: StoreDatabase) {
  function readable(sessionId: string, reader: ArtifactReader, artifactId: string) {
    return get(
      `SELECT ${VERSION_COLUMNS} FROM artifacts a ${LATEST} WHERE a.id=?2 AND ${READABLE[reader]}`,
      sessionId,
      artifactId,
    );
  }

  /** The same answer for an artifact that does not exist and one the reader may not read. */
  function missing(): never {
    return fail('SESSION_RESOURCE_NOT_FOUND', 'There is no such artifact in this Session.');
  }

  /** Whether the Session did not refer to it yet. */
  function refer(sessionId: string, artifactId: string): boolean {
    const { changes } = run(
      'INSERT OR IGNORE INTO artifact_references VALUES(?,?)',
      sessionId,
      artifactId,
    );

    return Number(changes) > 0;
  }

  function sessionsOf(artifactId: string): ReferringSession[] {
    return all(
      `SELECT s.id,s.project,a.spec,json_extract(s.data,'$.snapshot.session.title') AS title
        FROM artifact_references r JOIN sessions s ON s.id=r.session
        LEFT JOIN session_associations a ON a.session=s.id
        WHERE r.artifact=? ORDER BY s.rowid DESC`,
      artifactId,
    ).map((row) => ({
      projectId: String(row.project),
      sessionId: String(row.id),
      ...(row.spec != null ? { specId: String(row.spec) } : {}),
      ...(row.title != null ? { title: String(row.title) } : {}),
    }));
  }

  /** The artifact a publication without an id would duplicate. */
  function named(sessionId: string, title: string): Row | undefined {
    return all(
      `SELECT ${VERSION_COLUMNS} FROM artifacts a ${LATEST} WHERE ${READABLE.agent}`,
      sessionId,
    ).find((row) => sameName(String(row.title), title));
  }

  function target(sessionId: string, publication: ArtifactPublication): Row | undefined {
    const { type, title, artifactId } = publication;
    if (artifactId === undefined) {
      return title === undefined
        ? fail('SESSION_INPUT_INVALID', 'A new artifact needs a title.')
        : named(sessionId, title);
    }

    const existing = readable(sessionId, 'agent', artifactId) ?? missing();
    if (title !== undefined && !sameName(String(existing.title), title)) {
      return fail(
        'SESSION_INPUT_INVALID',
        `The name of an artifact never changes: this one is "${String(existing.title)}". Leave title out, or publish a new artifact without artifactId.`,
      );
    }

    if (existing.type !== type) {
      return fail(
        'SESSION_INPUT_INVALID',
        `The type of an artifact never changes: this one is ${String(existing.type)}.`,
      );
    }

    return existing;
  }

  return {
    /**
     * Runs in the caller's transaction, after it checked that the Turn still runs. `changed`:
     * whether the list of the Session is another one now.
     */
    publish(
      context: { sessionId: string; turnId: string; provider: string; model?: string },
      publication: ArtifactPublication,
      content: PublishedContent,
      at: number,
    ): { artifact: ArtifactVersion; changed: boolean } {
      if (![content.digest, content.stylesDigest ?? content.digest].every((d) => DIGEST.test(d))) {
        fail('SESSION_INPUT_INVALID', 'Invalid artifact content.');
      }

      const { sessionId, turnId } = context;
      const existing = target(sessionId, publication);
      const styles =
        content.stylesDigest ?? (existing?.styles as string | null | undefined) ?? null;
      const credit = content.credit ? JSON.stringify(content.credit) : null;
      const pictures = content.pictures?.length ? JSON.stringify(content.pictures) : null;
      // The same content again, for example after a lost answer: nothing new to publish.
      if (
        existing?.type === publication.type &&
        existing.digest === content.digest &&
        existing.styles === styles &&
        existing.pictures === pictures
      ) {
        return {
          artifact: versionOf(existing),
          changed: refer(sessionId, String(existing.id)),
        };
      }

      if (existing && publication.artifactId === undefined) {
        fail(
          'SESSION_INPUT_INVALID',
          `The name "${String(existing.title)}" is already used by artifact ${String(existing.id)}, version ${String(existing.version)}. To correct that one, pass its id as artifactId; for something else, choose another name.`,
        );
      }

      const published = get(
        'SELECT count(*) AS n FROM artifact_versions WHERE turn=? AND (credit IS NULL)=?',
        turnId,
        credit === null ? 1 : 0,
      );
      const [most, what] = credit
        ? [ArtifactLimits.photosPerTurn, 'photographs']
        : [ArtifactLimits.publicationsPerTurn, 'publications'];
      if (Number(published?.n) >= most) {
        fail(
          'SESSION_PAYLOAD_TOO_LARGE',
          `At most ${String(most)} ${what} are possible in one Turn.`,
        );
      }

      const artifactId = existing ? String(existing.id) : randomUUID();
      if (!existing) {
        run(
          'INSERT INTO artifacts VALUES(?1,?2,?3,(SELECT spec FROM session_associations WHERE session=?4),?5)',
          artifactId,
          publication.type,
          publication.title!,
          sessionId,
          at,
        );
      }

      run(
        'INSERT INTO artifact_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        artifactId,
        Number(existing?.version ?? 0) + 1,
        content.digest,
        content.bytes,
        content.mediaType,
        sessionId,
        turnId,
        context.provider,
        context.model ?? null,
        at,
        styles,
        credit,
        pictures,
      );
      refer(sessionId, artifactId);

      return { artifact: versionOf(readable(sessionId, 'agent', artifactId)!), changed: true };
    },
    /**
     * Records what an answer shows and returns what the Session did not show before. An address of
     * an artifact the agent may not read, or of a version that does not exist, grants nothing.
     */
    referTo(this: void, sessionId: string, text: string): string[] {
      return referencedArtifacts(text).flatMap(({ artifactId, version }) => {
        const latest = readable(sessionId, 'agent', artifactId);

        return latest && version <= Number(latest.version) && refer(sessionId, artifactId)
          ? [artifactId]
          : [];
      });
    },
    /** By the time of their latest version, newest first. */
    list(sessionId: string, reader: ArtifactReader): ListedArtifact[] {
      return all(
        `SELECT ${VERSION_COLUMNS},
          (SELECT session FROM artifact_versions WHERE artifact=a.id AND version=1) AS source
        FROM artifacts a ${LATEST} WHERE ${READABLE[reader]} ORDER BY v.created DESC,a.rowid DESC LIMIT ${String(ArtifactLimits.listed)}`,
        sessionId,
      ).map((row) => ({
        ...versionOf(row),
        sourceSessionId: String(row.source),
        sessions: sessionsOf(String(row.id)),
      }));
    },
    read(
      sessionId: string,
      reader: ArtifactReader,
      artifactId: string,
      version?: number,
    ): StoredArtifactVersion {
      const latest = readable(sessionId, reader, artifactId) ?? missing();
      const row =
        version === undefined
          ? latest
          : (get(
              `SELECT ${VERSION_COLUMNS} FROM artifacts a JOIN artifact_versions v ON v.artifact=a.id WHERE a.id=? AND v.version=?`,
              artifactId,
              version,
            ) ?? missing());

      return {
        artifact: versionOf(row),
        sourceSessionId: String(row.publisher),
        digest: String(row.digest),
        ...(row.styles != null ? { stylesDigest: String(row.styles) } : {}),
        pictures: row.pictures != null ? (JSON.parse(String(row.pictures)) as ShownPicture[]) : [],
        versions: all(
          'SELECT version,created FROM artifact_versions WHERE artifact=? ORDER BY version DESC',
          artifactId,
        ).map((entry) => ({
          version: Number(entry.version),
          createdAt: new Date(Number(entry.created)).toISOString(),
        })),
      };
    },
    /** The content files that must stay. */
    digests(): string[] {
      return all(
        `SELECT digest FROM artifact_versions
        UNION SELECT styles FROM artifact_versions WHERE styles IS NOT NULL
        UNION SELECT json_extract(p.value,'$.digest') FROM artifact_versions v,json_each(v.pictures) p WHERE v.pictures IS NOT NULL`,
      ).map((row) => String(row.digest));
    },
  };
}

/** Removes what no Session refers to any more; the content files follow in the next sweep. */
export function removeUnreferencedArtifacts({ run }: Pick<StoreDatabase, 'run'>): void {
  run(
    'DELETE FROM artifact_versions WHERE artifact NOT IN (SELECT artifact FROM artifact_references)',
  );
  run('DELETE FROM artifacts WHERE id NOT IN (SELECT artifact FROM artifact_references)');
}
