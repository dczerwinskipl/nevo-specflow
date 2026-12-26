// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogBody } from './Dialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom has no layout: where the visible body and its content end is given per test. */
function layout(element: HTMLElement, contentHeight: () => number) {
  const box = (bottom: number) => ({ top: 0, bottom }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this === element ? box(200) : box(contentHeight() - element.scrollTop);
  });
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const scrollTo = (body: HTMLElement, top: number) => {
  Object.defineProperty(body, 'scrollTop', { configurable: true, value: top });
  act(() => void body.dispatchEvent(new Event('scroll')));
};

describe('DialogBody "more below" edge', () => {
  it('works without ResizeObserver and follows replaced content', async () => {
    expect(typeof ResizeObserver).toBe('undefined');
    let height = 100;
    const view = render(
      <DialogBody data-testid="body">
        <p>Short</p>
      </DialogBody>,
    );
    const body = view.getByTestId('body');
    layout(body, () => height);
    expect(body.hasAttribute('data-more')).toBe(false);
    // The content is replaced by a taller one: the edge appears without any scroll or resize event.
    height = 900;
    view.rerender(
      <DialogBody data-testid="body">
        <ul>
          <li>Long</li>
        </ul>
      </DialogBody>,
    );
    await settle();
    expect(body.getAttribute('data-more')).toBe('true');
    expect(body.hasAttribute('data-fits')).toBe(false);
    // Scrolled to the end, the edge goes; the body still scrolls.
    scrollTo(body, 700);
    expect(body.hasAttribute('data-more')).toBe(false);
    expect(body.hasAttribute('data-fits')).toBe(false);
  });

  it('does not scroll while the content fits, also under a touch area that reaches out of it', async () => {
    const view = render(
      <DialogBody data-testid="body">
        <p>Show commits</p>
      </DialogBody>,
    );
    const body = view.getByTestId('body');
    // The line ends inside the body; the touch area of its action makes the scroll height larger.
    layout(body, () => 199);
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 199 });
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 210 });
    scrollTo(body, 0);
    expect(body.hasAttribute('data-more')).toBe(false);
    expect(body.getAttribute('data-fits')).toBe('true');
  });

  it('does not count its reach into the space above the footer as room for content', () => {
    const view = render(
      <DialogBody data-testid="body" style={{ marginBottom: -12 }}>
        <p>Show commits</p>
      </DialogBody>,
    );
    const body = view.getByTestId('body');
    // The box ends at 200, the room for content 12 px above it.
    layout(body, () => 195);
    scrollTo(body, 0);
    expect(body.getAttribute('data-more')).toBe('true');
    expect(body.hasAttribute('data-fits')).toBe(false);
  });

  it('measures a body of text alone by its scroll height', () => {
    const view = render(<DialogBody data-testid="body">A long text</DialogBody>);
    const body = view.getByTestId('body');
    layout(body, () => 0);
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 900 });
    scrollTo(body, 0);
    expect(body.getAttribute('data-more')).toBe('true');
  });

  it('disconnects its observers and listener when it unmounts', () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const view = render(<DialogBody data-testid="body">Text</DialogBody>);
    const remove = vi.spyOn(view.getByTestId('body'), 'removeEventListener');
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function));
  });
});
