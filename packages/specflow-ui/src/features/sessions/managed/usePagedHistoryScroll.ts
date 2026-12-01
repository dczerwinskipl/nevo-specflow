import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  ENTRY_ATTRIBUTE,
  LIST_ATTRIBUTE,
  readHistoryAnchor,
  restoreHistoryAnchor,
  type HistoryAnchor,
} from './pagedHistoryAnchor';

/**
 * The single owner of a paged history scroller's position (the Work and Actions screens): the entry
 * the reader is reading (`pagedHistoryAnchor.ts`), and every `scrollTop` write that keeps it in
 * place. Nothing else writes `scrollTop`.
 *
 * Every change goes through one `apply`: an older page landing (a commit of the screen,
 * `layoutChanged`), content growing or shrinking by itself after it rendered (a ToolAction's
 * parameters or response arriving, a long Thinking's remaining text, a disclosure animating), the
 * scroller resizing, and the reader's own scrolling. `apply` first moves the view by however far the
 * anchored entry moved in the content since the anchor was read — never undoing the reader's own
 * movement, which is not the entry's — and then reads the anchor again.
 *
 * Only a move the policy did not make chooses a new entry to read: a `scroll` event finding the view
 * away from where the policy last left it is the reader's (or the browser clamping a shrunk range).
 * Every other `apply` keeps reading the same entry, so content the policy brought into view above
 * it (an older page, a response arriving) never becomes the anchor. A `scroll` event delivered after
 * content grew but before that growth was applied compensates the growth before anything is re-read,
 * so the anchor is never taken from content that just moved.
 *
 * The browser's own scroll anchoring is switched off on the scroller, so the browser and this
 * policy never both correct the same change (Chromium corrected late Actions content only partly,
 * and anchors nothing at the top edge, where an older page must still land under the reader).
 */
export function usePagedHistoryScroll(
  scroller: { current: HTMLElement | null },
  /** The element holding the scroller's content; its size changes are the content's. */
  content: { current: HTMLElement | null },
) {
  const anchor = useRef<HistoryAnchor | undefined>(undefined);
  // The `scrollTop` the policy last left the scroller at (after its own write, or the reader's move).
  const known = useRef<number | undefined>(undefined);

  const apply = useCallback(
    (readerMayHaveMoved = false) => {
      const node = scroller.current;
      // A hidden scroller (its screen kept mounted under a detail) has no layout: nothing measured
      // there is where the reader is, and the anchor taken before it hid puts them back once it
      // shows again (Back from a tool's detail, dogfood 4b).
      if (!node || node.getClientRects().length === 0) {
        return;
      }

      const readerMoved =
        readerMayHaveMoved &&
        (known.current === undefined || Math.abs(node.scrollTop - known.current) >= 1);
      const kept = anchor.current ? restoreHistoryAnchor(node, anchor.current) : undefined;
      anchor.current = readHistoryAnchor(node, readerMoved ? undefined : kept);
      known.current = node.scrollTop;
    },
    [scroller],
  );

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) {
      return undefined;
    }

    const previousAnchoring = node.style.overflowAnchor;
    node.style.overflowAnchor = 'none';
    const scrolled = () => apply(true);
    const resized = () => apply();
    node.addEventListener('scroll', scrolled, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized);
    observer?.observe(node);
    if (content.current) {
      observer?.observe(content.current);
    }

    apply();

    return () => {
      node.style.overflowAnchor = previousAnchoring;
      node.removeEventListener('scroll', scrolled);
      observer?.disconnect();
    };
  }, [apply, content, scroller]);

  const layoutChanged = useCallback(() => apply(), [apply]);

  /**
   * Shows `target` (an element of the list, holding at least one entry) at the top of the
   * scroller, `margin` px below its top edge, and makes the entry it starts with the one being
   * read, so every later change (fonts, late content, an older page) keeps it there. Only this
   * scroller moves (never `scrollIntoView`, which also scrolls every ancestor). Near the end of the
   * list the list is given the height it needs to reach the top (`min-height`, never a gap above
   * new content); the next call or `releaseSpace` gives it back.
   */
  const showAtTop = useCallback(
    (target: HTMLElement, margin: number) => {
      const node = scroller.current;
      if (!node) {
        return;
      }

      const list = node.querySelector<HTMLElement>(`[${LIST_ATTRIBUTE}]`);
      if (list) {
        list.style.minHeight = '';
      }

      const viewportTop = node.getBoundingClientRect().top;
      const wanted = node.scrollTop + target.getBoundingClientRect().top - viewportTop - margin;
      const reachable = node.scrollHeight - node.clientHeight;
      if (list && wanted > reachable) {
        list.style.minHeight = `${list.getBoundingClientRect().height + (wanted - reachable)}px`;
      }

      node.scrollTop = Math.max(0, wanted);
      const first = target.hasAttribute(ENTRY_ATTRIBUTE)
        ? target
        : target.querySelector<HTMLElement>(`[${ENTRY_ATTRIBUTE}]`);
      anchor.current = readHistoryAnchor(node, first?.getAttribute(ENTRY_ATTRIBUTE) ?? undefined);
      known.current = node.scrollTop;
    },
    [scroller],
  );

  /**
   * Where an entry is now: its distance below the scroller's top edge (`id`: the entry the reader
   * acts on, such as the row they open), else the entry being read.
   */
  const readingPosition = useCallback(
    (id?: string): { id: string; offset: number } | undefined => {
      const node = scroller.current;
      if (!node) {
        return undefined;
      }

      const now = readHistoryAnchor(node);
      const entry =
        (id !== undefined ? now?.entries.find((candidate) => candidate.id === id) : undefined) ??
        now?.entries[now.reading];

      return entry ? { id: entry.id, offset: entry.offset } : undefined;
    },
    [scroller],
  );

  /**
   * Puts the reader back where `readingPosition` saw them: that entry the same distance below the
   * top edge, and makes it the entry being read. False when the entry is not rendered.
   */
  const restoreReading = useCallback(
    (position: { id: string; offset: number }): boolean => {
      const node = scroller.current;
      const element = node?.querySelector<HTMLElement>(
        `[${ENTRY_ATTRIBUTE}="${CSS.escape(position.id)}"]`,
      );
      if (!node || !element) {
        return false;
      }

      const top = element.getBoundingClientRect().top - node.getBoundingClientRect().top;
      node.scrollTop = Math.max(0, node.scrollTop + top - position.offset);
      anchor.current = readHistoryAnchor(node, position.id);
      known.current = node.scrollTop;

      return true;
    },
    [scroller],
  );

  /** Gives back the room `showAtTop` added below the list (the reader changed what it shows). */
  const releaseSpace = useCallback(() => {
    const list = scroller.current?.querySelector<HTMLElement>(`[${LIST_ATTRIBUTE}]`);
    if (list?.style.minHeight) {
      list.style.minHeight = '';
      apply();
    }
  }, [apply, scroller]);

  return { layoutChanged, showAtTop, releaseSpace, readingPosition, restoreReading };
}
