// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Menu, MenuContent } from '../../components/overlays/Menu';
import { ThemeMenuItems } from './ThemeMenuItems';
import { ThemeProvider } from './ThemeProvider';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-nevo-theme');
  vi.unstubAllGlobals();
});

describe('ThemeMenuItems', () => {
  it('offers Light, Dark and System under a named group and applies the choice', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(
      <ThemeProvider storageKey="test.theme">
        <Menu open>
          <MenuContent>
            <ThemeMenuItems labels={{ theme: 'Motyw', light: 'Jasny' }} />
          </MenuContent>
        </Menu>
      </ThemeProvider>,
    );
    const group = within(screen.getByRole('group', { name: 'Motyw' }));
    expect(
      group
        .getAllByRole('menuitemradio')
        .map((item) => [item.textContent, item.getAttribute('aria-checked')]),
    ).toEqual([
      ['Jasny', 'false'],
      ['Dark', 'true'],
      ['System', 'false'],
    ]);

    fireEvent.click(group.getByRole('menuitemradio', { name: 'Jasny' }));
    expect(document.documentElement.dataset.nevoTheme).toBe('light');
    expect(window.localStorage.getItem('test.theme')).toBe('light');
  });
});
