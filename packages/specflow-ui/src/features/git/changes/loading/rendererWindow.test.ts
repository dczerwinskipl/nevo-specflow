// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RendererWindow, diffLayout } from './rendererWindow';

/*
 * The window's two IntersectionObservers, made in pairs: `enter` (1 viewport) first, then `leave`
 * (3). `made` keeps every one made, with its margin.
 */
interface Observed {
  readonly callback: IntersectionObserverCallback;
  readonly observed: Set<Element>;
  readonly margin: string | undefined;
}
const observers = new Map<'enter' | 'leave', Observed>();
const made: Observed[] = [];

class TestIntersectionObserver {
  private readonly own: Observed;
  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
    this.own = { callback, observed: new Set(), margin: options.rootMargin };
    observers.set(made.length % 2 === 0 ? 'enter' : 'leave', this.own);
    made.push(this.own);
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
  made.length = 0;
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

  it('measures the window in heights of the scroll container, whatever its width', () => {
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resized = () => callback([], this as unknown as ResizeObserver);
        }
        observe() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      },
    );
    const panel = (width: number, height: { value: number }) => {
      const root = document.createElement('div');
      Object.defineProperty(root, 'clientWidth', { get: () => width });
      Object.defineProperty(root, 'clientHeight', { get: () => height.value });

      return root;
    };

    const margins = () => made.slice(-2).map((observer) => observer.margin);

    // A phone: tall and narrow.
    new RendererWindow().connect(panel(390, { value: 780 }));
    expect(margins()).toEqual(['780px 0px', '2340px 0px']);

    // A wide, short pane.
    const height = { value: 800 };
    const renderers = new RendererWindow();
    const { element } = body();
    renderers.watch(element, () => undefined);
    renderers.connect(panel(1600, height));
    expect(margins()).toEqual(['800px 0px', '2400px 0px']);
    notice('enter', element, true);

    // Its height changes: both observers are made again, with the same bodies.
    height.value = 500;
    resized();
    expect(made).toHaveLength(6);
    expect(margins()).toEqual(['500px 0px', '1500px 0px']);
    expect(made[2]!.observed.size).toBe(0);
    expect(made[3]!.observed.size).toBe(0);
    expect(observers.get('enter')!.observed.has(element)).toBe(true);
    expect(observers.get('leave')!.observed.has(element)).toBe(true);

    // A change of width alone keeps them.
    resized();
    expect(made).toHaveLength(6);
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

  describe('measurements kept in the tab state', () => {
    const layout = diffLayout('read-1', 900, 'unified', false);

    /** A window that measured a.ts at 432 px and kept a.ts's horizontal scroll, in `layout`. */
    function measured() {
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
      const renderers = new RendererWindow();
      const { element } = body();
      renderers.measure(element, 'a.ts', layout);
      report(
        [
          {
            target: element,
            borderBoxSize: [{ blockSize: 432 }],
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
      renderers.keepScroll('a.ts', layout, [120]);

      return renderers;
    }

    it('survive a tab switch: the next window of the list starts from them', () => {
      const shownAgain = new RendererWindow(measured().geometry);

      expect(shownAgain.heightOf('a.ts', layout)).toBe(432);
      expect(shownAgain.takeScroll('a.ts', layout)).toEqual([120]);
      // A sub-pixel difference of the width is the same layout.
      expect(shownAgain.heightOf('a.ts', diffLayout('read-1', 900.4, 'unified', false))).toBe(432);
    });

    it.each([
      ['the width', diffLayout('read-1', 640, 'unified', false)],
      ['Wrap', diffLayout('read-1', 900, 'unified', true)],
      ['the mode', diffLayout('read-1', 900, 'split', false)],
      ['the read', diffLayout('read-2', 900, 'unified', false)],
    ])('are not used once %s changed', (_change, changed) => {
      const shownAgain = new RendererWindow(measured().geometry);

      expect(shownAgain.heightOf('a.ts', changed)).toBeUndefined();
      expect(shownAgain.takeScroll('a.ts', changed)).toBeUndefined();
    });
  });
});
