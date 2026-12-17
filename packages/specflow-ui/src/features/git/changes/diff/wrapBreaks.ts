import { defaultTransform, setTransformForTemplateContent } from '@git-diff-view/react';

/**
 * Where a wrapped code line may break, beyond whitespace. The opportunities are `<wbr>` elements
 * in the rendered HTML, never characters: the patch the renderer highlights and compares word by
 * word is the patch as read, and what is copied is the code as written.
 *
 * - After `.`, `,`, `(`, `/` or `::` followed by more text: `options.UseOutbox(` breaks after
 *   the dot or the parenthesis, never inside the name. Not inside `1.5`, `...`, `//`, `/*`, `</`
 *   or `/>`.
 * - Inside the words of a run (the text between two of the opportunities above or whitespace) only
 *   when the run is longer than a continuation line (the line's width less its hanging indent):
 *   between camelCase words and after `-` or `_`. The browser breaks anywhere only as a last
 *   resort, for a single token longer than the line.
 *
 * The punctuation opportunities depend on nothing but the text: the renderer's template transform
 * writes them into the HTML of each highlighted token, with wrap off as well, where a line never
 * breaks and a `<wbr>` changes nothing. The in-word opportunities depend on the line's width,
 * which the renderer's one global transform (called on fragments of a line, its result cached
 * per line) cannot know: the diff adds them to its rendered lines ({@link applyLongRunBreaks}).
 */
const WBR = '<wbr>';

/**
 * A break opportunity after `.`, `,`, `(`, `/` and `::` unless whitespace follows, and never one
 * that splits a token: a number (`1.5`), a spread or range (`..`), a comment or tag delimiter
 * (`//`, `/*`, `</`, `/>`).
 */
