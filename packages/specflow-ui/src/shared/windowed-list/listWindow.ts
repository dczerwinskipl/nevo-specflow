/**
 * Which rows of a long list are mounted (`useListWindow`): plain numbers, no DOM. Heights are in
 * px and may be estimates; `above` is how far the list's top has scrolled past the scroller's top
 * (negative while the list starts below it).
 */
export interface ListViewport {
  readonly above: number;
  /** The scroller's height. */
  readonly view: number;
}

/** The mounted rows: `start` up to, not including, `end`. */
export interface RowRange {
  readonly start: number;
  readonly end: number;
}

/**
 * In heights of the scroller, around what it shows: rows are always mounted within `NEAR`; a new
 * range reaches `FRESH`, so that the next few steps of a scroll change nothing; a range that keeps
 * rows past `FAR` is made again.
 */
const NEAR = 1;
const FRESH = 1.5;
const FAR = 3;

export type HeightOf = (index: number) => number;

/** The rows that touch the span `from`..`to` of the list, in px from its top. */
export function rowsWithin(count: number, heightOf: HeightOf, from: number, to: number): RowRange {
  let top = 0;
  let start = 0;
  let end = 0;
  for (let index = 0; index < count && top < to; index += 1) {
    const bottom = top + heightOf(index);
    if (bottom <= from) {
      start = index + 1;
    }

    end = index + 1;
    top = bottom;
  }

  return start < end ? { start, end } : { start: 0, end: 0 };
}

/** The rows around one row: a scroller's height above it and two below, as it is read from its top. */
export function rowsAround(
  count: number,
  heightOf: HeightOf,
  index: number,
  view: number,
): RowRange {
  let start = index;
  for (let above = 0; start > 0 && above < view * NEAR; start -= 1) {
    above += heightOf(start - 1);
  }

  let end = index;
  for (let below = 0; end < count && below < view * (NEAR + 1); end += 1) {
    below += heightOf(end);
  }

  return { start, end };
}

/** Until where a range serves its scroller: `above` between these two needs no other range. */
export interface Reach {
  readonly from: number;
  readonly to: number;
}

/**
 * The range for what the scroller shows now: `current` while it still serves, else a new one; and
 * until where it serves. A list wholly out of reach mounts nothing.
 */
export function nextRange(
  count: number,
  heightOf: HeightOf,
  { above, view }: ListViewport,
  current: RowRange,
): RowRange & { readonly reach: Reach } {
  const tops: number[] = [0];
  for (let index = 0; index < count; index += 1) {
    tops.push((tops[index] ?? 0) + heightOf(index));
  }

  const total = tops[count] ?? 0;
  const reachOf = ({ start, end }: RowRange): Reach => {
    if (start >= end) {
      // Nothing is mounted: until the list comes near, from below or from above.
      return above < 0
        ? { from: -Infinity, to: -(NEAR + 1) * view }
        : { from: total + NEAR * view, to: Infinity };
    }

    return {
      from: Math.max(
        start === 0 ? -Infinity : (tops[start] ?? 0) + NEAR * view,
        // The last row lies past FAR below.
        (tops[end - 1] ?? 0) - (FAR + 1) * view,
      ),
      to: Math.min(
        end >= count ? Infinity : (tops[end] ?? 0) - (NEAR + 1) * view,
        // The first row lies past FAR above.
        (tops[start + 1] ?? 0) + FAR * view,
      ),
    };
  };

  const serves = (reach: Reach) => above >= reach.from && above <= reach.to;
  const kept = { start: Math.min(current.start, count), end: Math.min(current.end, count) };
  const keptReach = reachOf(kept);
  const near = above + (NEAR + 1) * view > 0 && above - NEAR * view < total;
  if (kept.start < kept.end === near && serves(keptReach)) {
    return { ...kept, reach: keptReach };
  }

  const range = near
    ? rowsWithin(count, heightOf, above - FRESH * view, above + (FRESH + 1) * view)
    : { start: 0, end: 0 };

  return { ...range, reach: reachOf(range) };
}

/** A mounted row, or the room of the rows between two mounted ones. */
export type ListPart =
  | { readonly kind: 'row'; readonly index: number }
  | { readonly kind: 'gap'; readonly from: number; readonly height: number };

/** The list from its first row to its last: the mounted rows, and one gap for each run of others. */
export function listParts(
  count: number,
  heightOf: HeightOf,
  mounted: (index: number) => boolean,
): readonly ListPart[] {
  const parts: ListPart[] = [];
  let from: number | undefined;
  let height = 0;
  const close = () => {
    if (from !== undefined) {
      parts.push({ kind: 'gap', from, height });
      from = undefined;
      height = 0;
    }
  };

  for (let index = 0; index < count; index += 1) {
    if (mounted(index)) {
      close();
      parts.push({ kind: 'row', index });
    } else {
      from ??= index;
      height += heightOf(index);
    }
  }

  close();

  return parts;
}
