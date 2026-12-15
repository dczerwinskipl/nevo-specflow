/**
 * The pure Markdown section outline of the chunker, on its own entry so a consumer that only needs
 * section ids and line ranges (the SpecFlow Engine's section references, ADR 0012) does not load the
 * embedding, index or search modules. The same algorithm as `chunkMarkdownUnit` and `docs get
 * <id>#<section>`; never a copy.
 */
export {
  PREAMBLE_SECTION_ID,
  markdownSectionEndLine,
  splitMarkdownSections,
  type MarkdownSection,
} from './chunking/markdown-chunker';
