import { Value } from 'typebox/value';
import {
  ArtifactLimits,
  PublishArtifactSchema,
  ReadArtifactSchema,
  type ArtifactMediaType,
  type PublishArtifact,
  type ReadArtifact,
} from '@nevo/specflow-contracts/sessions';
import { redactAgentCapabilityShapes } from '@nevo/specflow-contracts/runtime';

import { SessionError } from '../sessions';
import { readWorkspaceFileRaw } from '../workspaces';

/** Checked content of a publication, ready to be stored. */
export interface PublicationContent {
  readonly data: Buffer;
  readonly mediaType: ArtifactMediaType;
}

function refuse(message: string): never {
  throw new SessionError('SESSION_INPUT_INVALID', message);
}

function tooLarge(what: string, limit: string): never {
  throw new SessionError('SESSION_PAYLOAD_TOO_LARGE', `${what} may have at most ${limit}.`);
}

function problem(schema: typeof PublishArtifactSchema | typeof ReadArtifactSchema, input: unknown) {
  const [first] = Value.Errors(schema, input);

  return first
    ? `Invalid input${first.instancePath ? ` at ${first.instancePath}` : ''}: ${first.message}.`
    : 'Invalid input.';
}

/** The publication an agent asks for; its title is one line without outer spaces. */
export function parsePublication(input: unknown): PublishArtifact {
  const asked = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  if (asked.type === 'html' || asked.styles !== undefined) {
    refuse('HTML and styles cannot be published yet. Publish mermaid, markdown or an image.');
  }

  const trimmed = typeof asked.title === 'string' ? { ...asked, title: asked.title.trim() } : input;
  if (!Value.Check(PublishArtifactSchema, trimmed)) {
    return refuse(problem(PublishArtifactSchema, trimmed));
  }

  if (trimmed.title !== undefined && /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(trimmed.title)) {
    refuse('The title must be one line of text.');
  }

  if ((trimmed.content === undefined) === (trimmed.path === undefined)) {
    refuse('Give exactly one of content and path.');
  }

  if (trimmed.title !== undefined) {
    assertNoCapability(trimmed.title);
  }

  return trimmed;
}

export function parseRead(input: unknown): ReadArtifact {
  return Value.Check(ReadArtifactSchema, input)
    ? input
    : refuse(problem(ReadArtifactSchema, input));
}

function assertNoCapability(text: string): void {
  if (redactAgentCapabilityShapes(text) !== text) {
    refuse('The artifact contains an agent capability of SpecFlow. Remove it.');
  }
}

/** Where the XML declaration, comment or doctype at the start of `text` ends; -1 when it does not. */
function prologEnd(text: string): number {
  if (text.startsWith('<!--')) {
    const end = text.indexOf('-->', '<!--'.length);

    return end === -1 ? -1 : end + '-->'.length;
  }

  // A doctype may declare entities between brackets, as some drawing programs write it.
  const end = (/^<!DOCTYPE[^>[]*\[/iu.test(text) ? /\]\s*>/u : />/u).exec(text);

  return end ? end.index + end[0].length : -1;
}

/** Whether the first element is `<svg>`, after an XML declaration, comments and a doctype. */
function isSvg(text: string): boolean {
  let rest = text.replace(/^\uFEFF/u, '').trimStart();
  while (rest.startsWith('<?') || rest.startsWith('<!')) {
    const end = prologEnd(rest);
    if (end === -1) {
      return false;
    }

    rest = rest.slice(end).trimStart();
  }

  return /^<svg[\s/>]/u.test(rest);
}

function textOf(data: Buffer): string {
  if (data.length > ArtifactLimits.textBytes) {
    tooLarge('Mermaid, Markdown and SVG', '256 KiB');
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return refuse('The content must be UTF-8 text.');
  }

  if (!text.trim() || text.includes('\0')) {
    refuse('The content must be text and must not be empty.');
  }

  assertNoCapability(text);

  return text;
}

async function fileOf(path: string, workspace: string | undefined) {
  if (workspace === undefined) {
    return refuse('This Turn has no checkout, so nothing can be published from a path.');
  }

  const file = await readWorkspaceFileRaw(workspace, path);
  if (file.ok) {
    return file;
  }

  return file.reason === 'too-large'
    ? tooLarge('An image', '10 MiB and any other type 256 KiB')
    : refuse(`This file cannot be published. ${file.message}`);
}

/** Reads and checks what is published. A file is copied at once, under the workspace file rules. */
export async function publicationContent(
  publication: PublishArtifact,
  workspace: string | undefined,
): Promise<PublicationContent> {
  const file =
    publication.path === undefined ? undefined : await fileOf(publication.path, workspace);
  const data = file?.data ?? Buffer.from(publication.content ?? '', 'utf8');
  if (publication.type !== 'image') {
    textOf(data);

    return {
      data,
      mediaType: publication.type === 'mermaid' ? 'text/vnd.mermaid' : 'text/markdown',
    };
  }

  if (file?.isValidatedImage) {
    if (data.length > ArtifactLimits.imageBytes) {
      tooLarge('An image', '10 MiB');
    }

    return { data, mediaType: file.mediaType as ArtifactMediaType };
  }

  if (file && !file.name.toLowerCase().endsWith('.svg')) {
    refuse('This file is not a PNG, JPEG, GIF, WebP or SVG image, or its extension is wrong.');
  }

  if (!isSvg(textOf(data))) {
    refuse('This is not an SVG image. Publish a PNG, JPEG, GIF or WebP file with path.');
  }

  return { data, mediaType: 'image/svg+xml' };
}
