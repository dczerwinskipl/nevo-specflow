import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { WindowedRows, type RowFocus, type WindowedRow } from '../../../../shared/windowed-list';
import { useListScroller } from '../../repository/list/useListScroller';
import { dayText } from '../../repository/times';
import { branchFacts } from '../model/branchFacts';
import type { BranchEntry } from '../model/branchWork';
import { ListRow, useRowShape } from './ListRow';

/** The Branch page of a Specification; no other branch has a page yet. */
export const branchPage = (specId: string | undefined) =>
  specId === undefined
    ? undefined
    : ({
        to: '/specs/$specId/repository',
        params: { specId },
        search: { collection: 'current' },
      } as const);

interface BranchLine {
  readonly entry: BranchEntry;
  readonly facts: readonly string[];
  /** Its words: what its height depends on. */
  readonly words: string;
}

export interface BranchLines {
  readonly lines: readonly BranchLine[];
  readonly rows: readonly WindowedRow[];
  readonly onHeight: (words: string, height: number) => void;
}

/** Of the lines that wrapped, kept while the tab is open: Back finds the list as long as it was. */
let wrapped: ReadonlyMap<string, number> = new Map();

/**
 * The lines of a list of branches. Most take one height; a long name or many facts wrap, and such a
 * line has the height it is measured with once it is mounted. Keep `entries` while they are the same.
 */
export function useBranchLines(entries: readonly BranchEntry[], remote: string): BranchLines {
  const say = useMessage();
  const { height } = useRowShape();
  const [heights, setHeights] = useState(wrapped);
  useEffect(() => {
    wrapped = heights;
  }, [heights]);
  const lines = useMemo(
    () =>
      entries.map((entry) => {
        const facts = branchFacts(entry, remote).map(say);

        return { entry, facts, words: [entry.branch.name, ...facts].join('\n') };
      }),
    [entries, remote, say],
  );
  const rows = useMemo(
    () =>
      lines.map(({ entry, words }) => ({
        key: entry.branch.name,
        height: heights.get(words) ?? height,
      })),
    [lines, heights, height],
  );
  const onHeight = useCallback(
    (words: string, measured: number) =>
      setHeights((known) =>
        (known.get(words) ?? height) === measured ? known : new Map(known).set(words, measured),
      ),
    [height],
  );

  return { lines, rows, onHeight };
}

/** Tells the height of a line before it is painted, and when its width changes. */
function Measured({
  words,
  onHeight,
  children,
}: Pick<BranchLines, 'onHeight'> & { readonly words: string; readonly children: ReactNode }) {
  const own = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const line = own.current;
    if (!line) {
      return undefined;
    }

    const measure = () => {
      // Nothing is laid out: the usual height stays.
      if (line.offsetHeight > 0) {
        onHeight(words, line.offsetHeight);
      }
    };

    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(line);

    return () => observer?.disconnect();
  }, [words, onHeight]);

  return <div ref={own}>{children}</div>;
}

/** Branches, one row each; of a thousand only those near the visible part are there. */
export function BranchRows({
  branches: { lines, rows, onHeight },
  label,
  focus,
}: {
  readonly branches: BranchLines;
  readonly label: string;
  readonly focus?: RowFocus | undefined;
}) {
  const { i18n } = useTranslation();
  const now = useNow();
  const scroller = useListScroller();

  return (
    <WindowedRows rows={rows} scroller={scroller} label={label} focus={focus}>
      {(index) => {
        const line = lines[index];
        if (!line) {
          return null;
        }

        const { entry, facts, words } = line;

        return (
          <Measured words={words} onHeight={onHeight}>
            <ListRow
              name={entry.branch.name}
              facts={facts}
              date={dayText(entry.branch.committedAt, now, i18n.language)}
              to={branchPage(entry.specId)}
            />
          </Measured>
        );
      }}
    </WindowedRows>
  );
}
