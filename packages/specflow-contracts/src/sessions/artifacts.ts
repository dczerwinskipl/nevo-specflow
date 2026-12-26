import { Type, type Static } from 'typebox';
import { CATALOGUE_ID_PATTERN } from '../documents/vocabulary';
import { SessionIdSchema, SessionInfoSchema, SessionUuidSchema } from './model';

const closed = { additionalProperties: false } as const;

/** Bounds of what an agent publishes. A refusal names the limit it hit. */
export const ArtifactLimits = {
  /** HTML, a style file, Mermaid, Markdown and SVG, each. */
  textBytes: 256 * 1024,
  /** PNG, JPEG, GIF and WebP. */
  imageBytes: 10 * 1024 * 1024,
  publicationsPerTurn: 20,
  /** The most artifacts a list answers. */
  listed: 200,
  titleLength: 120,
  /** Artifacts one finish hands over as documents. */
  handedOver: 10,
  /** The width an agent may look at an artifact in, in CSS pixels. */
  viewWidth: { minimum: 320, maximum: 1920, default: 1440 },
  /** The height of the window; without it that of a usual computer or phone, by the width. */
  viewHeight: { minimum: 320, maximum: 1600 },
  /** What an agent may do in the page before the picture. */
  viewSteps: 10,
  /** Different artifacts one HTML version shows as `artifact:<id>`. */
  picturesPerPage: 40,
  /** All of them together, each as often as the page names it. */
  pictureBytes: 16 * 1024 * 1024,
  /** The width a photograph is fetched in, in pixels. */
  photoWidth: { minimum: 320, maximum: 1920, default: 1600 },
  photoSearchesPerTurn: 30,
  /** Photographs do not count as publications of the Turn. */
  photosPerTurn: 30,
} as const;

export const ArtifactTypeSchema = Type.Union([
  Type.Literal('html'),
  Type.Literal('image'),
  Type.Literal('mermaid'),
  Type.Literal('markdown'),
]);
export const ArtifactMediaTypeSchema = Type.Union([
  Type.Literal('image/png'),
  Type.Literal('image/jpeg'),
  Type.Literal('image/gif'),
  Type.Literal('image/webp'),
  Type.Literal('image/svg+xml'),
  Type.Literal('text/html'),
  Type.Literal('text/vnd.mermaid'),
  Type.Literal('text/markdown'),
]);
export const ArtifactIdSchema = SessionUuidSchema;
export const ArtifactVersionNumberSchema = Type.Integer({ minimum: 1, maximum: 1_000_000 });
/** One line without outer spaces: it is the text of the reference in an answer. */
export const ArtifactTitleSchema = Type.String({
  minLength: 1,
  maxLength: ArtifactLimits.titleLength,
});

