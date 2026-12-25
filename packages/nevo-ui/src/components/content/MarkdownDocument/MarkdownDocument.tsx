import { useMemo, type ReactNode } from 'react';
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type UrlTransform,
} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../../../lib';
import { Link } from '../../actions/Link';
import { Typography } from '../../foundations/Typography';
import { ScrollArea } from '../../layout/ScrollArea';
import { MarkdownDiagram } from './MarkdownDiagram';
import {
  rehypeEmbeds,
  type MarkdownDocumentEmbeds,
  type MarkdownDocumentImageProps,
} from './markdownEmbeds';

export interface MarkdownDocumentLinkProps {
  children: ReactNode;
  href?: string;
  title?: string;
}

export interface MarkdownDocumentProps {
  source: string;
  className?: string;
  labels?: Partial<MarkdownDocumentLabels>;
  /** Semantic offset when embedded below a view title; visual styles remain unchanged. */
  headingOffset?: 0 | 1 | 2 | 3 | 4 | 5;
  /**
   * Opt-in: the source's shallowest heading becomes the first level below `headingOffset` (a body
   * that starts at `##` under an h3 gets h4, not h5), so an embedded body never skips a level after
   * the heading it sits under. Off by default: other callers keep the source's levels.
   */
  relativeHeadings?: boolean;
  /**
   * Product-owned link/reference renderer. Return null/undefined to keep the shared default link,
   * which opens `href` in a new tab: a product that blocks a link MUST return a safe element (for
   * example inert text), not null.
   * Use it to turn workspace-relative references into contextual navigation without reimplementing
   * Markdown parsing or normal external-link styling.
   */
  renderLink?: (props: MarkdownDocumentLinkProps) => ReactNode;
  /**
   * Product-owned image renderer. When provided it fully owns image output: null/undefined renders
   * nothing (there is no fallback to the default `<img>`), so a product can block or defer an image.
   * Omit it to render the default `<img>`.
   */
  renderImage?: (props: MarkdownDocumentImageProps) => ReactNode;
  /**
   * Opt-in: images whose address the product owns (a protocol of its own) are shown by the product,
   * as a block. An owned image alone on its line is rendered by `embeds.render` outside any
   * paragraph; one inside a line of text, a heading or a table cell shows its alt text, else its
   * address. Any other address keeps the usual rules, and an owned address is never requested here.
   * Keep the object stable between renders: a new one mounts the embeds again.
   */
  embeds?: MarkdownDocumentEmbeds;
  /**
   * Opt-in source map: emits `data-source-line="<1-based start line>"` on top-level block elements
   * and on every list item, so a product can keep an edit/preview scroll position by source line
   * (find the last block whose top is at or above the viewport top). Off by default; the rendered
   * markup and classes are otherwise identical.
   */
  sourceLines?: boolean;
  /**
   * Opt-in: a fenced block whose language is `mermaid` is drawn as a diagram. Mermaid loads on the
   * first diagram only; while it draws, and when the source cannot be drawn, the ordinary code
   * block shows (with `labels.diagramFailed` beneath it on failure). A changed source (a live
   * preview while typing) is drawn only once it has been still for 500 ms; meanwhile the last good
   * drawing stays (zoom, pan and an open full screen kept), and only a new source that cannot be
   * drawn replaces it with the code and the note. `message` is for an agent's message: its
   * text still arrives, so a fence without its closing line stays code and a diagram is drawn once,
   * when it is whole; and showing it must request nothing, so a diagram with an image stays code
   * with the note.
   */
  diagrams?: boolean | 'message';
  /**
   * The size of the body text (paragraphs, lists, table cells, quotes). `document` (default) reads
   * as a document; `compact` matches the small body text around Markdown embedded in a dense row,
   * such as a history entry's feedback, and spaces its paragraphs, lists and quotes by 8 px instead
   * of 12 px. Headings and code keep their sizes.
   */
  textSize?: 'document' | 'compact';
  /**
   * The size of the headings. `document` (default) keeps the document's heading scale; `compact`
   * draws every heading at most `label-md` and without the level-2 divider, so headings inside a
   * dense row never outsize the row's own title. Opt-in: other callers are unchanged.
   */
  headingSize?: 'document' | 'compact';
}

