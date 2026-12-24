import type { ReactNode } from 'react';
import { designLayerMetadata } from '@nevo/figma-capture/metadata';

import {
  actionVariantClasses,
  fastColorTransitionClassName,
} from '../../../design-system/interactionRecipes';
import { cn } from '../../../lib';
import { Icon } from '../../foundations/Icon';
import { Typography } from '../../foundations/Typography';
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from '../../overlays/Menu';

export interface AccountMenuLabels {
  /** Describes the button, which shows only the user's name. */
  openMenu: string;
  menu: string;
  signOut: string;
}

const defaultAccountMenuLabels: AccountMenuLabels = {
  openMenu: 'Open user menu',
  menu: 'User menu',
  signOut: 'Sign out',
};

export interface AccountMenuProps {
  readonly userName: string;
  /**
   * Menu content between the name and Sign out, for example `LanguageMenuItems` and
   * `ThemeMenuItems` with a `MenuSeparator` between them.
   */
  readonly children?: ReactNode;
  /** Without it the menu has no Sign out. */
  readonly onSignOut?: () => void;
  readonly labels?: Partial<AccountMenuLabels>;
}

/** The signed-in user at the bottom of the navigation, with a menu that opens above it. */
export function AccountMenu({
  userName,
  children,
  onSignOut,
  labels: labelsProp,
}: AccountMenuProps) {
  const labels = { ...defaultAccountMenuLabels, ...labelsProp };

  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          aria-description={labels.openMenu}
          className={cn(
            'flex h-control-height-default w-full cursor-pointer items-center gap-2 rounded-control border border-solid px-2 text-left',
            actionVariantClasses.ghost,
            fastColorTransitionClassName,
          )}
          type="button"
          {...designLayerMetadata({ layer: 'account-trigger' })}
        >
          <span className="flex size-control-height-inline shrink-0 items-center justify-center rounded-full border border-border-default bg-surface-selected text-label-sm leading-none text-content-primary">
            {userInitials(userName)}
          </span>
          <Typography
            as="span"
            className="min-w-0 flex-1 truncate leading-none text-content-primary"
            variant="label-sm"
          >
            {userName}
          </Typography>
          <Icon name="chevron-down" size="sm" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" aria-label={labels.menu} className="w-60" side="top">
        <MenuLabel className="pb-1">{userName}</MenuLabel>
        {children ? (
          <>
            <MenuSeparator />
            {children}
          </>
        ) : null}
        {onSignOut ? (
          <>
            <MenuSeparator />
            <MenuItem leadingIcon="log-out" onSelect={() => onSignOut()}>
              {labels.signOut}
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }

  const first = Array.from(parts[0] ?? '')[0] ?? '';
  const last = Array.from(parts[parts.length - 1] ?? '')[0] ?? '';

  return (parts.length === 1 ? first : `${first}${last}`).toUpperCase() || '?';
}
