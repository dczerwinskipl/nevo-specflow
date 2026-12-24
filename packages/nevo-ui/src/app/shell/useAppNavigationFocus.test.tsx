// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DrawerTrigger } from '../../components/overlays/Drawer';
import { AppShell } from './AppShell';
import { useAppNavigationFocus, type AppNavigationCommit } from './useAppNavigationFocus';

const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  cleanup();
  scrollIntoView.mockClear();
  vi.unstubAllGlobals();
});

let commit: (value: AppNavigationCommit) => void;

function Page() {
  commit = useAppNavigationFocus();

  return (
    <div data-workspace-active="true">
      <DrawerTrigger>Open navigation</DrawerTrigger>
      <h1 tabIndex={-1}>Users</h1>
      <section id="recent" tabIndex={-1}>
        Recent
      </section>
    </div>
  );
}

function renderPage({ open }: { open: boolean }) {
  render(
    <AppShell navigation={<nav aria-label="Product">Links</nav>}>
      <Page />
    </AppShell>,
  );
  const opener = screen.getByRole('button', { name: 'Open navigation' });
  opener.focus();
  if (open) {
    fireEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeDefined();
  }

  return opener;
}

async function expectFocusAfter(value: AppNavigationCommit, target: () => HTMLElement) {
  act(() => commit(value));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(target()));
}

describe('useAppNavigationFocus', () => {
  it('closes the Drawer and focuses the title of the new page', async () => {
    renderPage({ open: true });
    await expectFocusAfter({ pathChanged: true }, () => screen.getByRole('heading'));
  });

  it('focuses the section the hash names', async () => {
    renderPage({ open: true });
    await expectFocusAfter({ pathChanged: false, hashChanged: true, hash: 'recent' }, () =>
      screen.getByText('Recent'),
    );
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it('focuses the page title when the page has no section of that name', async () => {
    renderPage({ open: true });
    await expectFocusAfter({ pathChanged: true, hash: 'missing' }, () =>
      screen.getByRole('heading'),
    );
  });

  it('returns the focus to the opener when only the query changed', async () => {
    const opener = renderPage({ open: true });
    await expectFocusAfter({ pathChanged: false, hash: 'recent' }, () => opener);
  });

  it('leaves the focus alone while the Drawer is closed', () => {
    const opener = renderPage({ open: false });
    act(() => commit({ pathChanged: true }));
    expect(document.activeElement).toBe(opener);
  });
});
