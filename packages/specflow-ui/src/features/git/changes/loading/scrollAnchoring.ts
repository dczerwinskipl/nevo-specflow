import { useEffect, useLayoutEffect, useState } from 'react';

interface CardChange {
  readonly card: Element;
  readonly before: number;
  readonly after: number;
}

/**
 * Keeps what the reader looks at in place while cards above it change height (a skeleton
 * replaced by its diff, a far diff rendered by `content-visibility`), in every engine alike.
 *
 * One `ResizeObserver` watches every card. For each change it reports, the card's height before
 * (the last size it reported) and after (the entry's `borderBoxSize`) are known without reading
 * the layout; a card that lay wholly above the reading line before the change moved what the
 * reader looks at by its difference, and `scrollTop` is corrected by the sum. The reading line is
 * the list's top: the scroller's top below what covers it (the sticky toolbar, a phone's floating
 * row), so a card hidden under the toolbar right above a file brought there (Jump to file) counts
 * as above. Nothing is read on
 * scroll, and the work of one report is proportional to the cards that changed.
 *
 * It replaces the engine's own scroll anchoring on the list (`overflow-anchor: none` while
 * connected): the two never correct the same change twice, and Safari, which has none, behaves as
 * every other engine.
 */
export class ScrollAnchoring {
  private scroller: HTMLElement | undefined;
  private observer: ResizeObserver | undefined;
  private readonly heights = new Map<Element, number>();
  private readonly cards = new Set<Element>();
  /** How much of the scroller's top is covered, in px: the reading line below its top. */
  covered: () => number = () => 0;

  /** Anchors within `scroller`, replacing an earlier one. */
  connect(scroller: HTMLElement): void {
    this.disconnect();
    this.scroller = scroller;
    scroller.style.overflowAnchor = 'none';
    this.observer = new ResizeObserver((entries) => this.correct(entries));
    for (const card of this.cards) {
      this.observer.observe(card);
    }
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.heights.clear();
    if (this.scroller) {
      this.scroller.style.overflowAnchor = '';
      this.scroller = undefined;
    }
  }

  /** Watches a card of the list (its ref); the returned call stops. */
  watch = (card: Element): (() => void) => {
    this.cards.add(card);
    this.observer?.observe(card);

    return () => {
      this.cards.delete(card);
      this.heights.delete(card);
      this.observer?.unobserve(card);
    };
  };

  private correct(entries: readonly ResizeObserverEntry[]) {
    const scroller = this.scroller;
    if (!scroller) {
      return;
    }

    const changes: CardChange[] = [];
    for (const entry of entries) {
      const after = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
      const before = this.heights.get(entry.target);
      this.heights.set(entry.target, after);
      // A card's first report is its arrival, not a change of its height.
      if (before !== undefined && before !== after && entry.target.isConnected) {
        changes.push({ card: entry.target, before, after });
      }
    }

    if (changes.length === 0) {
      return;
    }

    // In document order: a card's top now includes the changes of the cards before it.
    changes.sort((a, b) =>
      a.card.compareDocumentPosition(b.card) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    const scrollTop = scroller.scrollTop;
    const scrollerTop = scroller.getBoundingClientRect().top;
    const line = scrollTop + this.covered();
    let movedBefore = 0;
    let shift = 0;
    for (const { card, before, after } of changes) {
      // The card's top in the list before any of these changes, in scroll coordinates.
      const top = card.getBoundingClientRect().top - scrollerTop + scrollTop - movedBefore;
      if (top + before <= line) {
        shift += after - before;
      }

      movedBefore += after - before;
    }

    if (shift !== 0) {
      scroller.scrollTop = scrollTop + shift;
    }
  }
}

/**
 * {@link ScrollAnchoring} of the list while its scroll container is mounted. Each card passes
 * `watch` as (part of) its ref. `covered`: how much of the scroller's top is covered, read at each
 * correction.
 */
export function useScrollAnchoring(
  scroller: HTMLElement | null,
  covered: () => number,
): ScrollAnchoring {
  const [anchoring] = useState(() => new ScrollAnchoring());
  useLayoutEffect(() => {
    anchoring.covered = covered;
  }, [anchoring, covered]);

  useEffect(() => {
    if (!scroller) {
      return undefined;
    }

    anchoring.connect(scroller);

    return () => anchoring.disconnect();
  }, [anchoring, scroller]);

  return anchoring;
}
