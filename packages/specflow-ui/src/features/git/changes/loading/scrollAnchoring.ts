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
 * The list mounts only the cards near the viewport (`useListWindow`), so a render moves cards too:
 * some come, some go, the room of the others changes with the width or with Expand all. After every
 * render of the list `settle` puts the line the reader was at (`record`) back where it was, and
 * takes the cards' heights as they are then: the observer reports only what changes later.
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
  /** The card across the reading line; none while the list starts below it. */
  private reference: Anchor | undefined;
  /** Where the scroller was when `reference` was last put right. */
  private scrolledTo = 0;
  private pending: number | undefined;
  private readonly resized = new Set<() => void>();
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
    this.record();
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.heights.clear();
    this.anchor = undefined;
    this.reference = undefined;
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

  /** Calls `follow` after each report of changed cards, once it is corrected; returns the stop. */
  followResizes = (follow: () => void): (() => void) => {
    this.resized.add(follow);

    return () => this.resized.delete(follow);
  };

  private readonly onScroll = () => {
    this.pending ??= requestAnimationFrame(() => {
      this.pending = undefined;
      this.record();
      this.recordAnchor();
    });
  };

  /** Records the card across the reading line: what the next `settle` keeps in place. */
  record = (): void => {
    const scroller = this.scroller;
    if (!scroller) {
      return;
    }

    this.scrolledTo = scroller.scrollTop;
    const line = this.scrolledTo + this.covered() + 1;
    this.reference = undefined;
    for (const element of this.cards) {
      const top = topOf(element, scroller);
      if (top <= line && top >= (this.reference?.top ?? -Infinity)) {
        this.reference = { element, top };
      }
    }
  };

  /** After a render of the list: what the reader looks at goes back where `record` found it. */
  settle = (): void => {
    const scroller = this.scroller;
    if (!scroller) {
      return;
    }

    const card = this.reference?.element.isConnected ? this.reference : undefined;
    // The line itself, where the reader is inside the card; its top otherwise.
    const line =
      card && this.anchor?.element.isConnected && card.element.contains(this.anchor.element)
        ? this.anchor
        : card;
    if (line) {
      const shift = topOf(line.element, scroller) - line.top;
      if (Math.abs(shift) > 0.5) {
        // A list that got shorter than where the reader was (Collapse all) has moved the scroller to
        // its end already: the shift counts from where the reader was.
        const end = scroller.scrollHeight - scroller.clientHeight;
        scroller.scrollTop = (this.scrolledTo > end ? this.scrolledTo : scroller.scrollTop) + shift;
      }
    }

    for (const element of this.cards) {
      this.heights.set(element, element.getBoundingClientRect().height);
    }

    if (this.anchor?.element.isConnected) {
      this.anchor.top = topOf(this.anchor.element, scroller);
    }

    if (card) {
      // The same card, not the one at the line now: a diff that changes its layout is empty for a
      // moment, and the cards below it lie at the line until it is filled.
      card.top = topOf(card.element, scroller);
      this.scrolledTo = scroller.scrollTop;
    } else {
      this.record();
    }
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
    this.correctFor(entries);
    this.record();
    this.resized.forEach((follow) => follow());
  }

  private correctFor(entries: readonly ResizeObserverEntry[]) {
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
