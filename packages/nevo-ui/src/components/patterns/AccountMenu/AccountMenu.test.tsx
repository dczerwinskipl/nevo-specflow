// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MenuItem } from '../../overlays/Menu';
import { AccountMenu, type AccountMenuProps } from './AccountMenu';

afterEach(cleanup);

function openMenu(props: Partial<AccountMenuProps> = {}) {
  render(<AccountMenu userName="Ada Lovelace" {...props} />);
  fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' });

  return screen.getByRole('menu');
}

describe('AccountMenu', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['ada', 'A'],
    ['Łucja Maria Żak', 'ŁŻ'],
    ['  ', '?'],
  ])('shows the initials of "%s"', (userName, initials) => {
    expect(renderToStaticMarkup(<AccountMenu userName={userName} />)).toContain(`>${initials}<`);
  });

  it('puts the product settings between the name and Sign out', () => {
    const onSignOut = vi.fn();
    const menu = openMenu({ children: <MenuItem>Settings</MenuItem>, onSignOut });

    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Settings', 'Sign out']);
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it('has no Sign out without its action', () => {
    const menu = openMenu({ children: <MenuItem>Settings</MenuItem> });

    expect(within(menu).queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
    expect(within(menu).getAllByRole('separator')).toHaveLength(1);
  });

  it('takes every text from its labels', () => {
    const menu = openMenu({
      labels: { openMenu: 'Otwórz menu', menu: 'Menu użytkownika', signOut: 'Wyloguj' },
      onSignOut: () => undefined,
    });

    expect(document.querySelector('[aria-description="Otwórz menu"]')).not.toBeNull();
    expect(menu.getAttribute('aria-label')).toBe('Menu użytkownika');
    expect(within(menu).getByRole('menuitem', { name: 'Wyloguj' })).toBeDefined();
  });
});
