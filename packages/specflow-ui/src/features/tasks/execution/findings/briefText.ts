import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

interface Node {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string | null;
  readonly children?: readonly Node[];
  readonly position?: {
    readonly start: { readonly offset?: number };
    readonly end: { readonly offset?: number };
  };
}

const markdown = unified().use(remarkParse).use(remarkGfm);

/** What a reader sees of a node: its text and code, and an image by its alternative text. */
const visibleTextOf = (node: Node): string =>
  node.type === 'html'
    ? ''
    : (node.value ?? node.alt ?? node.children?.map(visibleTextOf).join('') ?? '');

/** The first paragraph or heading with something to read, also inside a list or a quote. */
function firstTextIn(parent: Node): Node | undefined {
  for (const node of parent.children ?? []) {
    if (node.type === 'paragraph' || node.type === 'heading') {
      if (visibleTextOf(node).trim()) {
        return node;
      }
    } else if (node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote') {
      const found = firstTextIn(node);
      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

/**
 * The start of a Markdown text for a compact row, as one line of inline Markdown: its first paragraph
 * or heading. A code block, a table or an image takes a height that no line clamp cuts, so it is never
 * part of it; a text that is nothing but a code block gives that code as inline code. Empty when there
 * is nothing to read.
 */
export function briefTextOf(source: string): string {
  const tree = markdown.parse(source) as Node;
  const node = firstTextIn(tree);
  const start = node?.children?.[0]?.position?.start.offset;
  const end = node?.children?.at(-1)?.position?.end.offset;
  if (start !== undefined && end !== undefined) {
    return (
      source
        .slice(start, end)
        // One line: without hard breaks and the quote marks of the next lines.
        .replace(/(?:\\|[ \t]+)?\r?\n[ \t>]*/gu, ' ')
        // The text of a heading or an item never starts a list of its own.
        .replace(/^(\d+)(?=[.)]\s)/u, '$1\\')
        .replace(/^(?=[-+*#>]\s)/u, '\\')
    );
  }

  const code = tree.children?.find((child) => child.type === 'code')?.value;
  const line = code?.replace(/\s+/gu, ' ').trim();
  if (!line) {
    return '';
  }

  const ticks = '`'.repeat(Math.max(0, ...(line.match(/`+/gu) ?? []).map((run) => run.length)) + 1);

  return `${ticks} ${line} ${ticks}`;
}
