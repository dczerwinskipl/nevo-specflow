import { useEffect, useLayoutEffect, useState } from 'react';
import { applyLongRunBreaks, leadingColumns } from './wrapBreaks';

const CONTENT_ITEM = '.diff-line-content-item';
const CODE_TEXT = '.diff-line-syntax-raw, .diff-line-content-raw';
/** The hanging indent of one wrapped line, in ch: read by `diffView.css`. */
const HANG_PROPERTY = '--nevo-diff-hang';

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

/** A rendered line's code: the renderer's template element, whose HTML React never reconciles. */
const LINE_TEMPLATE = '[data-template]';

interface LineBreaks {
  /** The renderer's template element of the line, and its first node then. */
  readonly template: HTMLElement;
  readonly first: Node | null;
  readonly fitting: number;
  /** Whether the line got any in-word opportunity. */
  readonly broken: boolean;
}

/**
 * The in-word opportunities each rendered line got: for which `fitting`, and in which of the
 * renderer's HTML (it replaces a line's HTML, and so its first node, when it renders it anew).
 */
const lineBreaks = new WeakMap<HTMLElement, LineBreaks>();

/**
 * Gives a rendered line its in-word opportunities for `fitting` unless it has them. A line whose
 * whole length plus 2 fits has no run longer than a continuation line (a run plus its hanging
 * indent is never longer): it is skipped without reading its HTML.
 */
function breakLine(item: HTMLElement, text: string, fitting: number): void {
  const previous = lineBreaks.get(item);
  if (text.length + 2 <= fitting && !previous?.broken) {
    return;
  }

  const template = item.querySelector<HTMLElement>(LINE_TEMPLATE);
  if (
    !template ||
    (previous?.template === template &&
      previous.first === template.firstChild &&
      previous.fitting === fitting)
  ) {
    return;
  }

  const broken = applyLongRunBreaks(template, fitting);
  lineBreaks.set(item, { template, first: template.firstChild, fitting, broken });
}

/**
 * Lays out the wrapped lines of a diff, reading and writing only the lines' text and attributes
 * (never their layout):
 *
 * - Wrapped lines hang: a continuation line starts at its line's own indentation plus 2 ch. The
 *   indentation differs per line and the renderer offers no per-line hook, so each rendered line
 *   gets its indentation as a CSS property; the stylesheet does the layout.
 * - The runs longer than a continuation line get their in-word break opportunities
 *   ({@link applyLongRunBreaks}) for `fitting`.
 *
 * It runs before the first paint of each patch, mode and `fitting`, and again when the renderer
 * replaces lines (highlighting arrives after the first paint), at most once a frame.
 */
export function useWrappedLines(
  root: HTMLElement | null,
  mode: string,
  patch: string,
  fitting: number,
): void {
  useLayoutEffect(() => {
    if (!root) {
      return undefined;
    }

    let frame: number | undefined;
    const layOut = () => {
      frame = undefined;
      for (const item of root.querySelectorAll<HTMLElement>(CONTENT_ITEM)) {
        const text = item.querySelector(CODE_TEXT)?.textContent ?? '';
        const value = String(leadingColumns(text) + 2);
        if (item.style.getPropertyValue(HANG_PROPERTY) !== value) {
          item.style.setProperty(HANG_PROPERTY, value);
        }

        breakLine(item, text, fitting);
      }

      // Its own changes to the lines call for no other pass.
      observer.takeRecords();
    };

    // Only lines added or replaced call for it; the property it sets is an attribute change, which
    // is not observed.
    const observer = new MutationObserver(() => {
      frame ??= requestAnimationFrame(layOut);
    });
    observer.observe(root, { childList: true, subtree: true });
    layOut();

    return () => {
      observer.disconnect();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [root, mode, patch, fitting]);
}
