import { defaultTransform, setTransformForTemplateContent } from '@git-diff-view/react';

/**
 * Where a wrapped code line may break, beyond whitespace. The renderer takes no markup inside a
 * line, so the opportunities are zero-width spaces in the rendered text; the diff strips them from
 * what is copied.
 *
 * - After `.`, `,`, `(`, `/` or `::` followed by more text: `options.UseOutbox(` breaks after
 *   the dot or the parenthesis, never inside the name. Not inside `1.5`, `...`, `//`, `/*`, `</`
 *   or `/>`.
 * - Inside a word only when the word alone is longer than the line: between camelCase words and
 *   after `-` or `_`. The browser breaks anywhere only as a last resort.
 *
 * The punctuation opportunities are added after highlighting, to the text of each highlighted
 * token as the renderer writes it (its template transform), so the grammar always reads the
 * code as it is. They depend on nothing but the text, so they are there with wrap off as well,
 * where a line never breaks and a zero-width space changes nothing. The in-word opportunities
 * depend on the line's width, which the renderer's one global transform cannot know: they are
 * added to the patch's text, only to the words longer than the line (rare: a 40-character name on
 * a phone), where the highlighter may then read the name as several.
 */
export const ZWSP = '​';

/**
 * A break opportunity after `.`, `,`, `(`, `/` and `::` unless whitespace follows, and never one
 * that splits a token: a number (`1.5`), a spread or range (`..`), a comment or tag delimiter
 * (`//`, `/*`, `</`, `/>`).
 */
const BREAK_AFTER = /::(?!\s)|\.(?![\s.\d])|,(?!\s)|\((?!\s)|(?<!<)\/(?![\s/*>])/g;
const WORD = /[A-Za-z0-9_$-]+/g;
const INSIDE_WORD = /([a-z0-9])(?=[A-Z])|([-_])(?=[A-Za-z0-9])/g;

/** Text with the punctuation break opportunities (after highlighting, never before). */
export function breakAfterPunctuation(text: string): string {
  return text.replace(BREAK_AFTER, `$&${ZWSP}`);
}

/** The renderer's template transform: its own HTML escaping, with the opportunities added first. */
export function breakTemplateContent(content: string): string {
  return defaultTransform(breakAfterPunctuation(content));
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

/** One line's text with in-word opportunities in the words longer than `longerThan`. */
export function breakLongWords(text: string, longerThan: number): string {
  return text.replace(WORD, (word) =>
    word.length > longerThan ? word.replace(INSIDE_WORD, `$1$2${ZWSP}`) : word,
  );
}

/**
 * Calls `visit` with each code line of a unified patch: the lines of its hunks after their
 * marker; file headers, hunk headers and `\ No newline` lines are not code. A type change holds
 * two file patches, each with its own headers.
 */
function eachCodeLine(patch: string, visit: (line: string) => string): string {
  let inHunk = false;

  return patch
    .split('\n')
    .map((line) => {
      if (line.startsWith('diff ')) {
        inHunk = false;
      } else if (line.startsWith('@@')) {
        inHunk = true;
      } else if (inHunk && /^[ +-]/.test(line)) {
        return line[0] + visit(line.slice(1));
      }

      return line;
    })
    .join('\n');
}

/** The patch with the in-word opportunities of {@link breakLongWords} in every code line. */
export function withLongWordBreaks(patch: string, longerThan: number): string {
  return eachCodeLine(patch, (text) => breakLongWords(text, longerThan));
}

/** The distinct lengths of the words in the patch's code lines, ascending. */
export function wordLengths(patch: string): readonly number[] {
  const lengths = new Set<number>();
  eachCodeLine(patch, (text) => {
    for (const [word] of text.matchAll(WORD)) {
      lengths.add(word.length);
    }

    return text;
  });

  return [...lengths].sort((a, b) => a - b);
}

/**
 * The longest word length that still fits in `columns`. The words longer than it are exactly the
 * words longer than the line, and it changes only when `columns` passes one of the patch's word
 * lengths: a resize re-renders the patch's text only then.
 */
export function fittingWordLength(lengths: readonly number[], columns: number): number {
  let fitting = 0;
  for (const length of lengths) {
    if (length > columns) {
      break;
    }

    fitting = length;
  }

  return fitting;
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
