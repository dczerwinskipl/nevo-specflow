import { Value } from 'typebox/value';
import {
  ArtifactLimits,
  FetchImageSchema,
  PublishArtifactSchema,
  ReadArtifactSchema,
  ViewArtifactSchema,
  type ArtifactMediaType,
  type ArtifactType,
  type FetchImage,
  type PublishArtifact,
  type ReadArtifact,
  type ViewArtifact,
} from '@nevo/specflow-contracts/sessions';
import { redactAgentCapabilityShapes } from '@nevo/specflow-contracts/runtime';

import { SessionError } from '../sessions';
import { readWorkspaceFileRaw } from '../workspaces';

/** Checked content of a publication, ready to be stored. */
export interface PublicationContent {
  readonly data: Buffer;
  readonly mediaType: ArtifactMediaType;
  /** The style file of `html`, when the publication names one. */
  readonly styles?: Buffer;
}

const TEXT_MEDIA_TYPES = {
  html: 'text/html',
  mermaid: 'text/vnd.mermaid',
  markdown: 'text/markdown',
} as const satisfies Partial<Record<ArtifactType, ArtifactMediaType>>;

function refuse(message: string): never {
  throw new SessionError('SESSION_INPUT_INVALID', message);
}

function tooLarge(what: string, limit: string): never {
  throw new SessionError('SESSION_PAYLOAD_TOO_LARGE', `${what} may have at most ${limit}.`);
}

function problem(
  schema:
    | typeof PublishArtifactSchema
    | typeof ReadArtifactSchema
    | typeof ViewArtifactSchema
    | typeof FetchImageSchema,
  input: unknown,
) {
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

  if (trimmed.styles !== undefined && trimmed.type !== 'html') {
    refuse('Only html takes styles.');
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

export function parseView(input: unknown): ViewArtifact {
  if (!Value.Check(ViewArtifactSchema, input)) {
    return refuse(problem(ViewArtifactSchema, input));
  }

  if (input.part !== undefined && input.area === 'screen') {
    refuse('Only area "page" has parts.');
  }

  return input;
}

/** What an agent asks of the photo services: a search, or one photograph of a search. */
export type PhotoRequest =
  | (Pick<FetchImage, 'orientation' | 'color'> & { readonly query: string; readonly page: number })
  | { readonly photo: string; readonly width: number };

export function parseFetchImage(input: unknown): PhotoRequest {
  if (!Value.Check(FetchImageSchema, input)) {
    return refuse(problem(FetchImageSchema, input));
  }

  const { query, photo, orientation, color, page, width } = input;
  if (photo !== undefined) {
    return [query, orientation, color, page].some((value) => value !== undefined)
      ? refuse('photo goes only with width. Search with query in a call of its own.')
      : { photo, width: width ?? ArtifactLimits.photoWidth.default };
  }

  const words = (query ?? '').replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim();
  if (!words) {
    return refuse('Give exactly one of query and photo.');
  }

  if (width !== undefined) {
    refuse('width goes only with photo.');
  }

  // It leaves the workstation: neither a capability nor the address of anything goes with it.
  assertNoCapability(words);

  return {
    query: words,
    page: page ?? 1,
    ...(orientation === undefined ? {} : { orientation }),
    ...(color === undefined ? {} : { color }),
  };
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
    tooLarge('HTML, a style file, Mermaid, Markdown and SVG', '256 KiB');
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

/**
 * Tells an agent that reaches for a CDN why its page would not work. It protects nothing: the headers
 * of the content do. A tag is searched only up to the next one, so the time stays linear.
 */
function assertSelfContained(html: string): void {
  if (/<script\b[^<>]*\ssrc\s*=/iu.test(html)) {
    refuse(
      'A script cannot be loaded by address: there is no network. Put its code into the HTML.',
    );
  }

  if (/<link\b[^<>]*\srel\s*=\s*["']?[^"'<>]{0,40}\bstylesheet\b/iu.test(html)) {
    refuse(
      'A style sheet cannot be loaded by address: there is no network. Put it into a <style> element, or pass a file of the checkout as styles.',
    );
  }
}

async function stylesOf(path: string, workspace: string | undefined): Promise<Buffer> {
  if (!path.trim().toLowerCase().endsWith('.css')) {
    refuse('styles must be the path of a .css file.');
  }

  const { data } = await fileOf(path, workspace, ', or publish without styles');
  if (/<\/style/iu.test(textOf(data))) {
    refuse('The style file must not contain "</style".');
  }

  return data;
}

async function fileOf(path: string, workspace: string | undefined, orElse = '') {
  if (workspace === undefined) {
    return refuse('This Turn has no checkout, so nothing can be published from a path.');
  }

  const file = await readWorkspaceFileRaw(workspace, path);
  if (file.ok) {
    return file;
  }

  if (file.reason === 'not-found') {
    refuse(
      `This file cannot be published. ${file.message} If it is a build output, build it first${orElse}.`,
    );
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
    const text = textOf(data);
    if (publication.type === 'html') {
      assertSelfContained(text);
    }

    return {
      data,
      mediaType: TEXT_MEDIA_TYPES[publication.type],
      ...(publication.styles !== undefined
        ? { styles: await stylesOf(publication.styles, workspace) }
        : {}),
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