export interface MarkdownDocumentLabels {
  completedTask: string;
  incompleteTask: string;
  /** Accessible name of a horizontally scrollable table region. */
  table: string;
  /** Accessible name of a horizontally scrollable code block region. */
  codeBlock: string;
  /** Accessible name of a drawn diagram (its zoomable region and its picture); full-screen title. */
  diagram: string;
  /** Quiet note under a diagram's code when the diagram cannot be drawn. */
  diagramFailed: string;
  diagramZoomIn: string;
  diagramZoomOut: string;
  /** Returns the diagram to its opening (fitted) view. */
  diagramReset: string;
  diagramFullScreen: string;
  /** Closes the full-screen diagram. */
  diagramClose: string;
}

const defaultMarkdownDocumentLabels: MarkdownDocumentLabels = {
  completedTask: 'Completed task',
  incompleteTask: 'Incomplete task',
  table: 'Table',
  codeBlock: 'Code block',
  diagram: 'Diagram',
  diagramFailed: 'Diagram could not be rendered',
  diagramZoomIn: 'Zoom in',
  diagramZoomOut: 'Zoom out',
  diagramReset: 'Fit diagram',
  diagramFullScreen: 'Open diagram full screen',
  diagramClose: 'Close diagram',
};

function DefaultMarkdownLink({ children, href, title }: MarkdownDocumentLinkProps) {
  return (
    <Link href={href} rel="noreferrer noopener" target="_blank" title={title}>
      {children}
    </Link>
  );
}

interface SourceNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  position?: { start?: { line?: number } };
  children?: SourceNode[];
}

/** Rehype step for `sourceLines`: top-level block elements and every `li` carry their start line. */
function rehypeSourceLines() {
  const mark = (node: SourceNode) => {
    const line = node.position?.start?.line;
    if (node.type === 'element' && line !== undefined) {
      node.properties = { ...node.properties, dataSourceLine: line };
    }
  };

  const walkItems = (node: SourceNode) => {
    for (const child of node.children ?? []) {
      if (child.type === 'element' && child.tagName === 'li') {
        mark(child);
      }

      walkItems(child);
    }
  };

  return (tree: SourceNode) => {
    for (const child of tree.children ?? []) {
      mark(child);
    }

    walkItems(tree);
  };
}

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

// One comment, start to end: text between two comments on one line is not a comment.
const htmlComment = /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/;

/**
 * Remark step: an HTML comment (`<!-- note to the writer -->`) is not content. Raw HTML is never
 * rendered as markup here, so without this step the comment would be shown as literal text.
 */
function remarkDropHtmlComments() {
  const walk = (node: MdastNode) => {
    if (!node.children) {
      return;
    }

    node.children = node.children.filter(
      (child) => !(child.type === 'html' && htmlComment.test(child.value ?? '')),
    );
    for (const child of node.children) {
      walk(child);
    }
  };

  return walk;
}

interface FenceNode extends MdastNode {
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
}

/** Whether a fenced block, as written, ends with its closing line (possibly inside a quote or list). */
function fenceIsClosed(block: string): boolean {
  const opening = /^(`{3,}|~{3,})/.exec(block)?.[1];
  const lastLine = block.lastIndexOf('\n');
  const closing =
    lastLine === -1 ? undefined : /^[\s>]*(`{3,}|~{3,})\s*$/.exec(block.slice(lastLine + 1))?.[1];

  return opening !== undefined && closing?.startsWith(opening) === true;
}

/** Remark step for `diagrams="message"`: a fence whose closing line has not arrived is marked. */
function remarkMarkUnclosedFences() {
  return (tree: FenceNode, file: { value: unknown }) => {
    const source = String(file.value);
    const walk = (node: FenceNode) => {
      if (node.type === 'code' && node.position) {
        const { start, end } = node.position;
        if (!fenceIsClosed(source.slice(start.offset, end.offset))) {
          node.data = { ...node.data, hProperties: { dataUnclosed: true } };
        }
      }

      node.children?.forEach(walk);
    };

    walk(tree);
  };
}

