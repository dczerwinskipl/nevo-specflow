/**
 * The place of merged work in a file, by the lines that stand next to each other there (ADR 0048,
 * decision 21). It tells what single lines cannot: one equal line more or less, lines in another order,
 * and another indentation.
 */

/** How often each line, or each pair of neighbouring lines, is in a file. */
export type Counts = ReadonlyMap<string, number>;

/** The lines that are not blank, with their indentation. */
const linesOf = (text: string): readonly string[] =>
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');

/** The files differ in nothing but blank lines and the ends of lines. */
export const isSameContent = (
  some: readonly string[] | undefined,
  others: readonly string[] | undefined,
): boolean => JSON.stringify(some?.map(linesOf)) === JSON.stringify(others?.map(linesOf));

/** The pairs of neighbouring lines, the start and the end of a file included. */
export function neighboursIn(texts: readonly string[]): Counts {
  const pairs = new Map<string, number>();
  for (const text of texts) {
    const lines = ['', ...linesOf(text), ''];
    for (let next = 1; next < lines.length; next += 1) {
      const pair = `${lines[next - 1]!}\n${lines[next]!}`;
      pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
    }
  }

  return pairs;
}

const countOf = (counts: Counts, key: string): number => counts.get(key) ?? 0;

export class WorkPlaces {
  /** The pairs the work brought, and how many of each. */
  readonly #brought = new Map<string, number>();
  /** The pairs that it took apart. */
  readonly #took: readonly string[];
  readonly #before: readonly Counts[];

  /** `before`: the versions without the work. */
  constructor(before: readonly Counts[], after: Counts) {
    this.#before = before;
    for (const [pair, count] of after) {
      const more = count - this.#mostBefore(pair);
      if (more > 0) {
        this.#brought.set(pair, more);
      }
    }

    this.#took = [...(before[0] ?? new Map<string, number>()).keys()].filter((pair) =>
      before.every((counts) => countOf(after, pair) < countOf(counts, pair)),
    );
  }

  /** `head` has something of the work: more than was there before, or more than `tip` has. */
  isIn(head: Counts, tip: Counts): boolean {
    return (
      this.#brought.size === 0 ||
      [...this.#brought.keys()].some(
        (pair) => countOf(head, pair) > Math.min(this.#mostBefore(pair), countOf(tip, pair)),
      )
    );
  }

  /** A place of the work is in `head`, and in `tip` it is as it was before. */
  isUndone(head: Counts, tip: Counts): boolean {
    return (
      [...this.#brought.keys()].some((pair) => countOf(head, pair) > countOf(tip, pair)) &&
      this.#took.some((pair) => countOf(head, pair) < countOf(tip, pair))
    );
  }

  /**
   * Whether nothing of the work was left in one of `versions`, the first as it landed, and it did not
   * come back since. A pair counts at most as often as the work brought it, so an equal one of others
   * does not hide that it went. `undefined`: the work has the same pairs in another order, and what a
   * later change did to them cannot be told.
   */
  isGone(versions: readonly Counts[]): boolean | undefined {
    if (this.#brought.size === 0) {
      return versions.length > 1 ? undefined : false;
    }

    const left = new Map<string, number>();
    let isGone = false;
    for (const [index, counts] of versions.entries()) {
      for (const [pair, most] of this.#brought) {
        const now = countOf(counts, pair);
        const by =
          index === 0 ? now - this.#mostBefore(pair) : now - countOf(versions[index - 1]!, pair);
        left.set(pair, Math.max(0, Math.min(most, (left.get(pair) ?? 0) + by)));
      }

      const found = [...left.values()].filter((count) => count > 0).length;
      // One pair can be there by chance.
      isGone = isGone ? found * 2 <= this.#brought.size : found === 0;
    }

    return isGone;
  }

  #mostBefore(pair: string): number {
    return Math.max(0, ...this.#before.map((counts) => countOf(counts, pair)));
  }
}
