import { useEffect } from 'react';

/** The attribute that marks a file card of the list: the fallback anchor of its rows. */
export const CHANGES_CARD_ATTRIBUTE = 'data-changes-card';
/**
 * The attribute that marks a sticky element of the list (a card's header): it stays at the
 * viewport's top while content moves under it, so it is never an anchor; the row under it is.
 */
export const CHANGES_STICKY_ATTRIBUTE = 'data-changes-sticky';

interface Anchor {
  /** What is read at the viewport's top: a diff row, a skeleton line, a card header. */
  readonly element: Element;
  /** Its card: the anchor when the element itself was replaced (a skeleton by its diff). */
  readonly card: Element | null;
  readonly elementTop: number;
  readonly cardTop: number | undefined;
}

/**
 * Keeps what the reader looks at in place while content above it changes height (a skeleton
 * replaced by its diff, a far diff rendered by `content-visibility`). CSS scroll anchoring
 * (`overflow-anchor`) does this in most engines but not in Safari; this does it everywhere and is a
 * no-op where the engine already did: it compares the anchor's position with the one recorded at
 * the last scroll and corrects `scrollTop` by the difference only.
 *
 * Constant work per change: one `ResizeObserver` on the list's content (any card's height change
 * changes it), and the anchor found with one hit test at the viewport's top, under any sticky
 * header.
 */
export function createScrollAnchoring(scroller: HTMLElement, content: Element): () => void {
  let anchor: Anchor | undefined;

  const topOf = (element: Element) =>
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

  const record = () => {
    const box = scroller.getBoundingClientRect();
    const hit = scroller.ownerDocument
      .elementsFromPoint(box.left + box.width / 2, box.top + 1)
      .find((element) => !element.closest(`[${CHANGES_STICKY_ATTRIBUTE}]`));
    const card = hit?.closest(`[${CHANGES_CARD_ATTRIBUTE}]`) ?? null;
    anchor =
      hit && card && content.contains(card)
        ? { element: hit, card, elementTop: topOf(hit), cardTop: topOf(card) }
        : undefined;
  };

  const compensate = () => {
    let shift = 0;
    if (anchor?.element.isConnected) {
      shift = topOf(anchor.element) - anchor.elementTop;
    } else if (anchor?.card?.isConnected && anchor.cardTop !== undefined) {
      shift = topOf(anchor.card) - anchor.cardTop;
    }

    if (Math.abs(shift) >= 1) {
      scroller.scrollTop += shift;
    }

    record();
  };

  const observer = new ResizeObserver(compensate);
  observer.observe(content);
  scroller.addEventListener('scroll', record, { passive: true });
  record();

  return () => {
    observer.disconnect();
    scroller.removeEventListener('scroll', record);
  };
}

/** {@link createScrollAnchoring} for as long as both elements are mounted. */
export function useScrollAnchoring(scroller: HTMLElement | null, content: Element | null): void {
  useEffect(
    () => (scroller && content ? createScrollAnchoring(scroller, content) : undefined),
    [scroller, content],
  );
}
