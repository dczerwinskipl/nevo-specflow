// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './SegmentedControl';

/*
 * The `fit` layout without a browser: each label reports a fixed natural width (its text length ×
 * 10 px), the control reports `available` as its width, and ResizeObserver callbacks run on demand.
 */
let available = 400;
let observers: (() => void)[] = [];

beforeEach(() => {
  available = 400;
  observers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.getAttribute('role') === 'radiogroup' ? available : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = this.hasAttribute('data-segmented-control-label')
      ? (this.textContent?.length ?? 0) * 10
      : 0;

    return { width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0 } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Labels of 7, 6, 10 and 5 characters: together 280 px, but the segments have equal widths, so one
// row needs the widest (100 px) four times (400 px), two columns twice (200 px).
const Filter = ({ layout }: { readonly layout?: 'row' | 'fit' }) => (
  <SegmentedControl aria-label="Show notes" defaultValue="open" layout={layout}>
    <SegmentedControl.Item value="open">Open 12</SegmentedControl.Item>
    <SegmentedControl.Item value="done">Done 3</SegmentedControl.Item>
    <SegmentedControl.Item value="rejected">Rejected 1</SegmentedControl.Item>
    <SegmentedControl.Item value="all">All 1</SegmentedControl.Item>
  </SegmentedControl>
);

const group = () => screen.getByRole('radiogroup');
const layoutOf = () => group().dataset.segmentedControlLayout;
const labels = () => [...group().querySelectorAll('[data-segmented-control-label]')];
const resize = (width: number) =>
  act(() => {
    available = width;
    observers.forEach((callback) => callback());
  });

describe('SegmentedControl layout="fit"', () => {
  it('leaves the default layout as it was: no measuring, one horizontal row', () => {
    render(<Filter />);

    expect(group().getAttribute('data-segmented-control-layout')).toBeNull();
    expect(group().getAttribute('aria-orientation')).toBe('horizontal');
    expect(group().className).not.toContain('grid');
    expect(labels().some((label) => label.className.includes('wrap'))).toBe(false);
  });

  it('keeps one row while the widest label fits its equal segment', () => {
    available = 400;
    render(<Filter layout="fit" />);

    expect(layoutOf()).toBe('row');
    expect(group().className).toContain('w-full');
    expect(labels().every((label) => label.classList.contains('whitespace-nowrap'))).toBe(true);
  });

  it('uses two columns when the labels together fit one row but the widest does not fit its segment', () => {
    available = 300;
    render(<Filter layout="fit" />);

    expect(layoutOf()).toBe('columns');
    expect(group().className).toContain('grid-cols-2');
    expect(group().getAttribute('aria-orientation')).toBeNull();
  });

  it('uses one column, where a label may wrap, when two columns would not fit', () => {
    available = 200;
    render(<Filter layout="fit" />);
    expect(layoutOf()).toBe('columns');

    resize(199);
    expect(layoutOf()).toBe('stack');
    expect(group().className).toContain('grid-cols-1');
    expect(group().getAttribute('aria-orientation')).toBeNull();
    expect(labels().every((label) => label.classList.contains('wrap-anywhere'))).toBe(true);
  });

  it('follows a width change both ways and settles without oscillating', () => {
    render(<Filter layout="fit" />);
    expect(layoutOf()).toBe('row');

    resize(250);
    expect(layoutOf()).toBe('columns');
    // Measuring again in the columns arrangement gives the same widest label: it stays.
    resize(250);
    resize(250);
    expect(layoutOf()).toBe('columns');

    resize(150);
    expect(layoutOf()).toBe('stack');
    resize(150);
    expect(layoutOf()).toBe('stack');

    resize(400);
    expect(layoutOf()).toBe('row');
    resize(400);
    expect(layoutOf()).toBe('row');
  });

  it('measures a label at its natural width even while it may wrap', () => {
    available = 150;
    render(<Filter layout="fit" />);
    expect(layoutOf()).toBe('stack');
    const whiteSpace: string[] = [];
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
      this: HTMLElement,
    ) {
      whiteSpace.push(this.style.whiteSpace);
      const width = (this.textContent?.length ?? 0) * 10;

      return {
        width,
        height: 20,
        top: 0,
        left: 0,
        right: width,
        bottom: 20,
        x: 0,
        y: 0,
      } as DOMRect;
    });

    resize(150);
    expect(whiteSpace.length).toBeGreaterThan(0);
    expect(whiteSpace.every((value) => value === 'nowrap')).toBe(true);
    expect(labels().every((label) => (label as HTMLElement).style.whiteSpace === '')).toBe(true);
  });

  it('keeps the one linear arrow-key order in two columns', () => {
    available = 250;
    render(<Filter layout="fit" />);
    expect(layoutOf()).toBe('columns');
    const [open, done, rejected, all] = screen.getAllByRole('radio');

    open!.focus();
    fireEvent.keyDown(open!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(done);
    fireEvent.keyDown(done!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(rejected);
    expect(rejected!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(rejected!, { key: 'End' });
    expect(document.activeElement).toBe(all);
    fireEvent.keyDown(all!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(open);
    fireEvent.keyDown(open!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(all);
    expect(screen.getAllByRole('radio').filter((item) => item.tabIndex === 0)).toEqual([all]);
  });
});
