// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePickerLayoutAnchor } from './usePickerLayoutAnchor';

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-test-portal]').forEach((node) => node.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function prepare(readonly = false, capacity = false, onActive?: (active: boolean) => void) {
  let top = 100;
  const observers = new Set<ResizeObserverCallback>();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {
        observers.add(callback);
      }
      observe() {
        observers.add(this.callback);
      }
      disconnect() {
        observers.delete(this.callback);
      }
    },
  );
  function Fixture() {
    const root = usePickerLayoutAnchor('a', onActive);

    return (
      <div data-testid="viewport" style={{ overflowY: 'auto' }}>
        <div data-testid="above" data-start-scroll-content={capacity ? '' : undefined}>
          Earlier content
        </div>
        <section data-agent-configuration="">
          <div ref={root}>
            <div data-choice-card="">
              <label data-choice-summary="">
                <input name="provider" aria-label="A" type="radio" value="a" defaultChecked />
                <span data-choice-header="">A</span>
              </label>
              <div data-choice-configuration="" data-testid="configuration" role="group">
                {readonly ? (
                  <p>Model: provider default</p>
                ) : (
                  <button id="model" aria-expanded="true" aria-controls="model-menu">
                    Model
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const viewport = document.querySelector<HTMLElement>('[data-testid="viewport"]');
    const y = this === viewport ? 0 : top - (viewport?.scrollTop ?? 0);

    return {
      top: y,
      bottom: this === viewport ? 300 : y + 32,
      left: 0,
      right: 400,
      width: 400,
      height: this === viewport ? 300 : 32,
      x: 0,
      y,
      toJSON() {
        return {};
      },
    };
  });
  const view = render(<Fixture />);
  const viewport = screen.getByTestId('viewport');
  Object.defineProperties(viewport, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 300 },
  });
  const owner = readonly ? screen.getByRole('radio') : screen.getByRole('button');
  act(() => owner.focus());
  const change = (delta: number) => {
    top += delta;
    act(() => [...observers].forEach((callback) => callback([], {} as ResizeObserver)));
  };

  return {
    view,
    viewport,
    owner,
    change,
    move: (delta: number) => {
      top += delta;
    },
  };
}

it('preserves active controls over any number of observed layout passes without a frame window', () => {
  const fixture = prepare();
  for (const delta of [76, 80, 14, -30, 200]) {
    fixture.change(delta);
  }

  expect(fixture.viewport.scrollTop).toBe(340);
  expect(fixture.owner.getBoundingClientRect().top).toBe(100);
  expect(document.activeElement).toBe(fixture.owner);
});

it('keeps owned menu wheel/touch gestures protected, while an actual viewport gesture wins', () => {
  const fixture = prepare();
  const menu = document.createElement('div');
  menu.id = 'model-menu';
  menu.setAttribute('role', 'menu');
  menu.dataset.testPortal = '';
  const item = document.createElement('button');
  item.textContent = 'Another model';
  menu.append(item);
  document.body.append(menu);
  act(() => item.focus());
  fireEvent.pointerDown(item);
  fireEvent.wheel(menu);
  fireEvent.touchMove(menu);
  fixture.change(200);
  expect(fixture.viewport.scrollTop).toBe(200);
  fireEvent.wheel(fixture.viewport);
  fireEvent.pointerDown(fixture.viewport);
  fixture.viewport.scrollTop = 90;
  fireEvent.scroll(fixture.viewport);
  fixture.change(50);
  fixture.change(70);
  expect(fixture.viewport.scrollTop).toBe(210);
  expect(fixture.owner.getBoundingClientRect().top).toBe(210);
});

it('anchors readonly provider-default information without inventing a model control', () => {
  const fixture = prepare(true);
  fixture.change(152);
  expect(fixture.viewport.scrollTop).toBe(152);
  expect(screen.getByTestId('configuration').getBoundingClientRect().top).toBe(100);
});

it('observes changes above the picker even when its own size does not change', async () => {
  const fixture = prepare();
  fixture.move(60);
  screen.getByTestId('above').textContent = 'Asynchronous context above the picker';
  await waitFor(() => expect(fixture.viewport.scrollTop).toBe(60));
});

it('releases ownership on focus departure, viewport change and unmount', () => {
  const fixture = prepare();
  const outside = document.createElement('button');
  outside.dataset.testPortal = '';
  document.body.append(outside);
  act(() => outside.focus());
  fixture.change(50);
  expect(fixture.viewport.scrollTop).toBe(0);
  act(() => fixture.owner.focus());
  fireEvent.resize(window);
  fixture.change(80);
  expect(fixture.viewport.scrollTop).toBe(0);
  fixture.view.unmount();
  fixture.change(100);
  expect(fixture.viewport.style.overflowAnchor).toBe('');
});

