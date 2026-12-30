import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import { highlighter } from '@git-diff-view/lowlight';
import '@git-diff-view/react/styles/diff-view-pure.css';
import './diffView.css';
import { cn, useTheme } from '@nevo/ui';
import { useConflictRows, type ConflictRow } from './conflictHeadings';
import { languageOf } from './language';
import { useCodeColumns, useWrappedLines } from './useWrapLayout';
import {
  fittingRunWidth,
  installBreakOpportunities,
  lineNumberDigits,
  runWidths,
} from './wrapBreaks';

// Break opportunities are `<wbr>` elements the renderer writes after highlighting, in every diff.
installBreakOpportunities();

export interface DiffPaneProps {
  readonly path: string;
  /** The source path of a rename or copy. */
  readonly previousPath?: string | undefined;
  /** Git's unified patch of the file, its headers included. */
  readonly patch: string;
  /** The lines of the file's conflicts (`withConflictHeadings`); absent for an ordinary diff. */
  readonly conflictRows?: ReadonlyMap<number, ConflictRow> | undefined;
  readonly mode: 'unified' | 'split';
  readonly wrap: boolean;
  /** The viewer is under 640 px: one line-number column in unified mode. */
  readonly narrow: boolean;
  /** The scroll region's accessible name ("Diff of src/Identity.Api/Program.cs"). */
  readonly label: string;
  /**
   * The height the diff is expected to take, in px (`expectedDiffHeight`, not capped like the
   * skeleton): what the browser lays out while the diff is far from the viewport and was never
   * rendered. Once rendered, the browser keeps its measured height instead.
   */
  readonly estimatedHeight: number;
  /** Where the diff keeps its height and horizontal scroll while it is not rendered. */
  readonly memory?: DiffMemory | undefined;
}

/**
 * What a diff leaves behind when the list unmounts it far from the viewport (the list's renderer
 * window): its height, for the placeholder that stands for it, and where its lines were scrolled
 * sideways, given back when it is rendered again.
 */
export interface DiffMemory {
  /** Records the rendered diff's height; the returned call stops. */
  readonly measure: (root: HTMLElement) => () => void;
  /** The scrollers' positions it had when it was last unmounted, if any. */
  readonly takeScroll: () => readonly number[] | undefined;
  readonly keepScroll: (lefts: readonly number[]) => void;
}

/** The renderer's horizontal scroll container: one in unified mode, one per side in split. */
const SCROLLER = '.diff-table-scroll-container';

function updateFocusable(scroller: HTMLElement) {
  if (scroller.scrollWidth > scroller.clientWidth) {
    scroller.tabIndex = 0;
  } else {
    scroller.removeAttribute('tabindex');
  }
}

/** The scroller each observed element decides: the scroller itself, or the table inside it. */
const scrollerOf = new WeakMap<Element, HTMLElement>();
let scrollerObserver: ResizeObserver | undefined;

/** One observer for the scrollers of every diff. */
function observeScrollers(): ResizeObserver {
  scrollerObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) {
      const scroller = scrollerOf.get(entry.target);
      if (scroller) {
        updateFocusable(scroller);
      }
    }
  });

  return scrollerObserver;
}

/** How many frames a restored scroll position may wait for its lines to be laid out. */
const RESTORE_FRAMES = 10;

/**
 * Hands the diff's height and horizontal scroll to `memory` while it is rendered, and gives a diff
 * rendered again the scroll it had. The positions are followed as they change (a scroll event), so
 * nothing is read from a diff that is being removed.
 *
 * The restore tries again each frame (up to {@link RESTORE_FRAMES}) until the scrollers exist and
 * their lines are wide enough to take the position. A scroll event of its own (the position it
 * just set, or the nearest the scroller could take) does not replace the remembered target; any
 * other scroll is the reader's, which ends the restore.
 */
