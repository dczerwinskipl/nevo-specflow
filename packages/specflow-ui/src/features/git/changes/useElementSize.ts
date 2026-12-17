import { useLayoutEffect, useState } from 'react';

export interface ElementSize {
  readonly width: number;
  readonly height: number;
}

const UNMEASURED: ElementSize = { width: 0, height: 0 };

/**
 * An element's rendered size, kept current by a `ResizeObserver` (0 until it is measured). The
 * viewer's presentation depends on its own width (contract §4.2), not the window's.
 */
export function useElementSize(element: Element | null): ElementSize {
  const [size, setSize] = useState(UNMEASURED);

  useLayoutEffect(() => {
    if (!element) {
      return undefined;
    }

    const update = (width: number, height: number) =>
      setSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    const box = element.getBoundingClientRect();
    update(box.width, box.height);
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        update(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, [element]);

  return size;
}

/** {@link useElementSize}'s width. */
export function useElementWidth(element: Element | null): number {
  return useElementSize(element).width;
}
