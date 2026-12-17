// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHANGES_CARD_ATTRIBUTE,
  CHANGES_STICKY_ATTRIBUTE,
  createScrollAnchoring,
} from './scrollAnchoring';

/* jsdom has no layout: each element's top, and the scroll position, are the test's. */
let resized: (() => void) | undefined;

function at(element: Element, top: number) {
  element.getBoundingClientRect = () => ({ top, left: 0, width: 400, height: 10 }) as DOMRect;
}

function list() {
  document.body.innerHTML = `
    <div id="scroller"><div id="content">
      <section ${CHANGES_CARD_ATTRIBUTE}>
        <h3 id="header" ${CHANGES_STICKY_ATTRIBUTE}>a.ts</h3>
        <div id="row">code</div>
      </section>
    </div></div>`;
  const get = (id: string) => document.getElementById(id)!;
  const scroller = get('scroller');
  let scrollTop = 0;
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  const [header, row, card] = [get('header'), get('row'), scroller.querySelector('section')!];
  at(scroller, 100);
  at(header, 100);
  at(row, 100);
  at(card, 40);
  // Topmost first: the sticky header over the row, then the card.
  document.elementsFromPoint = () => (row.isConnected ? [header, row, card] : [header, card]);

  return { scroller, content: get('content'), row, card };
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resized = undefined;
});

describe('createScrollAnchoring', () => {
  it('keeps the row under the sticky header in place when content above it grows', () => {
    const { scroller, content, row } = list();
    createScrollAnchoring(scroller, content);

    at(row, 160);
    resized?.();

    expect(scroller.scrollTop).toBe(60);
  });

  it('does nothing when the engine already kept it in place', () => {
    const { scroller, content } = list();
    createScrollAnchoring(scroller, content);

    resized?.();

    expect(scroller.scrollTop).toBe(0);
  });

  it('falls back to the card when the row was replaced', () => {
    const { scroller, content, row, card } = list();
    createScrollAnchoring(scroller, content);

    row.remove();
    at(card, 70);
    resized?.();

    expect(scroller.scrollTop).toBe(30);
  });
});
