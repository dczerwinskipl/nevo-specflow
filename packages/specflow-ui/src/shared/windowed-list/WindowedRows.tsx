import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useListWindow } from './useListWindow';
import { useStartAt } from './useStartAt';

/** One line of a {@link WindowedRows} list. */
export interface WindowedRow {
  readonly key: string;
  /** The line's whole height in px, the same however it is filled. */
  readonly height: number;
  /** A line that names the rows after it (a folder): not a row to choose, not counted. */
  readonly heading?: boolean;
}

/** The row the keyboard asked for; a new object each time, also for the same row. */
export interface RowFocus {
  readonly index: number;
}

const ROW = 'data-windowed-row';

/** The row a key leads to, over the headings, from `from` (−1: from the field above the list). */
export function rowOfKey(
  rows: readonly WindowedRow[],
  from: number,
  key: string,
): number | undefined {
  const step = (start: number, by: 1 | -1) => {
    for (let index = start; index >= 0 && index < rows.length; index += by) {
      if (!rows[index]?.heading) {
        return index;
      }
    }

    return undefined;
  };

  switch (key) {
    case 'ArrowDown':
      return step(from + 1, 1) ?? (from < 0 ? undefined : from);
    case 'ArrowUp':
      return step(from - 1, -1) ?? step(0, 1);
    // In the field Home and End belong to its text.
    case 'Home':
      return from < 0 ? undefined : step(0, 1);
    case 'End':
      return from < 0 ? undefined : step(rows.length - 1, -1);
    default:
      return undefined;
  }
}

/**
 * ↓ ↑ Home End over a {@link WindowedRows} list and the search field above it, also to a row that
 * is not mounted. `onKeyDown` goes on the element around both, `focus` to the list. `found`: what
 * the rows are made of, where `rows` is a new array also for the same ones, as with measured heights.
 */
export function useRowKeys(rows: readonly WindowedRow[], found: object = rows) {
  const [asked, setAsked] = useState<
    { readonly found: object; readonly focus: RowFocus } | undefined
  >(undefined);
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const row = (event.target as HTMLElement).closest(`[${ROW}]`);
      const next = rowOfKey(rows, row ? Number(row.getAttribute(ROW)) : -1, event.key);
      if (next !== undefined) {
        event.preventDefault();
        setAsked({ found, focus: { index: next } });
      }
    },
    [rows, found],
  );

  // Other rows (a search): the place the last key asked for means nothing in them.
  return { focus: asked?.found === found ? asked.focus : undefined, onKeyDown };
}

/**
 * A list of lines of known height of which only those near the visible part are mounted, however
 * long it is. Each row says its place among all rows. The list has no search and no scroll of its
 * own: filter `rows` (all of them, not the mounted ones) and pass what scrolls as `scroller`.
 */
export function WindowedRows({
  rows,
  scroller,
  label,
  focus,
  start,
  children,
}: {
  /** Keep the array while the rows are the same. */
  readonly rows: readonly WindowedRow[];
  readonly scroller: HTMLElement | null;
  readonly label: string;
  /** From {@link useRowKeys}: the row that takes the focus. */
  readonly focus?: RowFocus | undefined;
  /** The row the list opens at; none, or -1: at its beginning. */
  readonly start?: number | undefined;
  readonly children: (index: number) => ReactNode;
}) {
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const heightOf = useCallback((index: number) => rows[index]?.height ?? 0, [rows]);
  const elementOf = useCallback(
    (index: number) => list?.querySelector(`[${ROW}="${String(index)}"]`) ?? null,
    [list],
  );
  const { parts } = useListWindow({
    count: rows.length,
    heightOf,
    scroller,
    list,
    elementOf,
    target: focus?.index ?? start,
  });
  useStartAt(scroller, () => {
    if (start === undefined || start < 0) {
      return null;
    }

    // Neither the list nor a row far down is there with the first render.
    return elementOf(start) ?? undefined;
  });
  const positions = useMemo(() => {
    let position = 0;

    return rows.map((row) => (row.heading ? 0 : (position += 1)));
  }, [rows]);
  const total = positions.reduce((most, position) => Math.max(most, position), 0);

  useLayoutEffect(() => {
    if (focus) {
      elementOf(focus.index)?.querySelector<HTMLElement>('button, a')?.focus();
    }
    // The key's row once: not again when the list is another one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  return (
    <ul ref={setList} aria-label={label}>
      {parts.map((part) => {
        if (part.kind === 'gap') {
          return (
            <li
              key={`gap:${String(part.from)}`}
              aria-hidden="true"
              style={{ height: part.height }}
            />
          );
        }

        const { index } = part;
        const row = rows[index];

        return row?.heading ? (
          <li key={row.key} aria-hidden="true" style={{ height: row.height }}>
            {children(index)}
          </li>
        ) : (
          <li
            key={row?.key}
            aria-posinset={positions[index]}
            aria-setsize={total}
            style={{ height: row?.height }}
            data-windowed-row={index}
          >
            {children(index)}
          </li>
        );
      })}
    </ul>
  );
}
