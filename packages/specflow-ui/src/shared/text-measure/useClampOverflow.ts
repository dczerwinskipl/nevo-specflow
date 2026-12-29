import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether the text of a clamped element (`line-clamp-*`) runs past its lines, so a "Show more" is
 * offered only when there is more. Unclamped, it says no: the caller keeps its "Show less" itself.
 */
export function useClampOverflow(element: RefObject<HTMLElement | null>, text: unknown): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) {
      return undefined;
    }

    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    measure();

    return () => observer?.disconnect();
  }, [element, text]);

  return overflowing;
}
