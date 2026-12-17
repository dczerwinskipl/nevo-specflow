// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollAnchoring } from './scrollAnchoring';

/* jsdom has no layout: the cards' sizes and tops, and the scroll position, are the test's. */
let report: ((entries: ResizeObserverEntry[]) => void) | undefined;
const SCROLLER_TOP = 100;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: ResizeObserverEntry[]) => void) {
        report = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  report = undefined;
  document.body.innerHTML = '';
});

function list(cards: number) {
  const scroller = document.createElement('div');
  for (let index = 0; index < cards; index += 1) {
    scroller.append(document.createElement('section'));
  }

  document.body.append(scroller);
  let scrollTop = 1000;
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  scroller.getBoundingClientRect = () => ({ top: SCROLLER_TOP }) as DOMRect;
  const anchoring = new ScrollAnchoring();
  anchoring.connect(scroller);
  const sections = [...scroller.querySelectorAll('section')];
  sections.forEach((card) => anchoring.watch(card));

  return { scroller, anchoring, sections };
}

/** The card is now `height` tall at `top` in the list (scroll coordinates). */
function sized(card: Element, top: number, height: number, scrollTop = 1000) {
  card.getBoundingClientRect = () => ({ top: top - scrollTop + SCROLLER_TOP }) as DOMRect;

  return {
    target: card,
    borderBoxSize: [{ blockSize: height, inlineSize: 400 }],
  } as unknown as ResizeObserverEntry;
}

describe('ScrollAnchoring', () => {
  it('replaces the engine anchoring while connected', () => {
    const { scroller, anchoring } = list(1);
    expect(scroller.style.overflowAnchor).toBe('none');

    anchoring.disconnect();
    expect(scroller.style.overflowAnchor).toBe('');
  });

  it('moves the scroll by the growth of a card above the viewport, not of one in it', () => {
    const { scroller, sections } = list(2);
    const [above, inView] = sections as unknown as [Element, Element];
    report?.([sized(above, 200, 100), sized(inView, 950, 100)]);
    expect(scroller.scrollTop).toBe(1000);

    report?.([sized(above, 200, 300), sized(inView, 1150, 400)]);

    expect(scroller.scrollTop).toBe(1200);
  });

  it('sums the changes above in one report, each card at its top before them', () => {
    const { scroller, sections } = list(2);
    const [first, second] = sections as unknown as [Element, Element];
    report?.([sized(first, 200, 100), sized(second, 500, 100)]);

    // The second card's top moved by the first card's growth: before, it ended at 600.
    report?.([sized(second, 700, 50), sized(first, 200, 300)]);

    expect(scroller.scrollTop).toBe(1000 + 200 - 50);
  });

  it('counts a card under the toolbar, above the list’s top, as above', () => {
    const { scroller, anchoring, sections } = list(2);
    anchoring.covered = () => 44;
    const [underToolbar, read] = sections as unknown as [Element, Element];
    // A file brought under the 44 px toolbar: the card before it ends behind the toolbar.
    report?.([sized(underToolbar, 824, 220), sized(read, 1044, 280)]);

    report?.([sized(underToolbar, 824, 120), sized(read, 944, 280)]);

    expect(scroller.scrollTop).toBe(900);
  });

  it('takes a card shrinking above the viewport back too', () => {
    const { scroller, sections } = list(1);
    report?.([sized(sections[0]!, 200, 400)]);

    report?.([sized(sections[0]!, 200, 100)]);

    expect(scroller.scrollTop).toBe(700);
  });
});
