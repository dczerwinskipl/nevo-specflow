import { useRef } from 'react';
import type { OutsideList } from './LeftOutList';

/**
 * The way from a dialog to a list of the Branch page: the dialog closes, and the focus goes on to a
 * list that took the place of the page.
 */
export function useListFromDialog({
  onOpenList,
  close,
  onCloseAutoFocus,
}: {
  /** Absent where the list cannot be opened. */
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
  readonly close: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const opened = useRef<OutsideList>(undefined);

  return {
    openList:
      onOpenList &&
      ((list: OutsideList) => {
        opened.current = list;
        close();
        onOpenList(list);
      }),
    onCloseAutoFocus: (event: Event) => {
      const list = opened.current;
      opened.current = undefined;
      const heading = list && document.querySelector<HTMLElement>(`[data-full-list="${list}"] h2`);
      if (heading) {
        event.preventDefault();
        heading.focus();
      } else {
        onCloseAutoFocus(event);
      }
    },
  };
}
