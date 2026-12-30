// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { scrollToCard } from './cardNavigation';

const SCREEN = 800;
/** What the phone's floating row covers, and the heading of the changes above the first card. */
const COVERED = 56;
const HEADING = 120;

/** A page that scrolls its cards as a browser does: never past its end. */
function pageOf(heights: readonly number[]) {
  let scrollTop = 0;
  const scroller = document.createElement('div');
  scroller.innerHTML = `<section><div data-changes-list=""><ul>${heights
    .map((_, index) => `<li><div data-changes-card="f${String(index)}"></div></li>`)
    .join('')}</ul></div></section>`;
  document.body.append(scroller);
  const box = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
  const total = () => HEADING + heights.reduce((sum, height) => sum + height, 0);
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: (to: number) => {
      scrollTop = Math.max(0, Math.min(to, total() - SCREEN));
    },
  });
  scroller.getBoundingClientRect = () => box(0, SCREEN);
  scroller.querySelectorAll<HTMLElement>('[data-changes-card]').forEach((card, index) => {
    card.getBoundingClientRect = () => {
      const above = heights.slice(0, index).reduce((sum, height) => sum + height, HEADING);

      return box(above - scrollTop, heights[index]!);
    };
  });
  const frame = {
    viewer: scroller.querySelector('section'),
    scroller,
    covered: () => COVERED,
  };

  return {
    scroller,
    goTo: (index: number) => scrollToCard(frame, `f${String(index)}`),
  };
}

describe('going to a file', () => {
  afterEach(() => document.body.replaceChildren());

  it('leaves the first one under the heading, from wherever the list was', () => {
    const { scroller, goTo } = pageOf([400, 400, 400, 400]);
    expect(goTo(0)).toBe(true);
    expect(scroller.scrollTop).toBe(0);

    expect(goTo(2)).toBe(true);
    expect(scroller.scrollTop).toBe(HEADING + 800 - COVERED + 1);
    expect(goTo(0)).toBe(true);
    expect(scroller.scrollTop).toBe(0);
  });

  it('keeps the heading for one that a short list shows whole from its beginning', () => {
    const { scroller, goTo } = pageOf([200, 200, 340]);
    // The list could scroll 60 px: half of the heading would be under the floating row.
    expect(goTo(1)).toBe(false);
    expect(scroller.scrollTop).toBe(0);
  });

  it('brings one that reaches below the screen up as far as the list goes', () => {
    const { scroller, goTo } = pageOf([200, 200, 340]);
    expect(goTo(2)).toBe(false);
    expect(scroller.scrollTop).toBe(60);
  });
});
