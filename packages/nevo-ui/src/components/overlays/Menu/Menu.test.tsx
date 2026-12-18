// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Menu, MenuContent, MenuItem, MenuTrigger, menuItemVariants } from './Menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem } from './ContextMenu';

describe('Menu', () => {
  it('preserves an existing trigger element through asChild composition', () => {
    const markup = renderToStaticMarkup(
      <Menu>
        <MenuTrigger asChild>
          <button type="button">Actions</button>
        </MenuTrigger>
      </Menu>,
    );
    expect(markup).toContain('<button type="button"');
    expect(markup).toContain('aria-haspopup="menu"');
  });

  it('keeps danger and disabled presentation explicit', () => {
    expect(menuItemVariants({ tone: 'danger' })).toContain('text-action-danger');
    expect(menuItemVariants({ tone: 'danger' })).toContain('data-[tone=danger]:text-action-danger');
    expect(menuItemVariants({ state: 'disabled', tone: 'danger' })).toContain('opacity-50');
    expect(menuItemVariants({ state: 'disabled', tone: 'danger' })).toContain(
      'data-[tone=danger]:data-[disabled]:text-content-muted',
    );
  });

  it('renders leading-icon alignment spacers only on items without leadingIcon', async () => {
    render(
      <Menu open>
        <MenuTrigger asChild>
          <button type="button">Open</button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem leadingIcon="close">Close</MenuItem>
          <MenuItem>Close Others</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const closeItem = await screen.findByRole('menuitem', { name: 'Close' });
    const othersItem = await screen.findByRole('menuitem', { name: 'Close Others' });
    expect(closeItem.querySelector('[data-design-slot="leadingIcon"]')).not.toBeNull();
    expect(closeItem.querySelector('[data-menu-leading-spacer]')).toBeNull();
    expect(othersItem.querySelector('[data-design-slot="leadingIcon"]')).toBeNull();
    expect(othersItem.querySelector('[data-menu-leading-spacer]')).not.toBeNull();
    expect(ContextMenu).toBeDefined();
    expect(ContextMenuContent).toBeDefined();
    expect(ContextMenuItem).toBeDefined();
  });
});
