import {
  ARTIFACT_HAND_OVER_FORM,
  ArtifactLimits,
  artifactAddress,
  namesArtifactHandOver,
  parseArtifactHandOver,
  type ArtifactCredit,
  type ArtifactHandOver,
  type ArtifactMediaType,
  type ArtifactType,
} from '@nevo/specflow-contracts/sessions';
import { WorkflowError, type FinishDocument, type RegisteredFiles } from '@nevo/specflow-engine';

import { pageWithPictures, sourcesBeside } from './page-with-pictures';
import { SessionError } from '../../sessions/errors';

/** One artifact version as a finish hands it over. */
export interface HandedOverVersion {
  readonly type: ArtifactType;
  readonly title: string;
  readonly mediaType: ArtifactMediaType;
  /** Who made a photograph of a photo service. */
  readonly credit?: ArtifactCredit;
  /** The Session that published this version. */
  readonly sourceSessionId: string;
  readonly content: Buffer;
  /** The style file of `html`. */
  readonly styles?: Buffer;
  /** What an `html` version shows as `artifact:<id>`. */
  readonly pictures?: readonly HandedOverPicture[];
}
export interface HandedOverPicture {
  /** As the page writes it. */
  readonly reference: string;
  readonly artifactId: string;
  readonly version: number;
  readonly title: string;
  readonly mediaType: ArtifactMediaType;
  readonly data: Buffer;
  readonly credit?: ArtifactCredit;
}

/** The artifacts the agent of a Session may use; the artifacts feature implements it. */
export interface HandedOverArtifacts {
  /** Refuses with `SESSION_RESOURCE_NOT_FOUND` what the Session's agent may not read. */
  version(sessionId: string, artifactId: string, version: number): Promise<HandedOverVersion>;
}

/** The Specification or Task the documents go to. */
export interface HandOverTarget {
  /** The folder of a Task has no folders in it: files stand beside their page, named after it. */
  readonly toTask: boolean;
  /** The documents that are there now. */
  readonly files?: () => Promise<RegisteredFiles>;
  /** The HTML of the pages of the same finish by their paths. */
  readonly pages?: ReadonlyMap<string, string>;
}

/** A document a finish hands over, with the artifact version it is made from. */
export interface HandedOver {
  readonly document: FinishDocument;
  readonly artifact: { readonly title: string; readonly version: number };
}

const KIND_NAMES: Readonly<Record<ArtifactType, string>> = {
  html: 'An HTML artifact',
  markdown: 'A Markdown artifact',
  mermaid: 'A Mermaid artifact',
  image: 'This image',
};
const IMAGE_EXTENSIONS: Readonly<Partial<Record<ArtifactMediaType, readonly string[]>>> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'image/svg+xml': ['.svg'],
};

/**
 * The documents a finish names among its `references`, read for the Session of the Turn. Any other
 * reference is text the step's result keeps, except a hand-over with a mistake in it, which is
 * refused. Nothing is written here, and every refusal says so.
 */
