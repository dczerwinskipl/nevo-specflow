import { useLayoutEffect, useState } from 'react';

/**
 * The height of a footer fixed to the bottom of a page that a stacked workspace scrolls. It takes
 * no space of its own: the caller reserves this height after the content, and the page's scroll
 * padding keeps whatever is brought into view above the footer.
 */
export function useFixedFooterHeight(
  footer: HTMLElement | null,
  pageScroller: HTMLElement | null,
): number {
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    if (!footer || !pageScroller) {
      return undefined;
    }

    const measure = () => {
      setHeight(footer.offsetHeight);
      pageScroller.style.scrollPaddingBottom = `${footer.offsetHeight}px`;
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);

    return () => {
      observer.disconnect();
      pageScroller.style.scrollPaddingBottom = '';
    };
  }, [footer, pageScroller]);

  return height;
}
