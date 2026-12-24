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

const comment = /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/u;

/** What a reader sees of a node: its text, code and HTML as written, an image by its alternative text. */
function visibleTextOf({ type, value, alt, children = [] }: Node): string {
  if (type === 'html' && comment.test(value ?? '')) {
    return '';
  }

  const cells = type === 'table' || type === 'tableRow';

  return value ?? alt ?? children.map(visibleTextOf).join(cells ? ' ' : '');
}

/** The first node of these types with something to read, at any depth. */
function firstOf(types: readonly string[], node: Node): Node | undefined {
  if (types.includes(node.type)) {
    return visibleTextOf(node).trim() ? node : undefined;
  }

  for (const child of node.children ?? []) {
    const found = firstOf(types, child);
    if (found) {
      return found;
    }
  }

  return undefined;
}

/** Text as one line of Markdown that shows exactly its characters. */
const literal = (text: string) =>
  text
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[!-/:-@[-`{-~]/gu, '\\$&');

/**
 * The start of a Markdown text for a compact row, as one line of inline Markdown: its first paragraph
 * or heading, or HTML as it is written, because the app shows it so. A code block, a table or an image
 * takes a height that no line clamp cuts: a code block or a table gives its text, and only when there is
 * nothing else to read. Empty only for a source without words.
 */
export function briefTextOf(source: string): string {
  const tree = markdown.parse(source) as Node;
  const node = firstOf(['paragraph', 'heading', 'html'], tree) ?? firstOf(['code', 'table'], tree);
  const start = node?.children?.[0]?.position?.start.offset;
  const end = node?.children?.at(-1)?.position?.end.offset;
  if (!node || node.type === 'table' || start === undefined || end === undefined) {
    return node ? literal(visibleTextOf(node)) : '';
  }

  return (
    source
      .slice(start, end)
      // One line: without hard breaks and the quote marks of the next lines.
      .replace(/(?:\\|[ \t]+)?\r?\n[ \t>]*/gu, ' ')
      // The text of a heading or an item never starts a list or an HTML block of its own.
      .replace(/^(\d+)(?=[.)]\s)/u, '$1\\')
      .replace(/^(?=[-+*#>]\s|<\/?[a-z][\w-]*[\s/>])/iu, '\\')
  );
}