export async function handedOverDocuments(
  artifacts: HandedOverArtifacts | undefined,
  sessionId: string,
  references: readonly string[],
  target: HandOverTarget = { toTask: false },
): Promise<HandedOver[]> {
  const named = references.flatMap((reference) => {
    const handOver = parseArtifactHandOver(reference);
    if (!handOver && namesArtifactHandOver(reference)) {
      refuse(
        `\`${reference}\` does not hand an artifact over. Write \`${ARTIFACT_HAND_OVER_FORM}\`: the id and the version number as \`list_artifacts\` shows them, the path relative to the folder of the Specification or Task, and a document type of the project.`,
      );
    }

    return handOver ? [{ reference, ...handOver }] : [];
  });
  if (named.length === 0) {
    return [];
  }

  if (!artifacts) {
    throw new Error('This Runtime has no artifacts to hand over.');
  }

  assertBounds(named);
  const read: { readonly named: (typeof named)[number]; readonly artifact: HandedOverVersion }[] =
    [];
  for (const each of named) {
    const artifact = await versionOf(artifacts, sessionId, each);
    assertExtension(artifact, each.path);
    read.push({ named: each, artifact });
  }

  const pages = new Map(
    read.flatMap(({ named: { path }, artifact: { type, content } }) =>
      type === 'html' ? [[path, content.toString('utf8')] as const] : [],
    ),
  );
  const documents: HandedOver[] = [];
  for (const { named: each, artifact } of read) {
    const { reference, artifactId, version, path, type } = each;
    const origin = {
      ref: artifactAddress(artifactId, version),
      sessionId: artifact.sourceSessionId,
    };
    const { content, files, uses } =
      artifact.type === 'html'
        ? await pageWithPictures(artifact, path, { ...target, pages })
        : {
            content: fileOf(artifact),
            files:
              artifact.type === 'image'
                ? await sourcesBeside(path, artifact.credit, target)
                : undefined,
            uses: undefined,
          };
    documents.push({
      document: {
        reference,
        path,
        ...(type !== undefined ? { type } : {}),
        content,
        origin,
        // Also without any, so those of an earlier hand-over go.
        ...(files
          ? {
              files: files.map(({ ref = origin.ref, ...file }) => ({
                ...file,
                origin: { ...origin, ref },
              })),
            }
          : {}),
        ...(uses?.length ? { uses } : {}),
      },
      artifact: { title: artifact.title, version },
    });
  }

  return documents;
}

function refuse(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', `${message} Nothing was written.`);
}

function assertBounds(named: readonly ArtifactHandOver[]): void {
  if (named.length > ArtifactLimits.handedOver) {
    refuse(`One finish hands over at most ${String(ArtifactLimits.handedOver)} artifacts.`);
  }

  const paths = new Set<string>();
  for (const { path } of named) {
    if (paths.has(path)) {
      refuse(`\`${path}\` is named twice; one artifact becomes one file.`);
    }

    paths.add(path);
  }
}

async function versionOf(
  artifacts: HandedOverArtifacts,
  sessionId: string,
  { artifactId, version }: Pick<ArtifactHandOver, 'artifactId' | 'version'>,
): Promise<HandedOverVersion> {
  try {
    return await artifacts.version(sessionId, artifactId, version);
  } catch (error) {
    if (error instanceof SessionError && error.code === 'SESSION_RESOURCE_NOT_FOUND') {
      refuse(
        `There is no artifact \`${artifactId}\` version \`${String(version)}\` in this conversation or its Specification. \`list_artifacts\` shows them.`,
      );
    }

    throw error;
  }
}

function extensionsOf({ type, mediaType }: HandedOverVersion): readonly string[] {
  switch (type) {
    case 'html':
      return ['.html'];
    case 'markdown':
    case 'mermaid':
      return ['.md'];
    case 'image':
      return IMAGE_EXTENSIONS[mediaType] ?? [];
    default: {
      const exhaustive: never = type;

      return exhaustive;
    }
  }
}

function assertExtension(artifact: HandedOverVersion, path: string): void {
  const extensions = extensionsOf(artifact);
  if (!extensions.some((extension) => path.toLowerCase().endsWith(extension))) {
    refuse(
      `${KIND_NAMES[artifact.type]} becomes a file that ends with ${extensions.map((extension) => `\`${extension}\``).join(' or ')}, not \`${path}\`.`,
    );
  }
}

/** The bytes of the file: a diagram becomes Markdown, as only that draws one in the project. */
function fileOf({ type, content }: HandedOverVersion): Buffer {
  switch (type) {
    case 'mermaid':
      return fenced(content.toString('utf8'));
    case 'html':
    case 'markdown':
    case 'image':
      return content;
    default: {
      const exhaustive: never = type;

      return exhaustive;
    }
  }
}

function fenced(source: string): Buffer {
  const longest = Math.max(2, ...[...source.matchAll(/`+/gu)].map(([run]) => run.length));
  const fence = '`'.repeat(longest + 1);

  return Buffer.from(`${fence}mermaid\n${source.replace(/\n+$/u, '')}\n${fence}\n`);
}
