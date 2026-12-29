// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OverviewVisitScroll } from './OverviewVisitScroll';
import { WorkspaceVisitScroll } from '../../../app/navigation/WorkspaceVisitScroll';

const state = vi.hoisted(() => ({
  scroller: undefined as HTMLElement | undefined,
  bodyScroller: null as HTMLElement | null,
  remembered: undefined as { scrollY: number } | undefined,
}));

vi.mock('@nevo/ui', () => ({
  useWorkspacePrimaryScroll: () => state.scroller,
  useWorkspaceBodyScroll: () => state.bodyScroller,
}));
vi.mock('@tanstack/react-router', () => ({
  useElementScrollRestoration: () => state.remembered,
  useRouterState: () => false,
}));

let resized: (() => void)[] = [];

class FakeResizeObserver {
  private readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
  }
  observe() {
    resized.push(this.callback);
  }
  disconnect() {
    resized = resized.filter((callback) => callback !== this.callback);
  }
}

describe('OverviewVisitScroll', () => {
  beforeEach(() => {
    resized = [];
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const scroller = document.createElement('div');
    scroller.appendChild(document.createElement('section'));
    state.scroller = scroller;
    state.bodyScroller = null;
    state.remembered = { scrollY: 300 };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('re-applies the remembered position while late sections grow', () => {
    render(<OverviewVisitScroll />);
    expect(state.scroller?.scrollTop).toBe(300);

    state.scroller!.scrollTop = 0;
    act(() => resized.forEach((callback) => callback()));
    expect(state.scroller?.scrollTop).toBe(300);
  });

  it('never re-applies after the reader acts, even when late data re-renders the visit', () => {
    const view = render(<OverviewVisitScroll />);
    const scroller = state.scroller!;

    act(() => {
      scroller.dispatchEvent(new Event('wheel'));
    });
    scroller.scrollTop = 40;
    act(() => resized.forEach((callback) => callback()));
    expect(scroller.scrollTop).toBe(40);

    // A late refresh hands the router's newer remembered position to the same visit.
    state.remembered = { scrollY: 500 };
    view.rerender(<OverviewVisitScroll />);
    act(() => resized.forEach((callback) => callback()));
    expect(scroller.scrollTop).toBe(40);
  });

  it('resets scrollTop to 0 when unremembered and resetWhenUnremembered is set', () => {
    state.remembered = undefined;
    state.scroller!.scrollTop = 240;
    render(<WorkspaceVisitScroll id="specification-task" resetWhenUnremembered />);
    expect(state.scroller?.scrollTop).toBe(0);
  });

  it('falls back to useWorkspaceBodyScroll on split layout and cleans up attribute on unmount', () => {
    state.scroller = undefined;
    const bodyScroller = document.createElement('div');
    bodyScroller.appendChild(document.createElement('section'));
    state.bodyScroller = bodyScroller;
    state.remembered = { scrollY: 180 };

    const view = render(<WorkspaceVisitScroll id="specification-tasks" />);
    expect(bodyScroller.getAttribute('data-scroll-restoration-id')).toBe('specification-tasks');
    expect(bodyScroller.scrollTop).toBe(180);

    view.unmount();
    expect(bodyScroller.hasAttribute('data-scroll-restoration-id')).toBe(false);
  });

  it('restores title focus at most once and never steals focus after user interaction', () => {
    const title = document.createElement('h1');
    title.setAttribute('data-page-title', '');
    title.tabIndex = -1;
    const otherControl = document.createElement('button');
    state.scroller!.appendChild(title);
    state.scroller!.appendChild(otherControl);
    document.body.appendChild(state.scroller!);

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);

      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const view = render(<OverviewVisitScroll />);
    expect(document.activeElement).toBe(title);

    otherControl.focus();
    expect(document.activeElement).toBe(otherControl);

    // Late refresh updates remembered scrollY: focus must NOT jump back to title.
    state.remembered = { scrollY: 450 };
    view.rerender(<OverviewVisitScroll />);
    expect(document.activeElement).toBe(otherControl);
    state.scroller!.remove();
  });

  it('does not steal focus on focusTitle once the reader has interacted, even without remembered scroll', () => {
    state.remembered = undefined;
    const title = document.createElement('h1');
    title.setAttribute('data-page-title', '');
    title.tabIndex = -1;
    const otherControl = document.createElement('button');
    state.scroller!.appendChild(title);
    state.scroller!.appendChild(otherControl);
    document.body.appendChild(state.scroller!);

    let queued: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued = cb;

      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<WorkspaceVisitScroll id="specification-overview" />);
    // Reader interacts before the rAF callback fires.
    act(() => {
      state.scroller!.dispatchEvent(new Event('pointerdown'));
      otherControl.focus();
      queued?.(0);
    });
    expect(document.activeElement).toBe(otherControl);
    state.scroller!.remove();
  });
});