it('accounts for mandatory range clamping without compensating it twice', () => {
  const fixture = prepare();
  fixture.viewport.scrollTop = 500;
  fixture.move(500);
  fireEvent.scroll(fixture.viewport);
  Object.defineProperty(fixture.viewport, 'scrollHeight', { configurable: true, value: 724 });
  fixture.viewport.scrollTop = 424;
  fixture.change(-76);
  expect(fixture.viewport.scrollTop).toBe(424);
  expect(fixture.owner.getBoundingClientRect().top).toBe(100);
});

it('retains the focused readonly decision after clicking its selected provider label again', () => {
  const fixture = prepare(true);
  fireEvent.pointerDown(screen.getByText('A', { selector: 'span' }));
  expect(document.activeElement).toBe(fixture.owner);
  fixture.change(152);
  expect(screen.getByTestId('configuration').getBoundingClientRect().top).toBe(100);
  expect(fixture.viewport.scrollTop).toBe(152);
});

it('releases measured ownership when only the component width changes', () => {
  const fixture = prepare(true);
  const summary = fixture.view.container.querySelector<HTMLElement>('[data-choice-summary]')!;
  expect(summary.style.minHeight).not.toBe('');
  const root = fixture.view.container.querySelector<HTMLElement>('[data-agent-configuration]')!;
  const before = root.getBoundingClientRect();
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ ...before, width: 320 });
  fixture.change(0);
  expect(summary.style.minHeight).toBe('');
  expect(fixture.viewport.style.overflowAnchor).toBe('');
});

it('keeps the menu-to-trigger focus return owned without a timed grace window', () => {
  const fixture = prepare();
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.tabIndex = -1;
  dialog.dataset.testPortal = '';
  document.body.append(dialog);
  dialog.append(fixture.view.container);
  const menu = document.createElement('div');
  menu.id = 'model-menu';
  menu.setAttribute('role', 'menu');
  menu.dataset.testPortal = '';
  const item = document.createElement('button');
  menu.append(item);
  document.body.append(menu);
  act(() => item.focus());
  fixture.owner.setAttribute('aria-expanded', 'false');
  menu.remove();
  expect(document.activeElement).toBe(document.body);
  fixture.change(40);
  act(() => dialog.focus());
  fixture.change(40);
  expect(fixture.owner.getBoundingClientRect().top).toBe(100);
  act(() => fixture.owner.focus());
  expect(document.activeElement).toBe(fixture.owner);
  fireEvent.blur(window);
  expect(fixture.viewport.style.overflowAnchor).toBe('');
});

it('retains the requested position through a synchronous host-height clamp', () => {
  const fixture = prepare(false, true);
  const content = screen.getByTestId('above');
  const measureMock = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const measure = measureMock.getMockImplementation()!;
  measureMock.mockImplementation(function (this: HTMLElement) {
    const rect = measure.call(this);

    return this === content
      ? { ...rect, height: Number.parseFloat(content.style.minHeight) || 32 }
      : rect;
  });
  let height = 300;
  let position = 0;
  let settling = true;
  Object.defineProperties(fixture.viewport, {
    clientHeight: { configurable: true, get: () => height },
    scrollHeight: {
      configurable: true,
      get: () => Math.max(height, (Number.parseFloat(content.style.minHeight) || 32) + 32),
    },
    scrollTop: {
      configurable: true,
      get: () => position,
      set: (next: number) => {
        if (settling && next > 0) {
          height = 325;
          settling = false;
        }

        position = Math.max(0, Math.min(next, fixture.viewport.scrollHeight - height));
      },
    },
  });
  fixture.change(32);
  expect(position).toBe(7);
  fixture.change(0);
  expect(position).toBe(32);
  expect(fixture.owner.getBoundingClientRect().top).toBe(100);
});

it('reports real interaction ownership and releases it after geometry cleanup', () => {
  const active = vi.fn();
  const fixture = prepare(false, false, active);
  expect(active).toHaveBeenLastCalledWith(true);
  fixture.change(40);
  expect(active).toHaveBeenLastCalledWith(true);
  const outside = document.createElement('button');
  outside.dataset.testPortal = '';
  document.body.append(outside);
  act(() => outside.focus());
  expect(active).toHaveBeenLastCalledWith(false);
  expect(fixture.viewport.style.overflowAnchor).toBe('');
  expect(screen.getByText('A', { selector: 'span' }).closest('label')!.style.minHeight).toBe('');
});

it('keeps an outside pointer target stable until its click is dispatched', () => {
  const active = vi.fn();
  const action = vi.fn();
  const fixture = prepare(false, false, active);
  const outside = document.createElement('button');
  outside.dataset.testPortal = '';
  outside.onclick = action;
  document.body.append(outside);
  fireEvent.pointerDown(outside);
  act(() => outside.focus());
  fixture.change(0);
  expect(active).toHaveBeenLastCalledWith(true);
  fireEvent.click(outside);
  expect(action).toHaveBeenCalledOnce();
  expect(active).toHaveBeenLastCalledWith(false);
  expect(fixture.viewport.style.overflowAnchor).toBe('');
});
