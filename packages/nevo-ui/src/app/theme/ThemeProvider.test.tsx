// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeProvider, useTheme } from './ThemeProvider';

let prefersLight = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  prefersLight = false;
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    get matches() {
      return prefersLight;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
});

afterEach(() => {
  cleanup();
  listeners.clear();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-nevo-theme');
  vi.unstubAllGlobals();
});

function Probe() {
  const { preference, resolvedTheme, setPreference } = useTheme();

  return (
    <>
      <output>{`${preference}/${resolvedTheme}`}</output>
      <button type="button" onClick={() => setPreference('light')}>
        light
      </button>
      <button type="button" onClick={() => setPreference('system')}>
        system
      </button>
    </>
  );
}

const renderProbe = () =>
  render(
    <ThemeProvider storageKey="test.theme">
      <Probe />
    </ThemeProvider>,
  );

describe('ThemeProvider', () => {
  it('defaults to dark and persists the chosen preference', () => {
    renderProbe();
    expect(screen.getByRole('status').textContent).toBe('dark/dark');
    expect(document.documentElement.dataset.nevoTheme).toBe('dark');

    act(() => screen.getByRole('button', { name: 'light' }).click());
    expect(screen.getByRole('status').textContent).toBe('light/light');
    expect(window.localStorage.getItem('test.theme')).toBe('light');
    expect(document.documentElement.dataset.nevoTheme).toBe('light');
  });

  it('follows the system colour scheme live in System mode', () => {
    window.localStorage.setItem('test.theme', 'system');
    renderProbe();
    expect(screen.getByRole('status').textContent).toBe('system/dark');

    act(() => {
      prefersLight = true;
      listeners.forEach((listener) => listener());
    });
    expect(screen.getByRole('status').textContent).toBe('system/light');
    expect(document.documentElement.dataset.nevoTheme).toBe('light');
  });

  it('follows a preference changed in another tab', () => {
    renderProbe();
    act(() => {
      window.localStorage.setItem('test.theme', 'light');
      window.dispatchEvent(new StorageEvent('storage', { key: 'test.theme' }));
    });

    expect(screen.getByRole('status').textContent).toBe('light/light');
  });
});
