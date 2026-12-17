import { useEffect, useMemo, useState, type ClipboardEvent } from 'react';
import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import { highlighter } from '@git-diff-view/lowlight';
import '@git-diff-view/react/styles/diff-view-pure.css';
import './diffView.css';
import { cn, useTheme } from '@nevo/ui';
import { languageOf } from './language';
import { useCodeColumns, useHangingIndent } from './useWrapLayout';
import {
  fittingRunWidth,
  installBreakOpportunities,
  lineNumberDigits,
  withLongWordBreaks,
  runWidths,
  ZWSP,
} from './wrapBreaks';

// Break opportunities are written by the renderer, after highlighting, in every diff.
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

/** What is copied from a diff is the code: without the break opportunities. */
function copyWithoutBreaks(event: ClipboardEvent<HTMLDivElement>) {
  const text = window.getSelection()?.toString() ?? '';
  if (text.includes(ZWSP)) {
    event.preventDefault();
    event.clipboardData.setData('text/plain', text.replaceAll(ZWSP, ''));
  }
}

/**
 * The renderer's own scroll containers become focusable while a line overflows them, so keyboard
 * users scroll a long line sideways with the arrow keys (they are what scrolls, not the pane's
 * root). A diff whose lines all fit is no tab stop.
 */
function useFocusableScrollers(root: HTMLElement | null, rendered: unknown) {
  useEffect(() => {
    if (!root) {
      return undefined;
    }

    const update = () => {
      for (const scroller of root.querySelectorAll<HTMLElement>('.diff-table-scroll-container')) {
        if (scroller.scrollWidth > scroller.clientWidth) {
          scroller.tabIndex = 0;
        } else {
          scroller.removeAttribute('tabindex');
        }
      }
    };

    // The observer reports each scroller once laid out (and again on a resize), so the sizes are
    // read after layout instead of forcing it while a list mounts many diffs.
    if (typeof ResizeObserver === 'undefined') {
      update();

      return undefined;
    }

    const observer = new ResizeObserver(update);
    observer.observe(root);

    return () => observer.disconnect();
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
  // The text changes only when the line's width passes the width of a run of the patch.
  const fitting = fittingRunWidth(widths, columns);
  const text = useMemo(
    () => (wrap ? withLongWordBreaks(patch, fitting) : patch),
    [patch, wrap, fitting],
  );
  const data = useMemo(() => {
    const fileLang = languageOf(path);

    return {
      oldFile: { fileName: previousPath ?? path, fileLang },
      newFile: { fileName: path, fileLang },
      hunks: [text],
    };
  }, [path, previousPath, text]);
  useHangingIndent(wrap ? root : null, mode, text);
  useFocusableScrollers(root, `${mode}:${String(wrap)}:${text}`);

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
      onCopy={copyWithoutBreaks}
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