/** What an agent sends to publish: the Runtime alone fills the author and the context. */
export const PublishArtifactSchema = Type.Object(
  {
    type: ArtifactTypeSchema,
    /** Required for a new artifact; with `artifactId` left out, or equal to the artifact's own. */
    title: Type.Optional(ArtifactTitleSchema),
    /** Exactly one of `content` and `path`. */
    content: Type.Optional(Type.String({ minLength: 1 })),
    /** A file of the Turn's checkout. */
    path: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
    /** A `.css` file of the Turn's checkout, only with `html`; the next version keeps it. */
    styles: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
    /** Publishes the next version of this artifact. */
    artifactId: Type.Optional(ArtifactIdSchema),
  },
  closed,
);
export const ReadArtifactSchema = Type.Object(
  {
    id: ArtifactIdSchema,
    version: Type.Optional(ArtifactVersionNumberSchema),
    /** The byte of a long text to read from; the start without it. */
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  closed,
);

/** Which one is meant when several have the same name, from 1 in the order of the page. */
const nth = Type.Optional(Type.Integer({ minimum: 1, maximum: 1_000 }));

/** Either a click on the control with this name, or a value for the field with this label. */
export const ArtifactViewStepSchema = Type.Union([
  Type.Object({ click: Type.String({ minLength: 1, maxLength: 200 }), nth }, closed),
  Type.Object(
    {
      fill: Type.String({ minLength: 1, maxLength: 200 }),
      value: Type.String({ maxLength: 2_000 }),
      nth,
    },
    closed,
  ),
]);
/** What an agent sends to look at an artifact as the user sees it. */
export const ViewArtifactSchema = Type.Object(
  {
    id: ArtifactIdSchema,
    version: Type.Optional(ArtifactVersionNumberSchema),
    width: Type.Optional(
      Type.Integer({
        minimum: ArtifactLimits.viewWidth.minimum,
        maximum: ArtifactLimits.viewWidth.maximum,
      }),
    ),
    height: Type.Optional(
      Type.Integer({
        minimum: ArtifactLimits.viewHeight.minimum,
        maximum: ArtifactLimits.viewHeight.maximum,
      }),
    ),
    theme: Type.Optional(Type.Union([Type.Literal('light'), Type.Literal('dark')])),
    /** `page`: from the top to the end; `screen`: what one window shows. */
    area: Type.Optional(Type.Union([Type.Literal('page'), Type.Literal('screen')])),
    steps: Type.Optional(
      Type.Array(ArtifactViewStepSchema, { maxItems: ArtifactLimits.viewSteps }),
    ),
    /** The part of a long page to begin with, from 1. */
    part: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  },
  closed,
);

/**
 * What an agent sends for photographs: a search with `query`, or one photograph with `photo`, the id
 * a search answered. It never names an address.
 */
export const FetchImageSchema = Type.Object(
  {
    query: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    orientation: Type.Optional(
      Type.Union([Type.Literal('landscape'), Type.Literal('portrait'), Type.Literal('square')]),
    ),
    /** A name such as `green`, or a hex value. */
    color: Type.Optional(Type.String({ pattern: '^(?:[a-z]{3,20}|#?[0-9a-fA-F]{6})$' })),
    page: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    photo: Type.Optional(Type.String({ pattern: '^(?:pixabay|commons):[1-9][0-9]{0,14}$' })),
    width: Type.Optional(
      Type.Integer({
        minimum: ArtifactLimits.photoWidth.minimum,
        maximum: ArtifactLimits.photoWidth.maximum,
      }),
    ),
  },
  closed,
);

/** Where a photograph comes from and who made it. Every photograph the Runtime fetched has it. */
export const ArtifactCreditSchema = Type.Object(
  {
    /** The name of the photo service. */
    source: Type.String({ minLength: 1, maxLength: 60 }),
    /** The page of the photograph there. */
    page: Type.String({ pattern: '^https://', maxLength: 2048 }),
    author: Type.String({ minLength: 1, maxLength: 200 }),
    licence: Type.String({ minLength: 1, maxLength: 100 }),
    licencePage: Type.Optional(Type.String({ pattern: '^https?://', maxLength: 2048 })),
  },
  closed,
);

/** One immutable version, without its content. */
export const ArtifactVersionSchema = Type.Object(
  {
    artifactId: ArtifactIdSchema,
    type: ArtifactTypeSchema,
    title: ArtifactTitleSchema,
    version: ArtifactVersionNumberSchema,
    mediaType: ArtifactMediaTypeSchema,
    bytes: Type.Integer({ minimum: 0 }),
    createdAt: Type.String(),
    /** Only of a photograph from a photo service. */
    credit: Type.Optional(ArtifactCreditSchema),
  },
  closed,
);

/** An artifact of a Session by its latest version. */
export const SessionArtifactSchema = Type.Object(
  {
    ...ArtifactVersionSchema.properties,
    /** The Session that published it first: only another one the caller may view. */
    sourceSession: Type.Optional(
      Type.Object(
        { sessionId: SessionIdSchema, title: Type.Optional(SessionInfoSchema.properties.title) },
        closed,
      ),
    ),
    /**
     * The other Sessions that refer to it, so it stays when this one is deleted. `count` includes
     * those the caller may not view; `title` is of one the caller may view, absent when there is
     * none or it has no title.
     */
    otherSessions: Type.Object(
      {
        count: Type.Integer({ minimum: 0 }),
        title: Type.Optional(SessionInfoSchema.properties.title),
      },
      closed,
    ),
  },
  closed,
);
/**
 * `200` of `GET /api/sessions/:sessionId/artifacts`: what the Session published or shows, by the
 * time of the latest version, newest first.
 */
export const SessionArtifactListSchema = Type.Object(
  { items: Type.Array(SessionArtifactSchema, { maxItems: ArtifactLimits.listed }) },
  closed,
);
/**
 * `200` of `GET /api/sessions/:sessionId/artifacts/:artifactId/versions/:version`. The bytes of an
 * image and the document of `html`, for a frame only, are at `.../versions/:version/content`; the
 * file a person downloads of `html` is at `.../versions/:version/export`.
 */
export const SessionArtifactVersionReadSchema = Type.Object(
  {
    artifact: ArtifactVersionSchema,
    /** Every version, newest first. */
    versions: Type.Array(
      Type.Object({ version: ArtifactVersionNumberSchema, createdAt: Type.String() }, closed),
      { minItems: 1 },
    ),
    /** The content of `mermaid` and `markdown`; absent for an image and for `html`. */
    text: Type.Optional(Type.String()),
  },
  closed,
);

export type ArtifactType = Static<typeof ArtifactTypeSchema>;
export type ArtifactMediaType = Static<typeof ArtifactMediaTypeSchema>;
export type PublishArtifact = Static<typeof PublishArtifactSchema>;
export type ReadArtifact = Static<typeof ReadArtifactSchema>;
export type ArtifactViewStep = Static<typeof ArtifactViewStepSchema>;
export type ViewArtifact = Static<typeof ViewArtifactSchema>;
export type FetchImage = Static<typeof FetchImageSchema>;
export type ArtifactCredit = Static<typeof ArtifactCreditSchema>;
export type ArtifactVersion = Static<typeof ArtifactVersionSchema>;
export type SessionArtifact = Static<typeof SessionArtifactSchema>;
export type SessionArtifactList = Static<typeof SessionArtifactListSchema>;
export type SessionArtifactVersionRead = Static<typeof SessionArtifactVersionReadSchema>;

const VERSION = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@([1-9][0-9]{0,6})';
const ADDRESS = `artifact:${VERSION}`;
/** The longest address, so a scan of text that arrives in pieces knows how far to look back. */
export const ARTIFACT_ADDRESS_MAX_LENGTH = 'artifact:'.length + 36 + '@'.length + 7;

/** The address of one version in an answer: `artifact:<id>@<version>`. */
export function artifactAddress(artifactId: string, version: number): string {
  return `artifact:${artifactId}@${String(version)}`;
}

export interface ArtifactAddress {
  readonly artifactId: string;
  readonly version: number;
}
const addressOf = (match: RegExpExecArray): ArtifactAddress => ({
  artifactId: match[1]!,
  version: Number(match[2]),
});

/** The version an address names, or `undefined` for any other text. */
export function parseArtifactAddress(address: string): ArtifactAddress | undefined {
  const match = new RegExp(`^${ADDRESS}$`).exec(address);

  return match ? addressOf(match) : undefined;
}

/** An artifact an agent hands over as a document of its step's subject, as `--artifact` names it. */
export interface ArtifactHandOver extends ArtifactAddress {
  /** Relative to the folder of the Specification or Task. */
  readonly path: string;
  /** The document type; left out for a document that is already registered. */
  readonly type?: string;
}
/** The form of a hand-over, for the messages about a malformed one. */
export const ARTIFACT_HAND_OVER_FORM = '<artifact-id>@<version>=<path>[:<type>]';
const HAND_OVER = new RegExp(
  `^(?:artifact:)?${VERSION}=([^:\\s](?:[^:]*[^:\\s])?)(?::(${CATALOGUE_ID_PATTERN.slice(1, -1)}))?$`,
);

/**
 * An artifact id that stands by itself (not a part of a URL or a path), with `=` right behind it or
 * behind its version, whatever the version says.
 */
const ID_THEN_EQUALS =
  /(?<=^|[\s([<"'`]|artifact:)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\s*@[^\s=]*)?\s*=/iu;
/** A reference that starts as a hand-over does, whatever stands in place of the id. */
const VERSION_THEN_EQUALS = /^[^\s/=]+@\d+\s*=/u;

/**
 * Whether a reference is meant to hand an artifact over: it names an artifact, also by a damaged id,
 * and says `=`. One that {@link parseArtifactHandOver} does not read is a mistake to refuse, never a
 * plain reference: the agent would believe that its artifact was handed over.
 */
export function namesArtifactHandOver(reference: string): boolean {
  return ID_THEN_EQUALS.test(reference) || VERSION_THEN_EQUALS.test(reference);
}

/**
 * What `workflow finish --artifact` hands over: `[artifact:]<id>@<version>=<path>[:<type>]` (a
 * document path never has a `:`). `undefined` for any other text: plain text of the step's result, as
 * an address without a path is, unless {@link namesArtifactHandOver} recognises it.
 */
export function parseArtifactHandOver(reference: string): ArtifactHandOver | undefined {
  const match = HAND_OVER.exec(reference);
  if (!match) {
    return undefined;
  }

  return {
    ...addressOf(match),
    path: match[3]!,
    ...(match[4] !== undefined ? { type: match[4] } : {}),
  };
}

/** The versions whose addresses occur in `text`, in their order. */
export function referencedArtifacts(text: string): readonly ArtifactAddress[] {
  return [...text.matchAll(new RegExp(ADDRESS, 'g'))].map(addressOf);
}

/** The reference an answer carries on a line of its own to show the version. */
export function artifactReference(
  artifact: Pick<ArtifactVersion, 'artifactId' | 'title' | 'version'>,
): string {
  const title = artifact.title.replace(/[\\[\]]/g, String.raw`\$&`);

  return `![${title}](${artifactAddress(artifact.artifactId, artifact.version)})`;
}
