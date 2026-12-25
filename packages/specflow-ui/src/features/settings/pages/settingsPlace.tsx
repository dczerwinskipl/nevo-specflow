import { createContext, useContext, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { cn } from '@nevo/ui';
import { rowLinkClassName } from '../parts/rowStyles';
import type { SettingsPlace } from './settingsPages';

/** The place the reader is at, which a link inside a page hands to the page it opens. */
export const CurrentPlaceContext = createContext<SettingsPlace>({ page: 'general' });
export const CurrentPlaceProvider = CurrentPlaceContext.Provider;

/** Router navigation options of a place. */
export function settingsTarget({ page, item }: SettingsPlace) {
  return item === undefined
    ? { to: '/settings/$page' as const, params: { page } }
    : { to: '/settings/$page/$item' as const, params: { page, item } };
}

/**
 * A link from inside a page to another place of Settings. Back there returns here, so the visit
 * records where it came from. The menu and the list beside the details open a place on its own:
 * they are plain links.
 */
export function PlaceLink({
  place,
  stretched = false,
  className,
  children,
}: {
  place: SettingsPlace;
  /** The row's one link: its focus ring goes round the whole row. */
  stretched?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const from = useContext(CurrentPlaceContext);
  const index = useRouterState({ select: (state) => state.location.state.__TSR_index });

  return (
    <Link
      {...settingsTarget(place)}
      state={{ specflowSettingsReturnTo: { ...from, index } }}
      data-focus-ring={stretched ? 'delegated' : undefined}
      className={cn(stretched && rowLinkClassName, className)}
    >
      {children}
    </Link>
  );
}
