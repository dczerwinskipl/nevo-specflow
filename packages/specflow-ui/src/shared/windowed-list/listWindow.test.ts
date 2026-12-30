import { describe, expect, it } from 'vitest';
import { listParts, nextRange, rowsAround, rowsWithin } from './listWindow';
import { rowOfKey, type WindowedRow } from './WindowedRows';

const COUNT = 1200;
const VIEW = 800;
const row40 = () => 40;
const NOTHING = { start: 0, end: 0 };

describe('the mounted rows of a long list', () => {
  it('covers the view and a view on each side, wherever the list is scrolled', () => {
    let range = NOTHING;
    for (let above = -200; above < COUNT * 40; above += 333) {
      const next = nextRange(COUNT, row40, { above, view: VIEW }, range);
      range = { start: next.start, end: next.end };

      expect(range.start * 40).toBeLessThanOrEqual(Math.max(0, above - VIEW));
      expect(range.end * 40).toBeGreaterThanOrEqual(Math.min(COUNT * 40, above + 2 * VIEW));
      // Four views of rows at a fresh range, at most seven before it is made again.
      expect((range.end - range.start) * 40).toBeLessThanOrEqual(7 * VIEW);
      expect(next.reach.from).toBeLessThanOrEqual(above);
      expect(next.reach.to).toBeGreaterThanOrEqual(above);
    }
  });

  it('keeps its range while it still serves', () => {
    const first = nextRange(COUNT, row40, { above: 20_000, view: VIEW }, NOTHING);
    const next = nextRange(COUNT, row40, { above: 20_100, view: VIEW }, first);

    expect([next.start, next.end]).toEqual([first.start, first.end]);
  });

  it('mounts nothing of a list that is out of reach', () => {
    const far = nextRange(COUNT, row40, { above: -5000, view: VIEW }, { start: 0, end: 60 });

    expect([far.start, far.end]).toEqual([0, 0]);
  });

  it('follows rows of different heights', () => {
    const heights = [40, 4000, 40, 40];
    const heightOf = (index: number) => heights[index] ?? 0;

    expect(rowsWithin(4, heightOf, 100, 900)).toEqual({ start: 1, end: 2 });
    expect(rowsAround(4, heightOf, 2, 800)).toEqual({ start: 1, end: 4 });
  });

  it('keeps the length of the list: a gap stands for each run of the other rows', () => {
    const parts = listParts(10, row40, (index) => index === 4 || index === 5 || index === 9);

    expect(parts).toEqual([
      { kind: 'gap', from: 0, height: 160 },
      { kind: 'row', index: 4 },
      { kind: 'row', index: 5 },
      { kind: 'gap', from: 6, height: 120 },
      { kind: 'row', index: 9 },
    ]);
  });
});

describe('the keys of a list with headings', () => {
  const rows: readonly WindowedRow[] = [
    { key: 'a/', height: 32, heading: true },
    { key: 'a/1', height: 32 },
    { key: 'b/', height: 32, heading: true },
    { key: 'b/1', height: 32 },
  ];

  it.each([
    ['ArrowDown', -1, 1],
    ['ArrowDown', 1, 3],
    ['ArrowDown', 3, 3],
    ['ArrowUp', 3, 1],
    ['ArrowUp', 1, 1],
    ['Home', 3, 1],
    ['End', 1, 3],
    // Home and End belong to the text of the search field.
    ['Home', -1, undefined],
    ['End', -1, undefined],
    ['a', 1, undefined],
  ])('%s from row %i leads to %s', (key, from, to) => {
    expect(rowOfKey(rows, from, key)).toBe(to);
  });
});
