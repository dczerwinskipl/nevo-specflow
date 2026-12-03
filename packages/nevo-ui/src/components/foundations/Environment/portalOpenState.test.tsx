// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { withPortalOpenState } from './portalOpenState';
import { usePortalScope } from './usePortalScope';

const PrimitiveState = createContext({ open: false, change: (_: boolean) => {} });
function Primitive({
  open = false,
  onOpenChange = () => {},
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <PrimitiveState.Provider value={{ open, change: onOpenChange }}>
      {children}
    </PrimitiveState.Provider>
  );
}

const Root = withPortalOpenState(Primitive);

function Content({
  mounted,
  forceMount = false,
}: {
  mounted: (node: HTMLDivElement) => void;
  forceMount?: boolean;
}) {
  const state = useContext(PrimitiveState);
  const scope = usePortalScope<HTMLDivElement>(
    (node) => {
      if (node) {
        mounted(node);
      }
    },
    { forceMount },
  );

  return (
    <>
      <button onClick={() => state.change(!state.open)}>Toggle</button>
      {scope.source}
      {scope.ready &&
        (state.open || forceMount) &&
        createPortal(
          <div data-testid="surface" {...scope.attributes} style={scope.style} ref={scope.ref} />,
          document.body,
        )}
    </>
  );
}

afterEach(cleanup);

it('does not prepare an independently closed child when its enclosing root opens', () => {
  const firstScopes: string[] = [];
  function IndependentContent({ open }: { open: boolean }) {
    const scope = usePortalScope<HTMLDivElement>(
      (node) => {
        if (node) {
          firstScopes.push(node.style.getPropertyValue('--color-brand-primary'));
        }
      },
      { open },
    );

    return (
      <>
        {scope.source}
        {open &&
          scope.ready &&
          createPortal(
            <div {...scope.attributes} style={scope.style} ref={scope.ref} />,
            document.body,
          )}
      </>
    );
  }

  const fixture = (outer: boolean, inner: boolean, brand: string) => (
    <Root open={outer}>
      <div style={{ '--color-brand-primary': brand } as CSSProperties}>
        <IndependentContent open={inner} />
      </div>
    </Root>
  );
  const view = render(fixture(false, false, '#1687ff'));
  view.rerender(fixture(true, false, '#1687ff'));
  view.rerender(fixture(true, false, '#7c3aed'));
  view.rerender(fixture(true, true, '#7c3aed'));
  expect(firstScopes.length).toBeGreaterThan(0);
  expect(firstScopes.every((scope) => scope === '#7c3aed')).toBe(true);
});

it('prepares defaultOpen before the first surface ref, without emitting onOpenChange', () => {
  const changed = vi.fn();
  const mounted = vi.fn((node: HTMLDivElement) => {
    expect(node.dataset.nevoTheme).toBe('light');
    expect(node.style.getPropertyValue('--color-brand-primary')).toBe('#1687ff');
  });
  render(
    <div data-nevo-theme="light" style={{ '--color-brand-primary': '#1687ff' } as CSSProperties}>
      <Root defaultOpen onOpenChange={changed}>
        <Content mounted={mounted} />
      </Root>
    </div>,
  );
  expect(mounted).toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Toggle'));
  expect(screen.queryByTestId('surface')).toBeNull();
  expect(changed.mock.calls).toEqual([[false]]);
  fireEvent.click(screen.getByText('Toggle'));
  expect(screen.getByTestId('surface')).toBeTruthy();
  expect(changed.mock.calls).toEqual([[false], [true]]);
});

it('preserves controlled refusal and opens only when the owner changes open', () => {
  const changed = vi.fn();
  const mounted = vi.fn();
  const fixture = (open: boolean) => (
    <Root open={open} onOpenChange={changed}>
      <Content mounted={mounted} />
    </Root>
  );
  const view = render(fixture(false));
  fireEvent.click(screen.getByText('Toggle'));
  expect(changed.mock.calls).toEqual([[true]]);
  expect(screen.queryByTestId('surface')).toBeNull();
  view.rerender(fixture(true));
  expect(screen.getByTestId('surface')).toBeTruthy();
  fireEvent.click(screen.getByText('Toggle'));
  expect(changed.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByTestId('surface')).toBeTruthy();
});

it('prepares force-mounted closed content without changing open or remounting on close', () => {
  const changed = vi.fn();
  const mounted = vi.fn((node: HTMLDivElement) => expect(node.dataset.nevoTheme).toBe('light'));
  const fixture = (open: boolean) => (
    <div data-nevo-theme="light">
      <Root open={open} onOpenChange={changed}>
        <Content forceMount mounted={mounted} />
      </Root>
    </div>
  );
  const view = render(fixture(false));
  const initial = screen.getByTestId('surface');
  view.rerender(fixture(true));
  view.rerender(fixture(false));
  expect(screen.getByTestId('surface')).toBe(initial);
  expect(changed).not.toHaveBeenCalled();
});
