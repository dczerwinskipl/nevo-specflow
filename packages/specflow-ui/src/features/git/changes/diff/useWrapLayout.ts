import { useEffect, useLayoutEffect, useState } from 'react';

const CONTENT_ITEM = '.diff-line-content-item';
const CODE_TEXT = '.diff-line-syntax-raw, .diff-line-content-raw';
/** The hanging indent of one wrapped line, in ch: read by `diffView.css`. */
const HANG_PROPERTY = '--nevo-diff-hang';

/** The columns of a line's leading whitespace (a tab counts 4). */
export function leadingColumns(text: string): number {
  const indent = /^[\t ]*/.exec(text)?.[0] ?? '';

  return indent.replaceAll('\t', '    ').length;
}

export interface CodeColumnsInput {
  /** The diff's width in px. */
  readonly width: number;
  /** One character of the code font in px. */
  readonly ch: number;
  /** Digits of the largest line number. */
  readonly digits: number;
  readonly mode: 'unified' | 'split';
  readonly narrow: boolean;
}

/**
 * How many characters fit on one code line, from the diff's own width: the side's width less its
 * number columns (each the largest number plus 1 ch) and the marker indent (2 em, about 4 ch). An
 * estimate: it only decides which over-long words get in-word break opportunities.
 */
export function codeColumns({ width, ch, digits, mode, narrow }: CodeColumnsInput): number {
  const side = mode === 'split' ? width / 2 : width;
  const numberColumns = mode === 'unified' && !narrow ? 2 : 1;

  return Math.max(8, Math.floor(side / ch) - numberColumns * (digits + 1) - 4);
}

let canvas: CanvasRenderingContext2D | null | undefined;

/** The width of one character of the code font (`--font-mono` at `--text-code-md`), if measurable. */
function codeCharacterWidth(root: HTMLElement): number | undefined {
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) {
    return undefined;
  }

  const style = getComputedStyle(root);
  const size = style.getPropertyValue('--text-code-md').trim() || '13px';
  const family = style.getPropertyValue('--font-mono').trim() || 'monospace';
  canvas.font = `${size} ${family}`;
  const width = canvas.measureText('0').width;

  return width > 0 ? width : undefined;
}

/**
 * How many characters fit on a code line of the diff; `Infinity` until measured (no wrapped diff,
 * or no canvas to measure on). Reads only the diff's own box, from its `ResizeObserver` entry,
 * never the rendered lines: a diff whose rendering the browser skips is never laid out for it.
 */
export function useCodeColumns(
  root: HTMLElement | null,
  layout: Omit<CodeColumnsInput, 'width' | 'ch'>,
): number {
  const [columns, setColumns] = useState(Infinity);
  const { digits, mode, narrow } = layout;

  useEffect(() => {
    if (!root) {
      return undefined;
    }

    const ch = codeCharacterWidth(root);
    if (ch === undefined) {
      return undefined;
    }

    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentBoxSize[0]?.inlineSize ?? 0;
      if (width > 0) {
        setColumns(codeColumns({ width, ch, digits, mode, narrow }));
      }
    });
    observer.observe(root);

    return () => observer.disconnect();
  }, [root, digits, mode, narrow]);

  return columns;
}

/**
 * Wrapped lines hang: a continuation line starts at its line's own indentation plus 2 ch. The
 * indentation differs per line and the renderer offers no per-line hook, so each rendered line
 * gets its indentation as a CSS property; the stylesheet does the layout. It reads the lines' text
 * only (never their layout), runs before the first paint of each text and mode, and again when
 * the renderer replaces lines (highlighting arrives after the first paint), at most once a frame.
 */
export function useHangingIndent(root: HTMLElement | null, mode: string, text: string): void {
  useLayoutEffect(() => {
    if (!root) {
      return undefined;
    }

    let frame: number | undefined;
    const hang = () => {
      frame = undefined;
      for (const item of root.querySelectorAll<HTMLElement>(CONTENT_ITEM)) {
        const value = String(leadingColumns(item.querySelector(CODE_TEXT)?.textContent ?? '') + 2);
        if (item.style.getPropertyValue(HANG_PROPERTY) !== value) {
          item.style.setProperty(HANG_PROPERTY, value);
        }
      }
    };

    // Only lines added or replaced call for it; the property it sets is an attribute change, which
    // is not observed.
    const observer = new MutationObserver(() => {
      frame ??= requestAnimationFrame(hang);
    });
    observer.observe(root, { childList: true, subtree: true });
    hang();

    return () => {
      observer.disconnect();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [root, mode, text]);
}
