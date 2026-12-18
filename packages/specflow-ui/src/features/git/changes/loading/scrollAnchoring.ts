import { useEffect, useLayoutEffect, useState } from 'react';

interface CardChange {
  readonly card: Element;
  readonly before: number;
  readonly after: number;
}

/** The element the reader looks at, at the reading line, and its top in scroll coordinates. */
interface Anchor {
  readonly element: Element;
  top: number;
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
 * as above. The work of one report is proportional to the cards that changed.
 *
 * A card across the reading line may change above or below the reader's line. With `within` (the
 * elements an anchor is taken from, a card's body: never a sticky header over them), the element
 * at the reading line is recorded once a frame while the reader scrolls. When a card that changed
 * is across the line and still contains that element, the correction is how far that element moved
 * instead. An anchor that is gone (a skeleton replaced by its diff) leaves the card across the line
 * uncorrected.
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
  private anchor: Anchor | undefined;
  private pending: number | undefined;
  /** How much of the scroller's top is covered, in px: the reading line below its top. */
  covered: () => number = () => 0;
  /** The elements an anchor is taken from (a card's body); none: no anchor is taken. */
  within: string | undefined;

  /** Anchors within `scroller`, replacing an earlier one. */
  connect(scroller: HTMLElement): void {
    this.disconnect();
    this.scroller = scroller;
    scroller.style.overflowAnchor = 'none';
    this.observer = new ResizeObserver((entries) => this.correct(entries));
    for (const card of this.cards) {
      this.observer.observe(card);
    }

    scroller.addEventListener('scroll', this.onScroll, { passive: true });
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.heights.clear();
    this.anchor = undefined;
    if (this.pending !== undefined) {
      cancelAnimationFrame(this.pending);
      this.pending = undefined;
    }

    if (this.scroller) {
      this.scroller.removeEventListener('scroll', this.onScroll);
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

  private readonly onScroll = () => {
    if (this.within === undefined) {
      return;
    }

    this.pending ??= requestAnimationFrame(() => {
      this.pending = undefined;
      this.recordAnchor();
    });
  };

  /** The element of a card's body at the reading line, if any (none without hit tests). */
  private recordAnchor() {
    const scroller = this.scroller;
    const within = this.within;
    if (!scroller || within === undefined || typeof document.elementsFromPoint !== 'function') {
      return;
    }

    const box = scroller.getBoundingClientRect();
    const element = document
      .elementsFromPoint(box.left + box.width / 2, box.top + this.covered() + 1)
      .find((candidate) => candidate.closest(within) !== null);
    this.anchor = element ? { element, top: topOf(element, scroller) } : undefined;
  }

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
    const anchor = this.anchor?.element.isConnected ? this.anchor : undefined;
    let anchored = false;
    for (const { card, before, after } of changes) {
      // The card's top in the list before any of these changes, in scroll coordinates.
      const top = card.getBoundingClientRect().top - scrollerTop + scrollTop - movedBefore;
      if (top + before <= line) {
        shift += after - before;
      } else if (top < line && anchor && card.contains(anchor.element)) {
        anchored = true;
      }

      movedBefore += after - before;
    }

    if (anchor && anchored) {
      // The anchor moved with every change above it, its own card's included.
      shift = topOf(anchor.element, scroller) - anchor.top;
    }

    if (shift !== 0) {
      scroller.scrollTop = scrollTop + shift;
    }

    if (anchor) {
      anchor.top = topOf(anchor.element, scroller);
    }
  }
}

/** An element's top in the scroller's scroll coordinates. */
function topOf(element: Element, scroller: HTMLElement): number {
  return (
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  );
}

/**
 * {@link ScrollAnchoring} of the list while its scroll container is mounted. Each card passes
 * `watch` as (part of) its ref. `covered`: how much of the scroller's top is covered, read at each
 * correction. `within`: the elements an anchor across the reading line is taken from.
 */
export function useScrollAnchoring(
  scroller: HTMLElement | null,
  covered: () => number,
  within?: string,
): ScrollAnchoring {
  const [anchoring] = useState(() => new ScrollAnchoring());
  useLayoutEffect(() => {
    anchoring.covered = covered;
    anchoring.within = within;
  }, [anchoring, covered, within]);

  useEffect(() => {
    if (!scroller) {
      return undefined;
    }

    anchoring.connect(scroller);

    return () => anchoring.disconnect();
  }, [anchoring, scroller]);

  return anchoring;
}