/**
 * The source of a fenced `mermaid` block to draw (the `pre` element's only child is its `code`),
 * else undefined: another language, or a fence marked as not closed yet.
 */
function mermaidSource(node: SourceNode | undefined): string | undefined {
  const code = node?.children?.[0];
  const className = code?.properties?.className;
  if (
    code?.tagName !== 'code' ||
    !Array.isArray(className) ||
    !className.includes('language-mermaid') ||
    code.properties?.dataUnclosed
  ) {
    return undefined;
  }

  const text = (code.children ?? []).map((child) => (child as { value?: string }).value ?? '');

  return text.join('').replace(/\n$/, '');
}

/** A fenced block: it scrolls horizontally in its own keyboard-focusable region; lines never wrap. */
function CodeBlock({
  children,
  label,
  className = 'my-3 first:mt-0 last:mb-0',
  ...rest
}: {
  children: ReactNode;
  label: string;
  className?: string;
  'data-source-line'?: number;
}) {
  return (
    <ScrollArea
      {...rest}
      aria-label={label}
      className={cn('rounded-composite border border-border-default bg-canvas', className)}
      direction="horizontal"
      labelRole="group"
      viewportClassName="rounded-composite"
    >
      <pre className="w-max min-w-full px-4 py-3 text-content-secondary [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0">
        {children}
      </pre>
    </ScrollArea>
  );
}

/** react-markdown forwards hast properties as props; keep the source line on the rendered block. */
function sourceLine(props: object): { 'data-source-line'?: number } {
  const line = (props as { 'data-source-line'?: number })['data-source-line'];

  return line === undefined ? {} : { 'data-source-line': line };
}

/** The shallowest ATX heading level in `source` outside fenced code; 1 when it has none. */
function shallowestHeading(source: string): number {
  let fence: string | undefined;
  let shallowest = 6;
  let found = false;
  for (const line of source.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === undefined) {
        fence = marker[0];
      } else if (marker.startsWith(fence)) {
        fence = undefined;
      }

      continue;
    }

    const depth =
      fence === undefined ? /^ {0,3}(#{1,6})(?:\s|$)/.exec(line)?.[1]?.length : undefined;
    if (depth !== undefined) {
      found = true;
      shallowest = Math.min(shallowest, depth);
    }
  }

  return found ? shallowest : 1;
}

