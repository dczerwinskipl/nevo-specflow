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
    configurable: true,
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

describe('ScrollAnchoring across the top', () => {
  /** A card across the viewport's top (900 to 1300) with a body line at the list's top (1000). */
  function straddling() {
    const scroller = document.createElement('div');
    const card = document.createElement('section');
    const body = document.createElement('div');
    body.setAttribute('data-changes-body', '');
    const line = document.createElement('span');
    body.append(line);
    card.append(body);
    scroller.append(card);
    document.body.append(scroller);
    let scrollTop = 1000;
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    scroller.getBoundingClientRect = () => ({ top: SCROLLER_TOP, left: 0, width: 400 }) as DOMRect;
    let lineTop = 1000;
    line.getBoundingClientRect = () => ({ top: lineTop - scrollTop + SCROLLER_TOP }) as DOMRect;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);

      return 1;
    });
    document.elementsFromPoint = () => [line];
    const anchoring = new ScrollAnchoring();
    anchoring.within = '[data-changes-body]';
    anchoring.connect(scroller);
    anchoring.watch(card);
    report?.([sized(card, 900, 400)]);
    scroller.dispatchEvent(new Event('scroll'));

    return {
      scroller,
      card,
      moveLine: (top: number) => {
        lineTop = top;
      },
    };
  }

  it('follows the line at the top when its card grows above it', () => {
    const { scroller, card, moveLine } = straddling();

    moveLine(1200);
    report?.([sized(card, 900, 600)]);

    expect(scroller.scrollTop).toBe(1200);
  });

  it('stays when its card grows below the line at the top', () => {
    const { scroller, card } = straddling();

    report?.([sized(card, 900, 600)]);

    expect(scroller.scrollTop).toBe(1000);
  });
});

describe('ScrollAnchoring after a render of the list', () => {
  /** The scroller of `list`, with a content `height` and a view of 800: it clamps as a browser does. */
  function clamping(scroller: HTMLElement) {
    let top = scroller.scrollTop;
    let content = 10_000;
    const end = () => content - 800;
    Object.defineProperties(scroller, {
      clientHeight: { get: () => 800 },
      scrollHeight: { get: () => content },
      scrollTop: {
        configurable: true,
        get: () => (top = Math.min(top, end())),
        set: (value: number) => {
          top = Math.max(0, Math.min(value, end()));
        },
      },
    });

    return {
      becomes: (height: number) => {
        content = height;
      },
    };
  }

  /** A card laid out at `top` in the list, `height` tall, wherever the scroller is. */
  function laid(scroller: HTMLElement, card: Element, top: number, height: number) {
    card.getBoundingClientRect = () =>
      ({ top: top - scroller.scrollTop + SCROLLER_TOP, height }) as DOMRect;
  }

  it('keeps the card at the top where the list got shorter than the scroll position', () => {
    const { scroller, anchoring, sections } = list(1);
    const content = clamping(scroller);
    const card = sections[0]!;
    scroller.scrollTop = 6000;
    laid(scroller, card, 5990, 300);
    anchoring.record();

    // Collapse all: the card is at 1500 of a list that ends at 2000.
    content.becomes(2000);
    laid(scroller, card, 1190, 40);
    anchoring.settle();

    expect(scroller.scrollTop).toBe(1200);
  });

  it('keeps to its card while a diff changes its layout and is empty for a moment', () => {
    const { scroller, anchoring, sections } = list(2);
    clamping(scroller);
    const [read, next] = sections as unknown as [Element, Element];
    scroller.scrollTop = 1000;
    laid(scroller, read, 900, 300);
    laid(scroller, next, 1200, 300);
    anchoring.record();

    laid(scroller, read, 900, 40);
    laid(scroller, next, 940, 300);
    anchoring.settle();
    laid(scroller, read, 900, 500);
    laid(scroller, next, 1400, 300);
    anchoring.settle();

    expect(scroller.scrollTop).toBe(1000);
  });
});
