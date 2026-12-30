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
    took: [...(counts[0]?.keys() ?? [])].filter((group) => countOf(now, group) < least(group)),
    most,
    least,
  };
}

export class WorkPlaces {
  /** Pairs of lines; three where the pairs are the same, as with blocks between equal lines. */
  readonly #size: number;
  /** The groups of neighbours the work brought, and those it took apart. */
  readonly #groups: ReturnType<typeof changeOf>;
  /** The lines the file has more often, and less often, with the work. */
  readonly #lines: ReturnType<typeof changeOf>;
  readonly #wanted: ReadonlySet<string>;

  /** `before`: the versions without the work. */
  constructor(before: readonly Texts[], after: Texts) {
    const pairs = changeOf(before, after, 2);
    this.#size = pairs.brought.size > 0 ? 2 : 3;
    this.#groups = this.#size === 2 ? pairs : changeOf(before, after, 3);
    this.#lines = changeOf(before, after, 1);
    this.#wanted = new Set(
      [this.#groups, this.#lines].flatMap(({ brought, took }) => [...brought.keys(), ...took]),
    );
  }

  /** What {@link isGone} and the others need to know of a version. */
  look(texts: Texts): Seen {
    const isWanted = (group: string) => this.#wanted.has(group);

    return new Map([
      ...countGroups(texts, 1, isWanted),
      ...countGroups(texts, this.#size, isWanted),
    ]);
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
      lines.took.some(
        (line) => countOf(head, line) < Math.min(lines.least(line), countOf(tip, line)),
      )
    );
  }

  /** A place of the work is in `head`, and in `tip` it is as it was before. */
  isUndone(head: Seen, tip: Seen): boolean {
    const { took } = this.#groups;

    return (
      this.#missing(head, tip).length > 0 &&
      took.some((group) => countOf(head, group) < countOf(tip, group))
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
   * back since. `versions`: the first is the file as the work left it on its branch. A group counts at
   * most as often as the work brought it, so an equal one of others does not hide that it went. A change
   * of only the lines around the work takes nothing back: one that does has fewer of its lines, or puts
   * old neighbours together again. `undefined`: not even groups of three show the work.
   */
  isGone(versions: readonly Seen[]): boolean | undefined {
    const { brought, took } = this.#groups;
    if (brought.size === 0) {
      return undefined;
    }

    const left = new Map(brought);
    let isGone = false;
    for (const [index, seen] of versions.entries()) {
      const before = versions[index - 1] ?? seen;
      const by = (group: string) => countOf(seen, group) - countOf(before, group);
      for (const [group, most] of brought) {
        left.set(group, Math.max(0, Math.min(most, left.get(group)! + by(group))));
      }

      const found = [...left.values()].filter((count) => count > 0).length;
      const isTaken =
        [...this.#lines.brought.keys()].some((line) => by(line) < 0) ||
        [...this.#lines.took, ...took].some((group) => by(group) > 0);
      // Less than half can be there by chance.
      isGone = isGone ? found * 2 < brought.size : found === 0 && isTaken;
    }

    return isGone;
  }

  /** The groups of the work that `tip` has less of than `head`. */
  #missing(head: Seen, tip: Seen): readonly string[] {
    return [...this.#groups.brought.keys()].filter(
      (group) => countOf(head, group) > countOf(tip, group),
    );
  }
}
