import { Type, type Static } from 'typebox';
import { SessionUuidSchema } from './model';

const closed = { additionalProperties: false } as const;

/** Bounds of what an agent publishes. A refusal names the limit it hit. */
export const ArtifactLimits = {
  /** Mermaid, Markdown and SVG. */
  textBytes: 256 * 1024,
  /** PNG, JPEG, GIF and WebP. */
  imageBytes: 10 * 1024 * 1024,
  publicationsPerTurn: 20,
  titleLength: 120,
} as const;

export const ArtifactTypeSchema = Type.Union([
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
    /** Publishes the next version of this artifact. */
    artifactId: Type.Optional(ArtifactIdSchema),
  },
  closed,
);
export const ReadArtifactSchema = Type.Object(
  { id: ArtifactIdSchema, version: Type.Optional(ArtifactVersionNumberSchema) },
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
  },
  closed,
);

export type ArtifactType = Static<typeof ArtifactTypeSchema>;
export type ArtifactMediaType = Static<typeof ArtifactMediaTypeSchema>;
export type PublishArtifact = Static<typeof PublishArtifactSchema>;
export type ReadArtifact = Static<typeof ReadArtifactSchema>;
export type ArtifactVersion = Static<typeof ArtifactVersionSchema>;

const ADDRESS =
  'artifact:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@([1-9][0-9]{0,6})';
/** The longest address, so a scan of text that arrives in pieces knows how far to look back. */
export const ARTIFACT_ADDRESS_MAX_LENGTH = 'artifact:'.length + 36 + '@'.length + 7;

/** The address of one version in an answer: `artifact:<id>@<version>`. */
export function artifactAddress(artifactId: string, version: number): string {
  return `artifact:${artifactId}@${String(version)}`;
}

/** The version an address names, or `undefined` for any other text. */
export function parseArtifactAddress(
  address: string,
): { readonly artifactId: string; readonly version: number } | undefined {
  const match = new RegExp(`^${ADDRESS}$`).exec(address);

  return match ? { artifactId: match[1]!, version: Number(match[2]) } : undefined;
}

/** The ids of the artifacts whose addresses occur in `text`, each once. */
export function referencedArtifacts(text: string): readonly string[] {
  return [...new Set([...text.matchAll(new RegExp(ADDRESS, 'g'))].map((match) => match[1]!))];
}

/** The reference an answer carries on a line of its own to show the version. */
export function artifactReference(
  artifact: Pick<ArtifactVersion, 'artifactId' | 'title' | 'version'>,
): string {
  const title = artifact.title.replace(/[\\[\]]/g, String.raw`\$&`);

  return `![${title}](${artifactAddress(artifact.artifactId, artifact.version)})`;
}
