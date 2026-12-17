// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RendererWindow } from './rendererWindow';

/* The window's two IntersectionObservers, by their margin: `enter` (1 viewport) and `leave` (3). */
const observers = new Map<
  string,
  { callback: IntersectionObserverCallback; observed: Set<Element> }
>();

class TestIntersectionObserver {
  private readonly own: { callback: IntersectionObserverCallback; observed: Set<Element> };
  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
    this.own = { callback, observed: new Set() };
    observers.set(options.rootMargin === '100% 0px' ? 'enter' : 'leave', this.own);
  }
  observe(element: Element) {
    this.own.observed.add(element);
  }
  unobserve(element: Element) {
    this.own.observed.delete(element);
  }
  disconnect() {
    this.own.observed.clear();
  }
}

function notice(kind: 'enter' | 'leave', target: Element, isIntersecting: boolean) {
  const observer = observers.get(kind)!;
  observer.callback(
    [{ target, isIntersecting } as unknown as IntersectionObserverEntry],
    observer as unknown as IntersectionObserver,
  );
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
  observers.clear();
  document.body.replaceChildren();
});

function body() {
  const element = document.createElement('div');
  const button = document.createElement('button');
  element.append(button);
  document.body.append(element);

  return { element, button };
}

describe('RendererWindow', () => {
  it('renders a body once it comes near and unmounts it once it went far', () => {
    const renderers = new RendererWindow();
    renderers.connect(document.body);
    const { element } = body();
    const changes: boolean[] = [];
    renderers.watch(element, (rendered) => changes.push(rendered));

    // Only the enter observer follows a body that is not rendered.
    expect(observers.get('leave')!.observed.has(element)).toBe(false);
    notice('enter', element, true);
    expect(observers.get('leave')!.observed.has(element)).toBe(true);
    // Leaving the enter margin is not leaving the window.
    notice('enter', element, false);
    expect(changes).toEqual([true]);
    notice('leave', element, false);
    expect(changes).toEqual([true, false]);
    expect(observers.get('leave')!.observed.has(element)).toBe(false);
    notice('enter', element, true);
    expect(changes).toEqual([true, false, true]);
  });

  it('keeps a far body rendered while it holds the focus or the selection', () => {
    const renderers = new RendererWindow();
    renderers.connect(document.body);
    const { element, button } = body();
    const changes: boolean[] = [];
    renderers.watch(element, (rendered) => changes.push(rendered));
    notice('enter', element, true);

    button.focus();
    notice('leave', element, false);
    expect(changes).toEqual([true]);
    button.blur();
    button.textContent = 'line';
    const range = document.createRange();
    range.selectNodeContents(button);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    notice('enter', element, false);
    expect(changes).toEqual([true]);

    // Released by the next notice of either observer once the reader left it.
    document.getSelection()!.removeAllRanges();
    notice('enter', element, false);
    expect(changes).toEqual([true, false]);
  });

  it('gives a far diff the height it rendered at and its scroll positions in the same layout back once', () => {
    const renderers = new RendererWindow();
    expect(renderers.heightOf('a.ts', 'unified:false:false')).toBeUndefined();

    let report: ResizeObserverCallback = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          report = callback;
        }
        observe() {
          return undefined;
        }
        unobserve() {
          return undefined;
        }
      },
    );
    const { element } = body();
    const stop = renderers.measure(element, 'a.ts', 'unified:false:false');
    report(
      [{ target: element, borderBoxSize: [{ blockSize: 432 }] } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    expect(renderers.heightOf('a.ts', 'unified:false:false')).toBe(432);

    // Remounted, but its contents still skipped by the browser: the size it was given is not its own.
    const contents = document.createElement('div');
    let skipped = true;
    contents.checkVisibility = () => !skipped;
    element.prepend(contents);
    report(
      [{ target: element, borderBoxSize: [{ blockSize: 300 }] } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    expect(renderers.heightOf('a.ts', 'unified:false:false')).toBe(432);
    skipped = false;
    report(
      [{ target: element, borderBoxSize: [{ blockSize: 440 }] } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    stop();
    expect(renderers.heightOf('a.ts', 'unified:false:false')).toBe(440);
    expect(renderers.heightOf('a.ts', 'split:false:false')).toBeUndefined();

    renderers.keepScroll('a.ts', 'unified:false:false', [0, 0]);
    expect(renderers.takeScroll('a.ts', 'unified:false:false')).toBeUndefined();
    renderers.keepScroll('a.ts', 'unified:false:false', [120, 40]);
    expect(renderers.takeScroll('a.ts', 'unified:false:false')).toEqual([120, 40]);
    expect(renderers.takeScroll('a.ts', 'unified:false:false')).toBeUndefined();
    // Another layout lays the lines out differently: it starts at the left.
    renderers.keepScroll('a.ts', 'unified:false:false', [120, 40]);
    expect(renderers.takeScroll('a.ts', 'unified:true:false')).toBeUndefined();
    expect(renderers.takeScroll('a.ts', 'unified:false:false')).toBeUndefined();
  });
});
