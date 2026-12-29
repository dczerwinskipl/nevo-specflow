import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether the text of a clamped element (`line-clamp-*`) runs past its lines, so a "Show more" is
 * offered only when there is more. While `clamped` is false (expanded) nothing is measured and the
 * last answer stays: the control that collapses the text again is then the same one, with its focus.
 */
export function useClampOverflow(
  element: RefObject<HTMLElement | null>,
  text: unknown,
  clamped: boolean,
): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || !clamped) {
      return undefined;
    }

    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    measure();

    return () => observer?.disconnect();
  }, [element, text, clamped]);

  return overflowing;
}
