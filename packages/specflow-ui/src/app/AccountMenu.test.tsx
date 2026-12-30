// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@nevo/ui';
import type { ComponentProps } from 'react';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubLayoutApis } from '../../test-support/app/stubLayoutApis';
import { LocalizationProvider } from '../i18n';
import { AccountMenu } from './AccountMenu';
import { THEME_STORAGE_KEY } from './theme';

const session: AuthSessionResponse = {
  authenticationRequired: true,
  authenticated: true,
  authenticatedWith: { kind: 'password' },
  user: { id: 'demo', name: 'Demo User' },
  loginMethods: { password: { enabled: true }, oidc: [] },
};

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-nevo-theme');
  vi.unstubAllGlobals();
});

function openMenu(props: Partial<ComponentProps<typeof AccountMenu>> = {}) {
  render(
    <LocalizationProvider>
      <ThemeProvider storageKey={THEME_STORAGE_KEY}>
        <AccountMenu session={session} onSignOut={() => undefined} {...props} />
      </ThemeProvider>
    </LocalizationProvider>,
  );
  fireEvent.keyDown(screen.getByRole('button', { name: /Demo User|Local access/ }), {
    key: 'Enter',
  });

  // Radix names the menu after its trigger (aria-labelledby), so find it by its own label.
  const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="User menu"]');
  expect(menu).not.toBeNull();

  return menu!;
}

describe('AccountMenu', () => {
  it('offers Light, Dark and System after the languages, with Dark chosen by default', () => {
    const menu = openMenu();
    const groups = within(menu).getAllByRole('group');

    expect(groups.map((group) => group.getAttribute('aria-labelledby'))).not.toContain(null);
    expect(within(menu).getByRole('group', { name: 'Language' })).toBe(groups[0]);
    expect(within(menu).getByRole('group', { name: 'Theme' })).toBe(groups[1]);
    expect(groups).toHaveLength(2);
    expect(
      within(groups[1]!)
        .getAllByRole('menuitemradio')
        .map((item) => [item.textContent, item.getAttribute('aria-checked')]),
    ).toEqual([
      ['Light', 'false'],
      ['Dark', 'true'],
      ['System', 'false'],
    ]);
  });

  it('applies and persists the chosen theme', () => {
    const menu = openMenu();
    act(() => within(menu).getByRole('menuitemradio', { name: 'Light' }).click());

    expect(document.documentElement.dataset.nevoTheme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('offers Sign out only to a signed-in user', async () => {
    const onSignOut = vi.fn();
    fireEvent.click(within(openMenu({ onSignOut })).getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalledOnce());
    cleanup();

    const local: AuthSessionResponse = {
      authenticationRequired: false,
      authenticated: false,
      loginMethods: session.loginMethods,
    };
    expect(
      within(openMenu({ session: local })).queryByRole('menuitem', { name: 'Sign out' }),
    ).toBeNull();
  });
});
