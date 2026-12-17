/**
 * Where a wrapped code line may break, beyond whitespace. The renderer takes no markup inside a
 * line, so the opportunities travel in the text as zero-width spaces; the diff strips them from
 * what is copied.
 *
 * - After `.`, `,`, `(`, `/` or `::` followed by more text: `options.UseOutbox(` breaks after
 *   the dot or the parenthesis, never inside the name.
 * - Inside a word only when the word alone is longer than the line: between camelCase words and
 *   after `-` or `_`. The browser breaks anywhere only as a last resort.
 */
export const ZWSP = '​';

const BREAK_AFTER = /([.,(/]|::)(?=\S)/g;
const WORD = /[A-Za-z0-9_$-]+/g;
const INSIDE_WORD = /([a-z0-9])(?=[A-Z])|([-_])(?=[A-Za-z0-9])/g;

/** One line's text (without its `+`/`-`/` ` marker) with its break opportunities. */
export function breakLine(text: string, longerThan: number): string {
  return text
    .replace(WORD, (word) =>
      word.length > longerThan ? word.replace(INSIDE_WORD, `$1$2${ZWSP}`) : word,
    )
    .replace(BREAK_AFTER, `$1${ZWSP}`);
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

/** The patch with the break opportunities of {@link breakLine} in every code line. */
export function withBreakOpportunities(patch: string, longerThan: number): string {
  return eachCodeLine(patch, (text) => breakLine(text, longerThan));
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
