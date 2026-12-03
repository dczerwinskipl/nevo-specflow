// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { createRef, type CSSProperties, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brandScopeStyle } from '../../../design-system/brand';
import { DEFAULT_THEME } from '../../../design-system/themes';
import { portalBrandInputs, readPortalScope, usePortalScope } from './usePortalScope';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-nevo-theme');
  vi.restoreAllMocks();
});

function PortalFixture({
  open = true,
  brand = '#1687ff',
  theme = 'light',
  forwardedRef,
}: {
  open?: boolean;
  brand?: string;
  theme?: string;
  forwardedRef?: Ref<HTMLDivElement>;
}) {
  const scope = usePortalScope(forwardedRef);

  return (
    <div data-nevo-theme={theme} style={{ '--color-brand-primary': brand } as CSSProperties}>
      {scope.source}
      {open &&
        createPortal(
          <div data-testid="surface" ref={scope.ref} {...scope.attributes} style={scope.style} />,
          document.body,
        )}
    </div>
  );
}

describe('portal environment scope', () => {
  it('includes every canonical brand input without running another colour derivation on open', () => {
    expect(portalBrandInputs).toEqual(expect.arrayContaining(Object.keys(brandScopeStyle())));
  });

  it('uses the nearest valid raw theme scope, with the canonical default when none exists', () => {
    const ancestor = document.createElement('div');
    const nested = document.createElement('div');
    const source = document.createElement('div');
    ancestor.setAttribute('data-nevo-theme', 'light');
    nested.setAttribute('data-nevo-theme', 'unrecognised');
    ancestor.append(nested);
    nested.append(source);
    expect(readPortalScope(source).theme).toBe('light');
    source.setAttribute('data-nevo-theme', 'dark');
    expect(readPortalScope(source).theme).toBe('dark');
    source.removeAttribute('data-nevo-theme');
    ancestor.removeAttribute('data-nevo-theme');
    expect(readPortalScope(source).theme).toBe(DEFAULT_THEME);
  });

  it('copies effective brand overrides as well as the brand seed', () => {
    const view = render(
      <div
        style={
          {
            '--color-brand-primary': '#1687ff',
            '--color-action-primary': 'rgb(10, 20, 30)',
            '--color-focus-ring': 'rgb(40, 50, 60)',
            '--color-surface-primary': 'rgb(70, 80, 90)',
          } as CSSProperties
        }
      />,
    );
    const source = view.container.firstElementChild as HTMLElement;
    expect(readPortalScope(source).style).toMatchObject({
      '--color-brand-primary': '#1687ff',
      '--color-action-primary': 'rgb(10, 20, 30)',
      '--color-focus-ring': 'rgb(40, 50, 60)',
      '--color-surface-primary': 'rgb(70, 80, 90)',
    });
  });

  it('supplies a default-open surface before layout effects return and keeps it under body', () => {
    const forwardedRef = createRef<HTMLDivElement>();
    render(<PortalFixture forwardedRef={forwardedRef} />);
    const surface = screen.getByTestId('surface');
    expect(surface.parentElement).toBe(document.body);
    expect(surface.getAttribute('data-nevo-theme')).toBe('light');
    expect(surface.style.getPropertyValue('--color-brand-primary')).toBe('#1687ff');
    expect(forwardedRef.current).toBe(surface);
  });

  it('follows changes to raw DOM theme and brand while the surface stays mounted', async () => {
    const view = render(<PortalFixture />);
    const surface = screen.getByTestId('surface');
    const source = view.container.firstElementChild as HTMLElement;
    await act(async () => {
      source.setAttribute('data-nevo-theme', 'dark');
      source.style.setProperty('--color-brand-primary', '#7c3aed');
      await Promise.resolve();
    });
    expect(screen.getByTestId('surface')).toBe(surface);
    expect(surface.getAttribute('data-nevo-theme')).toBe('dark');
    expect(surface.style.getPropertyValue('--color-brand-primary')).toBe('#7c3aed');
  });

  it('observes only active ancestors and disconnects when the surface closes', () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const forwardedRef = createRef<HTMLDivElement>();
    const view = render(<PortalFixture forwardedRef={forwardedRef} />);
    expect(observe).toHaveBeenCalled();
    for (const [node, options] of observe.mock.calls) {
      expect((node as HTMLElement).contains(view.container.querySelector('template'))).toBe(true);
      expect(options).toMatchObject({ attributes: true });
      expect(options?.subtree).toBeUndefined();
    }

    view.rerender(<PortalFixture open={false} forwardedRef={forwardedRef} />);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(forwardedRef.current).toBeNull();
    expect(screen.queryByTestId('surface')).toBeNull();
  });

  it('does not observe closed surfaces and preserves callback-ref cleanup', () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const cleanupRef = vi.fn();
    const forwardedRef = vi.fn((node: HTMLDivElement | null) => (node ? cleanupRef : undefined));
    const view = render(<PortalFixture open={false} forwardedRef={forwardedRef} />);
    expect(observe).not.toHaveBeenCalled();
    view.rerender(<PortalFixture forwardedRef={forwardedRef} />);
    expect(observe).toHaveBeenCalled();
    view.unmount();
    expect(cleanupRef).toHaveBeenCalledOnce();
  });
});
