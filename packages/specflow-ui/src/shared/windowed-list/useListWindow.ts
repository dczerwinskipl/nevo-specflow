import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { holdsReader } from './holdsReader';
import {
  listParts,
  nextRange,
  rowsAround,
  type HeightOf,
  type ListPart,
  type Reach,
  type RowRange,
} from './listWindow';

/** The scroller's height where nothing is laid out yet. */
const UNMEASURED_VIEW = 800;

export interface ListWindowOptions {
  readonly count: number;
  /**
   * The room one row takes in the list, in px: its real height while it is mounted, else the best
   * known one. Read again on every move, so it may change without a render (then call `follow`).
   */
  readonly heightOf: HeightOf;
  /** The element that scrolls the list; the list may be one part of what it scrolls. */
  readonly scroller: HTMLElement | null;
  /** The list's own element: its first row starts at its top. */
  readonly list: HTMLElement | null;
  /** The mounted element of a row: a row that holds the focus or the selection stays mounted. */
  readonly elementOf: (index: number) => Element | null;
  /** A row to mount wherever it is (a jump to it), with the rows it will be shown among. */
  readonly target?: number | undefined;
  /**
   * The rows' keys, in their order; keep the array while the rows are the same. With them a list
   * read again keeps its mounted rows mounted where they are now, so that the caller can put what
   * the reader looks at back in place. Without them other rows are mounted at the old places.
   */
  readonly keys?: readonly string[] | undefined;
  /** Right before the mounted rows change because the reader scrolled. */
  readonly beforeMove?: (() => void) | undefined;
}

export interface ListWindow {
  /** The rows to render, and the gaps that stand for the others. */
  readonly parts: readonly ListPart[];
  /** Mounts what the scroller shows now, at once: after a scroll position set by the program. */
  readonly follow: () => void;
  /** Heights changed outside a render of the list: follows them with the next render. */
  readonly remeasure: () => void;
}

interface Mounted extends RowRange {
  /** Rows out of the range that the reader uses, and their neighbours. */
  readonly held: readonly number[];
  readonly view: number;
  /** The keys of the rows it was made for. */
  readonly keys: readonly string[] | undefined;
}

/** The rows mounted in `mounted`, at their places among `keys`. */
function followKeys(mounted: Mounted, keys: readonly string[] | undefined): Mounted {
  const before = mounted.keys;
  if (!before || !keys || before === keys) {
    return mounted;
  }

  const kept = new Set([...rows(mounted), ...mounted.held].map((index) => before[index]));
  const held = keys.flatMap((key, index) => (kept.has(key) ? [index] : []));

  return { ...mounted, start: 0, end: 0, held, keys };
}

const sameRows = (one: Mounted, other: Mounted) =>
  one.start === other.start &&
  one.end === other.end &&
  one.view === other.view &&
  one.held.length === other.held.length &&
  one.held.every((index, at) => index === other.held[at]);

/**
 * Mounts only the rows of a long list that are near what its scroller shows; one empty element
 * stands for each run of the others, so the list keeps its length and its scroll bar. The list and
 * its rows stay ordinary elements in the flow (sticky headers, focus, the Tab order).
 *
 * The rows change before the browser paints the scroll that needs them. A row that holds the
 * keyboard focus or a part of the selection stays mounted with its two neighbours, so Tab goes on
 * from it in the list's order. A row that is not mounted is not in the page: the browser's find
 * does not see it, and the list tells assistive technology its position and the number of rows
 * (`aria-posinset`, `aria-setsize` on the row).
 */
export function useListWindow(options: ListWindowOptions): ListWindow {
  const { count, heightOf, scroller, list, target, keys } = options;
  const [made, setMounted] = useState<Mounted>(() => ({
    ...nextRange(count, heightOf, { above: 0, view: UNMEASURED_VIEW }, { start: 0, end: 0 }),
    held: [],
    view: UNMEASURED_VIEW,
    keys,
  }));
  const mounted = useMemo(() => followKeys(made, keys), [made, keys]);
  const latest = useRef({ options, mounted });
  const reach = useRef<Reach>({ from: Infinity, to: -Infinity });

  const move = useCallback((how: 'scrolled' | 'followed' | 'remeasured') => {
    const { options, mounted } = latest.current;
    if (!options.scroller || !options.list) {
      return;
    }

    const view = options.scroller.clientHeight || UNMEASURED_VIEW;
    const above =
      options.scroller.getBoundingClientRect().top - options.list.getBoundingClientRect().top;
    if (
      how === 'scrolled' &&
      view === mounted.view &&
      above >= reach.current.from &&
      above <= reach.current.to
    ) {
      return;
    }

    const next = nextRange(options.count, options.heightOf, { above, view }, mounted);
    reach.current = next.reach;
    const held = new Set<number>();
    for (const index of [...rows(mounted), ...mounted.held]) {
      const element = index < options.count ? options.elementOf(index) : null;
      if (element && (index < next.start || index >= next.end) && holdsReader(element)) {
        held.add(index);
        held.add(Math.max(0, index - 1));
        held.add(Math.min(options.count - 1, index + 1));
      }
    }

    const moved: Mounted = {
      start: next.start,
      end: next.end,
      view,
      keys: options.keys,
      held: [...held]
        .filter((index) => index < next.start || index >= next.end)
        .sort((left, right) => left - right),
    };
    if (sameRows(mounted, moved)) {
      return;
    }

    if (how === 'remeasured') {
      setMounted(moved);
    } else {
      options.beforeMove?.();
      // Before the paint of this scroll: the reader never sees an empty gap.
      flushSync(() => setMounted(moved));
    }
  }, []);

  // After every render: the rows, their heights or their number may be others.
  useLayoutEffect(() => {
    latest.current = { options, mounted };
    move('remeasured');
  });

  useLayoutEffect(() => {
    if (!scroller || !list) {
      return undefined;
    }

    const onScroll = () => move('scrolled');
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => move('remeasured'));
    observer?.observe(scroller);

    return () => {
      scroller.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [scroller, list, move]);

  const parts = useMemo(() => {
    const held = new Set(mounted.held);
    const around =
      target === undefined || target < 0
        ? undefined
        : rowsAround(count, heightOf, target, mounted.view);

    return listParts(
      count,
      heightOf,
      (index) =>
        within(mounted, index) ||
        held.has(index) ||
        (around !== undefined && within(around, index)),
    );
  }, [count, heightOf, mounted, target]);

  return useMemo(
    () => ({ parts, follow: () => move('followed'), remeasure: () => move('remeasured') }),
    [parts, move],
  );
}

const within = (range: RowRange, index: number) => index >= range.start && index < range.end;

const rows = ({ start, end }: RowRange) =>
  Array.from({ length: Math.max(0, end - start) }, (_, offset) => start + offset);
