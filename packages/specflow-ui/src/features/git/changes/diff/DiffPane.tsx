import { useEffect, useMemo, useState } from 'react';
import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import { highlighter } from '@git-diff-view/lowlight';
import '@git-diff-view/react/styles/diff-view-pure.css';
import './diffView.css';
import { cn, useTheme } from '@nevo/ui';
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
  mode,
  wrap,
  narrow,
  label,
  estimatedHeight,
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