function markdownComponents(
  labels: MarkdownDocumentLabels,
  renderLink?: (props: MarkdownDocumentLinkProps) => ReactNode,
  headingOffset = 0,
  renderImage?: (props: MarkdownDocumentImageProps) => ReactNode,
  diagrams: boolean | 'message' = false,
  textSize: 'document' | 'compact' = 'document',
  headingSize: 'document' | 'compact' = 'document',
  embeds?: MarkdownDocumentEmbeds,
): Components {
  const compactHeadings = headingSize === 'compact';
  const body = textSize === 'compact' ? 'body-sm' : 'body-lg';
  const cell = textSize === 'compact' ? 'body-sm' : 'body-md';
  // Paragraphs, lists and quotes are spaced for their text: half a line of compact text (8 px)
  // instead of the document's 12 px, so they never sit further apart than a heading from its text.
  const block = textSize === 'compact' ? 'my-2' : 'my-3';
  const heading = (level: number) =>
    `h${Math.min(6, level + headingOffset)}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

  return {
    h1: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(1)}
        className={
          compactHeadings
            ? 'mb-2 mt-4 text-content-primary first:mt-0'
            : 'mb-3 mt-8 text-content-primary first:mt-0'
        }
        variant={compactHeadings ? 'label-md' : 'title-lg'}
      >
        {children}
      </Typography>
    ),
    h2: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(2)}
        className={
          compactHeadings
            ? 'mb-2 mt-4 text-content-primary first:mt-0'
            : 'mb-3 mt-6 border-b border-divider pb-2 text-content-primary first:mt-0'
        }
        variant={compactHeadings ? 'label-md' : 'title-md'}
      >
        {children}
      </Typography>
    ),
    h3: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(3)}
        className={
          compactHeadings
            ? 'mb-2 mt-4 text-content-primary first:mt-0'
            : 'mb-2 mt-5 text-content-primary first:mt-0'
        }
        variant={compactHeadings ? 'label-md' : 'title-sm'}
      >
        {children}
      </Typography>
    ),
    h4: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(4)}
        className="mb-2 mt-4 text-content-primary first:mt-0"
        variant="label-md"
      >
        {children}
      </Typography>
    ),
    h5: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(5)}
        className="mb-2 mt-4 text-content-primary first:mt-0"
        variant="label-md"
      >
        {children}
      </Typography>
    ),
    h6: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as={heading(6)}
        className="mb-2 mt-4 text-content-muted first:mt-0"
        variant="label-sm"
      >
        {children}
      </Typography>
    ),
    p: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as="p"
        className={cn(block, 'text-content-secondary first:mt-0 last:mb-0')}
        variant={body}
      >
        {children}
      </Typography>
    ),
    ul: ({ children, className, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as="ul"
        className={cn(
          block,
          'list-disc pl-6 text-content-secondary first:mt-0 last:mb-0 [li_&]:my-1',
          className?.includes('contains-task-list') && 'list-none pl-0',
        )}
        variant={body}
      >
        {children}
      </Typography>
    ),
    ol: ({ children, ...rest }) => (
      <Typography
        {...sourceLine(rest)}
        as="ol"
        className={cn(
          block,
          'list-decimal pl-6 text-content-secondary first:mt-0 last:mb-0 [li_&]:my-1',
        )}
        variant={body}
      >
        {children}
      </Typography>
    ),
    li: ({ children, className, ...rest }) => (
      <li {...sourceLine(rest)} className={cn('mt-1 first:mt-0', className)}>
        {children}
      </li>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-content-primary">{children}</strong>
    ),
    a: ({ children, href, title }) =>
      renderLink?.({ children, href, title }) ?? (
        <DefaultMarkdownLink href={href} title={title}>
          {children}
        </DefaultMarkdownLink>
      ),
    blockquote: ({ children, ...rest }) => (
      <blockquote
        {...sourceLine(rest)}
        className={cn(
          block,
          'border-l-2 border-border-strong pl-4 text-content-muted first:mt-0 last:mb-0 [&_p]:text-content-muted',
          textSize === 'compact' ? '[&_p]:text-body-sm' : '[&_p]:text-body-md',
        )}
      >
        {children}
      </blockquote>
    ),
    code: ({ children, className }) => (
      <Typography
        as="code"
        className={cn(
          'rounded-control-inline border border-border-default bg-surface-control px-1.5 py-0.5 text-content-secondary',
          className,
        )}
        variant="code-md"
      >
        {children}
      </Typography>
    ),
    pre: ({ children, node, ...rest }) => {
      const diagram = diagrams ? mermaidSource(node) : undefined;

      return diagram === undefined ? (
        <CodeBlock {...sourceLine(rest)} label={labels.codeBlock}>
          {children}
        </CodeBlock>
      ) : (
        <MarkdownDiagram
          codeBlock={
            <CodeBlock className="" label={labels.codeBlock}>
              {children}
            </CodeBlock>
          }
          images={diagrams !== 'message'}
          labels={labels}
          source={diagram}
          sourceLine={sourceLine(rest)}
        />
      );
    },
    hr: (props) => <hr {...sourceLine(props)} className="my-6 border-0 border-t border-divider" />,
    input: ({ node: _node, type, ...props }) => (
      <input
        {...props}
        aria-label={props.checked ? labels.completedTask : labels.incompleteTask}
        className="mr-2 accent-action-primary"
        disabled
        type={type}
      />
    ),
    img: ({ node, alt, src: address, title, ...rest }) => {
      const src = typeof address === 'string' ? address : undefined;
      if (src && embeds?.owns(src)) {
        return node?.properties.dataEmbed ? (
          <div {...sourceLine(rest)} className={cn(block, 'first:mt-0 last:mb-0')}>
            {embeds.render({ alt, src, title })}
          </div>
        ) : (
          <>{alt && alt.length > 0 ? alt : src}</>
        );
      }

      return renderImage ? (
        (renderImage({ alt, src, title }) ?? null)
      ) : (
        <img alt={alt ?? ''} className="my-3 h-auto max-w-full" src={address} title={title} />
      );
    },
    table: ({ children, ...rest }) => (
      // A wide table scrolls in its own keyboard-focusable region and never widens the page.
      <ScrollArea
        {...sourceLine(rest)}
        aria-label={labels.table}
        className="my-3 rounded-composite border border-border-default first:mt-0 last:mb-0"
        direction="horizontal"
        labelRole="group"
        viewportClassName="rounded-composite"
      >
        <table className="min-w-full border-collapse [&_tbody_tr:nth-child(even)]:bg-surface-subtle [&_tbody_tr+tr]:border-t [&_tbody_tr+tr]:border-divider">
          {children}
        </table>
      </ScrollArea>
    ),
    th: ({ children, style }) => (
      <th
        className="min-w-40 border-b border-border-default bg-surface-raised px-3 py-2 text-left align-bottom [overflow-wrap:break-word]"
        style={{ textAlign: style?.textAlign }}
      >
        <Typography as="span" className="text-content-primary" variant="label-md">
          {children}
        </Typography>
      </th>
    ),
    td: ({ children, style }) => (
      <td
        className="min-w-40 px-3 py-2 text-left align-top [overflow-wrap:break-word]"
        style={{ textAlign: style?.textAlign }}
      >
        <Typography as="span" className="text-content-secondary" variant={cell}>
          {children}
        </Typography>
      </td>
    ),
  };
}

export function MarkdownDocument({
  className,
  embeds,
  labels: labelsProp,
  renderImage,
  renderLink,
  source,
  sourceLines = false,
  headingOffset = 0,
  relativeHeadings = false,
  diagrams = false,
  textSize = 'document',
  headingSize = 'document',
}: MarkdownDocumentProps) {
  const {
    completedTask,
    incompleteTask,
    table,
    codeBlock,
    diagram,
    diagramFailed,
    diagramZoomIn,
    diagramZoomOut,
    diagramReset,
    diagramFullScreen,
    diagramClose,
  } = {
    ...defaultMarkdownDocumentLabels,
    ...labelsProp,
  };
  const effectiveHeadingOffset = relativeHeadings
    ? headingOffset - (shallowestHeading(source) - 1)
    : headingOffset;
  // Stable renderer types preserve mounted links, selection and reading DOM on ordinary refresh.
  const components = useMemo(
    () =>
      markdownComponents(
        {
          completedTask,
          incompleteTask,
          table,
          codeBlock,
          diagram,
          diagramFailed,
          diagramZoomIn,
          diagramZoomOut,
          diagramReset,
          diagramFullScreen,
          diagramClose,
        },
        renderLink,
        effectiveHeadingOffset,
        renderImage,
        diagrams,
        textSize,
        headingSize,
        embeds,
      ),
    [
      completedTask,
      incompleteTask,
      table,
      codeBlock,
      diagram,
      diagramFailed,
      diagramZoomIn,
      diagramZoomOut,
      diagramReset,
      diagramFullScreen,
      diagramClose,
      renderLink,
      effectiveHeadingOffset,
      renderImage,
      diagrams,
      textSize,
      headingSize,
      embeds,
    ],
  );
  const urlTransform: UrlTransform = (url, key, node) =>
    key === 'src' && node.tagName === 'img' && embeds?.owns(url) ? url : defaultUrlTransform(url);

  return (
    <div className={cn('w-full min-w-0 max-w-full [overflow-wrap:anywhere]', className)}>
      <ReactMarkdown
        components={components}
        rehypePlugins={[
          ...(embeds ? [() => rehypeEmbeds(embeds)] : []),
          ...(sourceLines ? [rehypeSourceLines] : []),
        ]}
        remarkPlugins={[
          remarkGfm,
          remarkDropHtmlComments,
          ...(diagrams === 'message' ? [remarkMarkUnclosedFences] : []),
        ]}
        urlTransform={urlTransform}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
