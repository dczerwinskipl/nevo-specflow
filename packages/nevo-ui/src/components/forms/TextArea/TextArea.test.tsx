// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextArea, autoGrowMetrics } from './TextArea';

describe('TextArea', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('preserves native textarea and disabled semantics', () => {
    const markup = renderToStaticMarkup(
      <TextArea aria-label="Note" disabled onChange={() => undefined} value="Context" />,
    );
    expect(markup.startsWith('<textarea')).toBe(true);
    expect(markup).toContain('aria-label="Note"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('Context');
  });

  it('bounds auto-grow height and reports internal overflow', () => {
    expect(autoGrowMetrics(42, 20, 12, 2, 4)).toEqual({ height: 52, overflowing: false });
    expect(autoGrowMetrics(140, 20, 12, 2, 4)).toEqual({ height: 92, overflowing: true });
    expect(autoGrowMetrics(42, 20, 12, 4, 2)).toEqual({ height: 92, overflowing: false });
  });

  it('grows again when another width breaks its lines elsewhere', () => {
    let resized = () => {};

    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(20);
    render(<TextArea aria-label="Title" autoGrow minRows={1} readOnly value="A long title" />);
    const area = screen.getByRole('textbox', { name: 'Title' });
    expect(area.style.height).toBe('20px');

    height.mockReturnValue(60);
    act(() => resized());
    // Its own height is no reason.
    expect(area.style.height).toBe('20px');
    width.mockReturnValue(150);
    act(() => resized());
    expect(area.style.height).toBe('60px');
  });
});