function useDiffMemory(root: HTMLElement | null, memory: DiffMemory | undefined) {
  useLayoutEffect(() => {
    if (!root || !memory) {
      return undefined;
    }

    const stop = memory.measure(root);
    const scrollers = () => [...root.querySelectorAll<HTMLElement>(SCROLLER)];
    let lefts = memory.takeScroll() ?? [];
    let frame: number | undefined;
    // While the restore runs: the position it last left each scroller at.
    let restoring: Map<HTMLElement, number> | undefined;
    const settle = () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
        frame = undefined;
      }

      restoring = undefined;
    };

    // The scrollers or their lines may come a frame or two later (highlighting): try until they do.
    const restore = (left: number) => {
      frame = undefined;
      const all = scrollers();
      let done = all.length > 0;
      all.forEach((scroller, index) => {
        const target = lefts[index] ?? 0;
        if (target > 0 && Math.abs(scroller.scrollLeft - target) > 1) {
          scroller.scrollLeft = target;
          restoring?.set(scroller, scroller.scrollLeft);
          done &&= Math.abs(scroller.scrollLeft - target) <= 1;
        }
      });
      if (done || left <= 0) {
        restoring = undefined;
      } else {
        frame = requestAnimationFrame(() => restore(left - 1));
      }
    };

    if (lefts.some((left) => left > 0)) {
      restoring = new Map();
      restore(RESTORE_FRAMES);
    }

    const onScroll = (event: Event) => {
      const all = scrollers();
      const scroller = event.target as HTMLElement;
      if (!all.includes(scroller)) {
        return;
      }

      const own = restoring?.get(scroller);
      if (own !== undefined && Math.abs(scroller.scrollLeft - own) <= 1) {
        return;
      }

      if (restoring) {
        settle();
      }

      lefts = all.map((each) => each.scrollLeft);
    };

    root.addEventListener('scroll', onScroll, { capture: true, passive: true });

    return () => {
      root.removeEventListener('scroll', onScroll, { capture: true });
      settle();
      memory.keepScroll(lefts);
      stop();
    };
  }, [root, memory]);
}

/**
 * The renderer's own scroll containers become focusable while a line overflows them, so keyboard
 * users scroll a long line sideways with the arrow keys (they are what scrolls, not the pane's
 * root). A diff whose lines all fit is no tab stop.
 *
 * Each scroller and the table inside it are observed: a scroller overflows when its table grows
 * (lines rendered, a diff laid out again after the browser skipped it) as well as when it shrinks,
 * neither of which needs to change the pane's own size. The observer reports each once laid out,
 * so the sizes are read after layout instead of forcing it while a list mounts many diffs.
 */
function useFocusableScrollers(root: HTMLElement | null, rendered: unknown) {
  useEffect(() => {
    if (!root) {
      return undefined;
    }

    const scrollers = [...root.querySelectorAll<HTMLElement>(SCROLLER)];
    if (typeof ResizeObserver === 'undefined') {
      scrollers.forEach(updateFocusable);

      return undefined;
    }

    const observed = scrollers.flatMap((scroller) => {
      const table = scroller.firstElementChild;
      const elements = table ? [scroller, table] : [scroller];
      elements.forEach((element) => scrollerOf.set(element, scroller));

      return elements;
    });
    const observer = observeScrollers();
    observed.forEach((element) => observer.observe(element));

    return () => observed.forEach((element) => observer.unobserve(element));
  }, [root, rendered]);
}

/**
 * One file's unified or split diff (`@git-diff-view/react`, highlighted by lowlight) on the code
 * surface of both themes. Its own region scrolls sideways (the line numbers stay pinned); the
 * list scrolls vertically. Far from the viewport the browser skips its rendering
 * (`content-visibility: auto`) at its last measured height.
 */
export function DiffPane({
  path,
  previousPath,
  patch,
  conflictRows,
  mode,
  wrap,
  narrow,
  label,
  estimatedHeight,
  memory,
}: DiffPaneProps) {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'light' ? 'light' : 'dark';
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const digits = useMemo(() => lineNumberDigits(patch), [patch]);
  const columns = useCodeColumns(wrap ? root : null, { digits, mode, narrow });
  const widths = useMemo(() => (wrap ? runWidths(patch) : []), [patch, wrap]);
  // The in-word opportunities change only when the line's width passes the width of a run.
  const fitting = fittingRunWidth(widths, columns);
  const data = useMemo(() => {
    const fileLang = languageOf(path);

    return {
      oldFile: { fileName: previousPath ?? path, fileLang },
      newFile: { fileName: path, fileLang },
      // The patch as read: break opportunities are only ever added to the rendered lines.
      hunks: [patch],
    };
  }, [path, previousPath, patch]);
  useWrappedLines(wrap ? root : null, mode, patch, fitting);
  useFocusableScrollers(root, `${mode}:${String(wrap)}:${patch}`);
  useDiffMemory(root, memory);
  useConflictRows(root, conflictRows);

  return (
    <div
      ref={setRoot}
      role="region"
      aria-label={label}
      className={cn(
        'nevo-diff nevo-diff--contained min-w-0',
        wrap && 'nevo-diff--wrap',
        narrow && mode === 'unified' && 'nevo-diff--one-gutter',
      )}
      style={{ containIntrinsicBlockSize: `auto ${String(Math.round(estimatedHeight))}px` }}
      data-diff-theme={theme}
    >
      <DiffView
        key={`${mode}:${wrap ? 'wrap' : 'nowrap'}`}
        data={data}
        registerHighlighter={highlighter}
        diffViewMode={mode === 'split' ? DiffModeEnum.SplitGitHub : DiffModeEnum.Unified}
        diffViewTheme={theme}
        diffViewHighlight
        diffViewWrap={wrap}
        diffViewFontSize={13}
      />
    </div>
  );
}
