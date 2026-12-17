// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardAvoidance } from '../../behaviors/useVisualViewportInset';
import { useStableDialogSize } from './useStableDialogSize';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  natural = 225;
  act(() => callbacks.at(-1)!([], {} as ResizeObserver));
  expect(frame.style.height).toBe('450px');
  view.rerender(<Frame enabled={false} />);
  expect(frame.style.height).toBe('');
  expect(frame.getBoundingClientRect().height).toBe(225);
  view.rerender(<Frame />);
  expect(frame.style.height).toBe('225px');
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

it('remeasures after committed keyboard constraints, including their removal', () => {
  vi.useFakeTimers();
  const viewport = new EventTarget() as EventTarget & {
    height: number;
    offsetTop: number;
    scale: number;
  };
  viewport.height = window.innerHeight;
  viewport.offsetTop = 0;
  viewport.scale = 1;
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const height = Math.min(
      Number.parseFloat(this.style.height) || 600,
      Number.parseFloat(this.style.maxHeight) || Infinity,
    );

    return {
      top: 0,
      bottom: height,
      left: 0,
      right: 400,
      x: 0,
      y: 0,
      width: 400,
      height,
      toJSON() {
        return {};
      },
    };
  });
  function Frame() {
    const stable = useStableDialogSize<HTMLDivElement>(null, true, 'same-context');
    const keyboard = useKeyboardAvoidance(stable.ref, { mode: 'center' });

    return (
      <div data-testid="frame" ref={keyboard.ref} style={{ ...stable.style, ...keyboard.style }} />
    );
  }

  render(<Frame />);
  const frame = screen.getByTestId('frame');
  expect(frame.getBoundingClientRect().height).toBe(600);
  for (const available of [300, 400]) {
    act(() => {
      viewport.height = available;
      viewport.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(20);
    });
    expect(frame.getBoundingClientRect().height).toBe(available - 32);
    act(() => {
      viewport.height = window.innerHeight;
      viewport.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(20);
    });
    expect(frame.style.maxHeight).toBe('');
    expect(frame.getBoundingClientRect().height).toBe(600);
  }
});
