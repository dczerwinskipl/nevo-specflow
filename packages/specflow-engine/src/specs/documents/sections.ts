import {
  markdownSectionEndLine,
  splitMarkdownSections,
} from '@nevo/ai-semantic-search/markdown-sections';

/**
 * Sections of a Markdown document, for references that name one section (`<document>#<section>`):
 * a Task context entry's `section` and `specs documents read <spec> <id>#<section>`. The outline is
 * the semantic search chunker's (`splitMarkdownSections`, the same ids as `docs get <id>#<section>`;
 * ADR 0012 lets the Engine import that pure entry), so a section id means the same thing everywhere.
 */

/** Separates a document id from a section in a reference (`architecture#policy-resolution`). */
export const SECTION_REFERENCE_SEPARATOR = '#';

/** At most this many candidate section ids are named when a section does not resolve. */
export const SECTION_CANDIDATES_MAX = 50;

/**
 * One section of a document with its subsections, by 1-based line of the whole file: from its
 * heading line (the first line, for the text before the first heading, `_top`) to its last line that
 * is not blank.
 */
export interface DocumentSectionRange {
  readonly id: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** A resolved section with its exact text (the file's bytes of those lines, line ends included). */
export interface DocumentSection extends DocumentSectionRange {
  readonly text: string;
}

/**
 * How a section reference resolved: `found`, or not, with the section ids it could mean (in
 * document order, at most {@link SECTION_CANDIDATES_MAX}): every section of the document for
 * `not-found`, the sections ending in the given slug for `ambiguous`.
 */
export type SectionResolution<T> =
  | { readonly kind: 'found'; readonly section: T }
  | { readonly kind: 'not-found' | 'ambiguous'; readonly candidates: readonly string[] };

/** A line break as the section splitter counts lines (`\r\n`, a lone `\r` or `\n`). */
const LINE_BREAK = /\r\n?|\n/gu;
/** A leading YAML frontmatter block, as the documentation reads it (`docs get`). */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;

/** The character offset where each line of `text` starts (index 0 is line 1). */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(LINE_BREAK)) {
    starts.push(match.index + match[0].length);
  }

  return starts;
}

/**
 * The sections of a document's text in document order. A leading frontmatter block (and the one
 * blank line after it) is not part of the outline, as for the project documentation, but line
 * numbers count the whole file.
 */
export function documentOutline(text: string): DocumentSectionRange[] {
  const frontmatter = FRONTMATTER.exec(text);
  const afterFrontmatter = frontmatter ? text.slice(frontmatter[0].length) : text;
  const body = frontmatter ? afterFrontmatter.replace(/^\r?\n/u, '') : text;
  const bodyLine = lineStarts(text.slice(0, text.length - body.length)).length;
  const lines = body.split(LINE_BREAK);
  const sections = splitMarkdownSections(body);

  return sections.map((section, index) => {
    let end = markdownSectionEndLine(sections, index, lines.length);
    while (end > section.startLine && lines[end - 1]!.trim() === '') {
      end -= 1;
    }

    return {
      id: section.id,
      startLine: bodyLine + section.startLine - 1,
      endLine: bodyLine + end - 1,
    };
  });
}

/** A section id's last slug without its `~<n>` repetition suffix. */
const leafOf = (id: string): string => id.slice(id.lastIndexOf('/') + 1).replace(/~\d+$/u, '');

/**
 * The one deterministic rule of a section reference: the section whose full id equals `ref`; else
 * the only section whose last slug (without `~<n>`) equals `ref`; none is `not-found`, several are
 * `ambiguous`.
 */
export function resolveSection<T extends { readonly id: string }>(
  sections: readonly T[],
  ref: string,
): SectionResolution<T> {
  const exact = sections.find((section) => section.id === ref);
  if (exact) {
    return { kind: 'found', section: exact };
  }

  const leaves = sections.filter((section) => leafOf(section.id) === ref);
  if (leaves.length === 1) {
    return { kind: 'found', section: leaves[0]! };
  }

  return {
    kind: leaves.length === 0 ? 'not-found' : 'ambiguous',
    candidates: (leaves.length === 0 ? sections : leaves)
      .slice(0, SECTION_CANDIDATES_MAX)
      .map((section) => section.id),
  };
}

/** {@link resolveSection} against a document's text, with the found section's exact text. */
export function resolveDocumentSection(
  text: string,
  ref: string,
): SectionResolution<DocumentSection> {
  const resolution = resolveSection(documentOutline(text), ref);
  if (resolution.kind !== 'found') {
    return resolution;
  }

  const starts = lineStarts(text);
  const { section } = resolution;

  return {
    kind: 'found',
    section: {
      ...section,
      text: text.slice(starts[section.startLine - 1], starts[section.endLine] ?? text.length),
    },
  };
}

/** Splits `<document>#<section>`; without a separator the whole document is meant. */
export function splitSectionReference(reference: string): {
  readonly document: string;
  readonly section?: string;
} {
  const at = reference.indexOf(SECTION_REFERENCE_SEPARATOR);

  return at === -1
    ? { document: reference }
    : { document: reference.slice(0, at), section: reference.slice(at + 1) };
}

/** The candidates of an unresolved section, for a message. */
export function describeSectionCandidates(candidates: readonly string[]): string {
  return candidates.length === 0 ? 'the document has no sections' : candidates.join(', ');
}
