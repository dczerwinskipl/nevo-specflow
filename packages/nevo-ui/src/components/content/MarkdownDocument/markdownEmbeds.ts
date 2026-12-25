import type { ReactNode } from 'react';

export interface MarkdownDocumentImageProps {
  alt?: string;
  src?: string;
  title?: string;
}

export interface MarkdownDocumentEmbeds {
  /** Whether the product owns this image address. */
  owns: (src: string) => boolean;
  /** What an owned address shows as a block of its own. */
  render: (image: MarkdownDocumentImageProps) => ReactNode;
}

interface HtmlNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  position?: { start: { line: number } };
  children?: HtmlNode[];
}

const isElement = (node: HtmlNode | undefined, tagName: string) => node?.tagName === tagName;
const isBreak = (node: HtmlNode | undefined) =>
  isElement(node, 'br') || (node?.type === 'text' && !node.value?.trim());

/** Marks the owned images that stand alone on their line of a paragraph or a tight list item. */
function markEmbeds(line: HtmlNode[], owns: MarkdownDocumentEmbeds['owns']) {
  return line.map((node, at) => {
    const src = node.properties?.src;
    const before = line[at - 1];
    const after = line[at + 1];
    const alone =
      (!before || (before.type === 'text' && /\n\s*$/.test(before.value ?? ''))) &&
      (!after ||
        isElement(after, 'br') ||
        (after.type === 'text' && /^\s*\n/.test(after.value ?? '')));

    return isElement(node, 'img') && typeof src === 'string' && alone && owns(src)
      ? { ...node, properties: { ...node.properties, dataEmbed: true } }
      : node;
  });
}

/** The text before, between and after a paragraph's embeds as paragraphs, the embeds between them. */
function splitParagraph(paragraph: HtmlNode, children: HtmlNode[]): HtmlNode[] {
  const pieces: HtmlNode[] = [];
  let text: HtmlNode[] = [];
  const endText = () => {
    while (isBreak(text[0])) {
      text.shift();
    }

    while (isBreak(text.at(-1))) {
      text.pop();
    }

    const [first] = text;
    if (first) {
      const position = first.position && { start: { ...first.position.start } };
      // The text after an embed starts with the line break that ends the embed's line.
      if (position && first.type === 'text' && first.value?.startsWith('\n')) {
        position.start.line += 1;
      }

      pieces.push({ ...paragraph, position, children: text });
    }

    text = [];
  };

  for (const child of children) {
    if (child.properties?.dataEmbed) {
      endText();
      pieces.push(child);
    } else {
      text.push(child);
    }
  }

  endText();

  return pieces;
}

/**
 * Rehype step for `embeds`: an owned image alone on its line is marked with `dataEmbed` and taken
 * out of its paragraph, which cannot hold a block.
 */
export function rehypeEmbeds({ owns }: MarkdownDocumentEmbeds) {
  const walk = (node: HtmlNode) => {
    if (!node.children) {
      return;
    }

    const children = isElement(node, 'li') ? markEmbeds(node.children, owns) : node.children;
    node.children = children.flatMap((child) => {
      if (!isElement(child, 'p')) {
        walk(child);

        return child;
      }

      const line = markEmbeds(child.children ?? [], owns);

      return line.some((part) => part.properties?.dataEmbed) ? splitParagraph(child, line) : child;
    });
  };

  return walk;
}