const BREAK_AFTER = /::(?!\s)|\.(?![\s.\d])|,(?!\s)|\((?!\s)|(?<!<)\/(?![\s/*>])/g;
/**
 * {@link BREAK_AFTER} on the renderer's escaped text, where `<` and `>` are `&lt;` and `&gt;`. No
 * entity of the escaping (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`) holds one of the punctuation
 * marks, so it finds the same opportunities in one pass over the HTML.
 */
const ESCAPED_BREAK_AFTER = /::(?!\s)|\.(?![\s.\d])|,(?!\s)|\((?!\s)|(?<!&lt;)\/(?![\s/*]|&gt;)/g;
const INSIDE_WORD = /[a-z0-9](?=[A-Z])|[-_](?=[A-Za-z0-9])/g;
const WHITESPACE = /\s/;

/** The offsets of `text` after which a punctuation opportunity falls, ascending. */
export function punctuationBreaks(text: string): number[] {
  return [...text.matchAll(BREAK_AFTER)].map((match) => match.index + match[0].length);
}

/**
 * The renderer's template transform: its own HTML escaping of the text, with a `<wbr>` at each
 * punctuation opportunity. The text itself is escaped unchanged.
 */
export function breakTemplateContent(content: string): string {
  return defaultTransform(content).replace(ESCAPED_BREAK_AFTER, `$&${WBR}`);
}

let installed = false;

/**
 * Installs {@link breakTemplateContent} as the renderer's transform of every highlighted token
 * and plain line (the library's one global hook; the only diff renderer of the application).
 */
export function installBreakOpportunities(): void {
  if (!installed) {
    setTransformForTemplateContent(breakTemplateContent);
    installed = true;
  }
}

/** The columns of a line's leading whitespace (a tab counts 4). */
export function leadingColumns(text: string): number {
  const indent = /^[\t ]*/.exec(text)?.[0] ?? '';

  return indent.replaceAll('\t', '    ').length;
}

/** A code line's hanging indent in columns: what a continuation line loses of the line's width. */
function hangOf(text: string): number {
  return leadingColumns(text) + 2;
}

interface Run {
  readonly start: number;
  readonly end: number;
}

/** The runs of a line: the non-empty text between whitespace and punctuation opportunities. */
function runsOf(text: string): Run[] {
  const cuts = new Set(punctuationBreaks(text));
  const runs: Run[] = [];
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index === text.length || WHITESPACE.test(text.charAt(index))) {
      if (index > start) {
        runs.push({ start, end: index });
      }

      start = index + 1;
    } else if (cuts.has(index) && index > start) {
      runs.push({ start, end: index });
      start = index;
    }
  }

  return runs;
}

/**
 * The offsets of one code line's in-word opportunities, ascending: inside the runs that do not
 * fit a continuation line, a run whose length plus the line's hanging indent is over `fitting`
 * columns.
 */
export function longRunBreaks(text: string, fitting: number): number[] {
  const hang = hangOf(text);
  const offsets: number[] = [];
  for (const { start, end } of runsOf(text)) {
    if (end - start + hang > fitting) {
      for (const match of text.slice(start, end).matchAll(INSIDE_WORD)) {
        offsets.push(start + match.index + 1);
      }
    }
  }

  return offsets;
}

/**
 * Calls `visit` with each code line of a unified patch: the lines of its hunks after their
 * marker; file headers, hunk headers and `\ No newline` lines are not code. A type change holds
 * two file patches, each with its own headers.
 */
function eachCodeLine(patch: string, visit: (line: string) => void): void {
  let inHunk = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff ')) {
      inHunk = false;
    } else if (line.startsWith('@@')) {
      inHunk = true;
    } else if (inHunk && /^[ +-]/.test(line)) {
      visit(line.slice(1));
    }
  }
}

/**
 * The distinct columns the runs of the patch's code lines need on a continuation line (the run's
 * length plus its line's hanging indent), ascending.
 */
export function runWidths(patch: string): readonly number[] {
  const widths = new Set<number>();
  eachCodeLine(patch, (text) => {
    const hang = hangOf(text);
    for (const { start, end } of runsOf(text)) {
      widths.add(end - start + hang);
    }
  });

  return [...widths].sort((a, b) => a - b);
}

/**
 * The widest run width ({@link runWidths}) that still fits in `columns`. The runs wider than it are
 * exactly the runs wider than the line, and it changes only when `columns` passes one of the
 * patch's run widths: the rendered lines get new in-word opportunities only then.
 */
export function fittingRunWidth(lengths: readonly number[], columns: number): number {
  let fitting = 0;
  for (const length of lengths) {
    if (length > columns) {
      break;
    }

    fitting = length;
  }

  return fitting;
}

/** Marks the in-word opportunities this diff added to a rendered line, to remove them again. */
const RUN_BREAK = 'data-nevo-run-break';
/** The renderer's "no newline" sign inside a changed line: not code. */
const NEWLINE_SYMBOL = '[data-newline-symbol]';

/** The text nodes of a rendered line's code, in order. */
function codeTextNodes(template: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(template, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(NEWLINE_SYMBOL)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
  }

  return nodes;
}

/**
 * Gives one rendered line (the renderer's template element, whose HTML the renderer sets and
 * React never reconciles) the in-word opportunities of {@link longRunBreaks} for `fitting`, as
 * `<wbr>` elements between its text nodes, replacing those it had. Its text is left as it is.
 * Returns whether the line got any.
 */
export function applyLongRunBreaks(template: HTMLElement, fitting: number): boolean {
  const previous = template.querySelectorAll(`wbr[${RUN_BREAK}]`);
  if (previous.length > 0) {
    previous.forEach((element) => element.remove());
    template.normalize();
  }

  const nodes = codeTextNodes(template);
  const offsets = longRunBreaks(nodes.map((node) => node.data).join(''), fitting);
  if (offsets.length === 0) {
    return false;
  }

  let nodeStart = 0;
  let next = 0;
  for (const node of nodes) {
    const nodeEnd = nodeStart + node.data.length;
    let rest = node;
    let restStart = nodeStart;
    while (next < offsets.length && offsets[next]! < nodeEnd) {
      const offset = offsets[next]!;
      const wbr = document.createElement('wbr');
      wbr.setAttribute(RUN_BREAK, '');
      if (offset > restStart) {
        rest = rest.splitText(offset - restStart);
        restStart = offset;
      }

      rest.before(wbr);
      next += 1;
    }

    nodeStart = nodeEnd;
  }

  return true;
}

/**
 * The digits of the largest line number of the patch (from its hunk headers): the width of the
 * gutter's number columns, known without reading the rendered diff.
 */
export function lineNumberDigits(patch: string): number {
  let largest = 1;
  for (const [, oldStart, oldLength, newStart, newLength] of patch.matchAll(
    /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm,
  )) {
    largest = Math.max(
      largest,
      Number(oldStart) + Number(oldLength ?? 1),
      Number(newStart) + Number(newLength ?? 1),
    );
  }

  return String(largest).length;
}
