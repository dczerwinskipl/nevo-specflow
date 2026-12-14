// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStableDialogSize } from './useStableDialogSize';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('holds the real frame through content growth and rebases only for explicit context or viewport changes', () => {
  let natural = 200;
  let width = 400;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return {
      width,
      height: Number.parseFloat(this.style.height) || natural,
      top: 0,
      bottom: natural,
      left: 0,
      right: width,
      x: 0,
      y: 0,
      toJSON() {},
    };
  });
  function Frame({ enabled = true, revision = 'first' }) {
    const stable = useStableDialogSize<HTMLDivElement>(null, enabled, revision);

    return <div data-testid="frame" ref={stable.ref} style={stable.style} />;
  }

  const view = render(<Frame />);
  const frame = screen.getByTestId('frame');
  expect(frame.style.height).toBe('200px');
  natural = 500;
  act(() => callbacks.forEach((callback) => callback([], {} as ResizeObserver)));
  expect(frame.style.height).toBe('200px');
  view.rerender(<Frame revision="user-choice" />);
  expect(frame.style.height).toBe('500px');
  natural = 600;
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  expect(frame.style.height).toBe('600px');
  natural = 450;
  width = 300;
  act(() => {
    callbacks.at(-1)!([], {} as ResizeObserver);
  });
  expect(frame.style.height).toBe('450px');
  view.rerender(<Frame enabled={false} />);
  expect(frame.style.height).toBe('');
});

describe('unmount', () => {
  it('disconnects geometry observation', () => {
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect = disconnect;
      },
    );
    function Frame() {
      const stable = useStableDialogSize<HTMLDivElement>(null, true, 'ready');

      return <div ref={stable.ref} style={stable.style} />;
    }

    const view = render(<Frame />);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
