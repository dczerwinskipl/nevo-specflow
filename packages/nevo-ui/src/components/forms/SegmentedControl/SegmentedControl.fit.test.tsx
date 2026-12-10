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

// Labels of 7 + 6 + 10 + 5 characters: one row needs 280 px.
const Filter = ({ layout }: { readonly layout?: 'row' | 'fit' }) => (
  <SegmentedControl aria-label="Show notes" defaultValue="open" layout={layout}>
    <SegmentedControl.Item value="open">Open 12</SegmentedControl.Item>
    <SegmentedControl.Item value="done">Done 3</SegmentedControl.Item>
    <SegmentedControl.Item value="rejected">Rejected 1</SegmentedControl.Item>
    <SegmentedControl.Item value="all">All 1</SegmentedControl.Item>
  </SegmentedControl>
);

const group = () => screen.getByRole('radiogroup');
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
  });

  it('keeps one row while every label fits at its natural width', () => {
    available = 280;
    render(<Filter layout="fit" />);

    expect(group().dataset.segmentedControlLayout).toBe('row');
    expect(group().className).toContain('w-full');
  });

  it('uses two columns when one row would not fit', () => {
    available = 279;
    render(<Filter layout="fit" />);

    expect(group().dataset.segmentedControlLayout).toBe('columns');
    expect(group().className).toContain('grid-cols-2');
    expect(group().getAttribute('aria-orientation')).toBeNull();
  });

  it('follows a width change both ways and settles without oscillating', () => {
    render(<Filter layout="fit" />);
    expect(group().dataset.segmentedControlLayout).toBe('row');

    resize(200);
    expect(group().dataset.segmentedControlLayout).toBe('columns');
    // Measuring again in the columns layout gives the same one-row width: it stays.
    resize(200);
    resize(200);
    expect(group().dataset.segmentedControlLayout).toBe('columns');

    resize(320);
    expect(group().dataset.segmentedControlLayout).toBe('row');
    resize(320);
    expect(group().dataset.segmentedControlLayout).toBe('row');
  });

  it('keeps the one linear arrow-key order in two columns', () => {
    available = 100;
    render(<Filter layout="fit" />);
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
