import { useEffect, useLayoutEffect, useState } from 'react';
import { textMeasurer } from '../../../../shared/text-measure/measureText';

const CONTENT_ITEM = '.diff-line-content-item';
const CODE_TEXT = '.diff-line-syntax-raw, .diff-line-content-raw';
/** The hanging indent of one wrapped line, in ch: read by `diffView.css`. */
const HANG_PROPERTY = '--nevo-diff-hang';

/** The columns of a line's leading whitespace (a tab counts 4). */
export function leadingColumns(text: string): number {
  const indent = /^[\t ]*/.exec(text)?.[0] ?? '';

  return indent.replaceAll('\t', '    ').length;
}

/**
 * How many characters fit on a code line of the rendered diff; `Infinity` until it is measured
 * (no wrapped diff, or no canvas to measure on).
 */
export function useCodeColumns(root: HTMLElement | null): number {
  const [columns, setColumns] = useState(Infinity);

  useEffect(() => {
    if (!root) {
      return undefined;
    }

    const measure = () => {
      const item = root.querySelector<HTMLElement>(CONTENT_ITEM);
      const width = item ? textMeasurer(item)?.('0') : undefined;
      if (!item || !width) {
        return;
      }

      const style = getComputedStyle(item);
      const space =
        item.clientWidth -
        parseFloat(style.paddingInlineStart) -
        parseFloat(style.paddingInlineEnd);
      setColumns(Math.max(8, Math.floor(space / width)));
    };

    const observer = new ResizeObserver(measure);
    observer.observe(root);

    return () => observer.disconnect();
  }, [root]);

  return columns;
}

/**
 * Wrapped lines hang: a continuation line starts at its line's own indentation plus 2 ch. The
 * indentation differs per line and the renderer offers no per-line hook, so each rendered line
 * gets its indentation as a CSS property; the stylesheet does the layout. It runs again whenever
 * the renderer replaces lines (highlighting arrives after the first paint), at most once a frame,
 * and before the first paint of each `rendering` (the text, mode and wrap the diff shows).
 */
export function useHangingIndent(root: HTMLElement | null, rendering: string): void {
  useLayoutEffect(() => {
    if (!root) {
      return undefined;
    }

    let frame: number | undefined;
    const hang = () => {
      frame = undefined;
      for (const item of root.querySelectorAll<HTMLElement>(CONTENT_ITEM)) {
        const text = item.querySelector(CODE_TEXT)?.textContent ?? '';
        item.style.setProperty(HANG_PROPERTY, String(leadingColumns(text) + 2));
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
  }, [root, rendering]);
}
