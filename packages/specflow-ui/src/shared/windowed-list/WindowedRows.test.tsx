// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowedRows } from './WindowedRows';

const HEIGHT = 28;
const VIEW = 600;
const ROWS = Array.from({ length: 1000 }, (_, index) => ({
  key: `row-${String(index)}`,
  height: HEIGHT,
}));

beforeEach(() => {
  // The list is the whole content of what scrolls, and its rows stand one under another.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const index = this.getAttribute('data-windowed-row');
    const scrolled = document.querySelector('[data-scroller]')?.scrollTop ?? 0;
    const isView = this.hasAttribute('data-scroller');
    const top = isView ? 0 : Number(index ?? 0) * HEIGHT - scrolled;
    const height = isView ? VIEW : index === null ? ROWS.length * HEIGHT : HEIGHT;

    return { top, bottom: top + height, height, left: 0, right: 300, width: 300 } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** What scrolls is on the page before the list, as an open pane is. */
function List({ start, isRead = true }: { readonly start?: number; readonly isRead?: boolean }) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);

  return (
    <div ref={setScroller} data-scroller="">
      {isRead ? (
        <WindowedRows rows={ROWS} scroller={scroller} label="Files" start={start}>
          {(index) => <button>{ROWS[index]!.key}</button>}
        </WindowedRows>
      ) : null}
    </div>
  );
}

const scroller = () => document.querySelector('[data-scroller]')!;

describe('the row a list opens at', () => {
  it('stands in the middle of the view, and then the place is the reader’s', () => {
    const { rerender } = render(<List start={900} isRead={false} />);
    rerender(<List start={900} />);
    expect(scroller().scrollTop).toBe(900 * HEIGHT - (VIEW - HEIGHT) / 2);

    scroller().scrollTop = 40;
    rerender(<List start={900} />);
    expect(scroller().scrollTop).toBe(40);
  });

  it.each([undefined, -1, 7])('changes nothing without one far down: %s', (start) => {
    render(<List {...(start === undefined ? {} : { start })} />);
    expect(scroller().scrollTop).toBe(0);
  });
});
