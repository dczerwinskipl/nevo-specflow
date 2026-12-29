import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastProvider, ToastViewport, type ToastViewportPlacement } from './Toast';

const placements: readonly ToastViewportPlacement[] = [
  'bottom-start',
  'bottom-center',
  'bottom-end',
  'top-start',
  'top-center',
  'top-end',
];

describe('Toast', () => {
  it('renders a viewport host with bottom-end as the default placement', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ToastViewport />
      </ToastProvider>,
    );

    expect(html).toContain('<ol');
    expect(html).toContain('data-placement="bottom-end"');
    expect(html).toContain('right-0');
    expect(html).toContain('bottom-[var(--toast-viewport-offset-bottom,0px)]');
    expect(html).toContain('pb-[calc(1rem+env(safe-area-inset-bottom))]');
    expect(html).toContain('pl-[calc(1rem+env(safe-area-inset-left))]');
    expect(html).toContain('pr-[calc(1rem+env(safe-area-inset-right))]');
  });

  it.each(placements)('supports placement="%s" with safe-area-aware padding', (placement) => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ToastViewport placement={placement} />
      </ToastProvider>,
    );

    expect(html).toContain(`data-placement="${placement}"`);

    if (placement.startsWith('top-')) {
      expect(html).toContain('top-[var(--toast-viewport-offset-top,0px)]');
      expect(html).toContain('pt-[calc(1rem+env(safe-area-inset-top))]');
    } else {
      expect(html).toContain('bottom-[var(--toast-viewport-offset-bottom,0px)]');
      expect(html).toContain('pb-[calc(1rem+env(safe-area-inset-bottom))]');
    }

    if (placement.endsWith('-start')) {
      expect(html).toContain('left-0');
    } else if (placement.endsWith('-end')) {
      expect(html).toContain('right-0');
    } else {
      expect(html).toContain('left-1/2 -translate-x-1/2');
    }
  });

  it('maps offsetTop and offsetBottom props to CSS custom properties', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ToastViewport placement="top-end" offsetTop={72} offsetBottom="3.5rem" />
      </ToastProvider>,
    );

    expect(html).toContain('--toast-viewport-offset-top:72px');
    expect(html).toContain('--toast-viewport-offset-bottom:3.5rem');
  });
});
