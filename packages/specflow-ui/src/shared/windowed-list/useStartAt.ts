import { useEffect, useRef } from 'react';

/**
 * Brings one entry of a list into the middle of its view, once, when the list opens: an address can
 * name one far down. After that the place in the list is the reader's. `find`: `undefined` while
 * the list is read, `null` when it has no such entry.
 */
export function useStartAt(
  scroller: HTMLElement | null,
  find: () => Element | null | undefined,
): void {
  const isDone = useRef(false);
  // After every render: the list comes later than it is opened, and its far rows later still.
  useEffect(() => {
    const entry = isDone.current ? undefined : find();
    if (!scroller || entry === undefined) {
      return;
    }

    isDone.current = true;
    if (entry) {
      const view = scroller.getBoundingClientRect();
      const { top, bottom, height } = entry.getBoundingClientRect();
      // A search field can stay over the first quarter.
      if (top < view.top + view.height / 4 || bottom > view.bottom) {
        scroller.scrollTop += top - view.top - (view.height - height) / 2;
      }
    }
  });
}
