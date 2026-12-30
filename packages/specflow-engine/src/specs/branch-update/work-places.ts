/**
 * The place of merged work in a file, by the lines that stand next to each other there (ADR 0048,
 * decision 21). It tells what single lines cannot: one equal line more or less, lines in another order,
 * and another indentation.
 */

/** The texts of the names of a file, most often one. */
type Texts = readonly string[];

/** How often a version of the file has each of the lines and groups of lines that matter for the work. */
export type Seen = ReadonlyMap<string, number>;

/** The lines that are not blank, with their indentation. */
const linesOf = (text: string): readonly string[] =>
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');

/** The files differ in nothing but blank lines and the ends of lines. */
export const isSameContent = (some: Texts, others: Texts): boolean =>
  JSON.stringify(some.map(linesOf)) === JSON.stringify(others.map(linesOf));

/** The single lines (`size` 1), or the groups of neighbours, with the start and the end of a file. */
function countGroups(texts: Texts, size: number, isWanted?: (group: string) => boolean): Seen {
  const counts = new Map<string, number>();
  for (const text of texts) {
    const lines = size === 1 ? linesOf(text) : ['', ...linesOf(text), ''];
    for (let end = size; end <= lines.length; end += 1) {
      const group = lines.slice(end - size, end).join('\n');
      if (isWanted?.(group) !== false) {
        counts.set(group, (counts.get(group) ?? 0) + 1);
      }
    }
  }

  return counts;
}

/** What the questions to any of `places` need to know of a version, from one pass over it for each size. */
export function lookFor(texts: Texts, places: readonly WorkPlaces[]): Seen {
  const wanted = new Set(places.flatMap((place) => [...place.wanted]));
  const sizes = new Set(places.flatMap(({ size }) => [1, size]));

  return new Map(
    [...sizes].flatMap((size) => [...countGroups(texts, size, (group) => wanted.has(group))]),
  );
}

const countOf = (counts: Seen, group: string): number => counts.get(group) ?? 0;

/** What `after` has more of than each of `before`, and what it has less of. */
function changeOf(before: readonly Texts[], after: Texts, size: number) {
  const counts = before.map((texts) => countGroups(texts, size));
  const now = countGroups(after, size);
  const most = (group: string) => Math.max(0, ...counts.map((of) => countOf(of, group)));
  const least = (group: string) => Math.min(...counts.map((of) => countOf(of, group)));

  return {
    brought: new Map(
      [...now]
        .map(([group, count]) => [group, count - most(group)] as const)
        .filter(([, more]) => more > 0),
    ),
    took: new Map(
      [...(counts[0]?.keys() ?? [])]
        .map((group) => [group, least(group) - countOf(now, group)] as const)
        .filter(([, less]) => less > 0),
    ),
    most,
    least,
  };
}

/** How much of each of `most` is there, by what comes and goes: never more than that. */
function tally(most: Seen, start: 'full' | 'empty') {
  const counts = new Map([...most].map(([key, count]) => [key, start === 'full' ? count : 0]));

  return {
    follow(before: Seen, after: Seen): void {
      for (const [key, limit] of most) {
        const by = countOf(after, key) - countOf(before, key);
        counts.set(key, Math.max(0, Math.min(limit, counts.get(key)! + by)));
      }
    },
    has: (key: string): boolean => counts.get(key)! > 0,
    isFull: (key: string): boolean => counts.get(key) === most.get(key),
  };
}

export class WorkPlaces {
  /** Pairs of lines; three where the pairs are the same, as with blocks between equal lines. */
  readonly size: number;
  /** The groups of neighbours the work brought, and those it took apart. */
  readonly #groups: ReturnType<typeof changeOf>;
  /** The lines the file has more often, and less often, with the work. */
  readonly #lines: ReturnType<typeof changeOf>;
  readonly wanted: ReadonlySet<string>;

  /** `before`: the versions without the work. */
  constructor(before: readonly Texts[], after: Texts) {
    const pairs = changeOf(before, after, 2);
    this.size = pairs.brought.size > 0 ? 2 : 3;
    this.#groups = this.size === 2 ? pairs : changeOf(before, after, 3);
    this.#lines = changeOf(before, after, 1);
    this.wanted = new Set(
      [this.#groups, this.#lines].flatMap(({ brought, took }) => [
        ...brought.keys(),
        ...took.keys(),
      ]),
    );
  }

  /** `head` has something of the work: more than was there before, or more than `tip` has. */
  isIn(head: Seen, tip: Seen): boolean {
    const { brought, most } = this.#groups;
    const lines = this.#lines;

    return (
      brought.size === 0 ||
      [...brought.keys()].some(
        (group) => countOf(head, group) > Math.min(most(group), countOf(tip, group)),
      ) ||
      // Where others changed what stands around it.
      [...lines.brought.keys()].some(
        (line) => countOf(head, line) > Math.max(lines.most(line), countOf(tip, line)),
      ) ||
      [...lines.took.keys()].some(
        (line) => countOf(head, line) < Math.min(lines.least(line), countOf(tip, line)),
      )
    );
  }

  /** A place of the work is in `head`, and in `tip` it is as it was before. */
  isUndone(head: Seen, tip: Seen): boolean {
    const { brought, took } = this.#groups;
    if (brought.size === 0) {
      const less = [...this.#lines.took];

      return (
        less.length > 0 &&
        less.every(([line, count]) => countOf(tip, line) - countOf(head, line) >= count)
      );
    }

    return (
      this.#missing(head, tip).length > 0 &&
      [...took.keys()].some((group) => countOf(head, group) < countOf(tip, group))
    );
  }

  /** `tip` has less of a line that the work brought, and not its place either, whatever is there now. */
  isTakenBack(head: Seen, tip: Seen): boolean {
    const lines = new Set(this.#missing(head, tip).flatMap((group) => group.split('\n')));

    return [...this.#lines.brought.keys()].some(
      (line) => lines.has(line) && countOf(head, line) > countOf(tip, line),
    );
  }

  /**
   * Whether a change of the integration branch left nothing of the work in the file, and it did not come
   * back since. `versions`: the first is the file as the work left it on its branch, the second as it
   * landed. A group counts at most as often as the work brought it, so an equal one of others does not
   * hide that it went. A change of only the lines around the work takes nothing back: one that does has
   * fewer of its lines, or puts old neighbours together again. Without new neighbours the lines it
   * removed have to be back. `undefined`: neither the neighbours nor the number of any line show the
   * work.
   */
  isGone(versions: readonly Seen[]): boolean | undefined {
    const { brought, took } = this.#groups;
    if (brought.size === 0) {
      return this.#lines.took.size === 0 ? undefined : this.#hasLinesBack(versions.slice(1));
    }

    const lines = this.#lines.brought;
    const left = tally(new Map([...brought, ...lines]), 'full');
    let isGone = false;
    for (const [index, seen] of versions.entries()) {
      const before = versions[index - 1] ?? seen;
      left.follow(before, seen);
      const isTaken =
        [...lines.keys()].some((line) => countOf(seen, line) < countOf(before, line)) ||
        [...this.#lines.took.keys(), ...took.keys()].some(
          (group) => countOf(seen, group) > countOf(before, group),
        );
      // Less than half can be there by chance.
      isGone = isGone
        ? [...brought.keys()].filter(left.has).length * 2 < brought.size
        : isTaken && ![...brought.keys(), ...lines.keys()].some(left.has);
    }

    return isGone;
  }

  /** What `versions` got since the first of them: before that, others can have written equal lines. */
  #hasLinesBack(versions: readonly Seen[]): boolean {
    const lines = this.#lines.took;
    const all = new Map([...lines, ...this.#groups.took]);
    const back = tally(all, 'empty');
    let isBack = false;
    for (const [index, seen] of versions.entries()) {
      back.follow(versions[index - 1] ?? seen, seen);
      // An equal line that goes at another place does not remove them again.
      isBack = isBack ? [...all.keys()].some(back.has) : [...lines.keys()].every(back.isFull);
    }

    return isBack;
  }

  /** The groups of the work that `tip` has less of than `head`. */
  #missing(head: Seen, tip: Seen): readonly string[] {
    return [...this.#groups.brought.keys()].filter(
      (group) => countOf(head, group) > countOf(tip, group),
    );
  }
}
