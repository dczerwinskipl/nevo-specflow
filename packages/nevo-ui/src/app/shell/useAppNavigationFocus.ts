import { useCallback } from 'react';

import { useAppNavigation } from './AppShell';

export interface AppNavigationCommit {
  readonly pathChanged: boolean;
  readonly hashChanged?: boolean;
  /** Fragment of the new location without `#`: the id of the section it names. */
  readonly hash?: string;
}

const activePageTitle = () =>
  document.querySelector<HTMLElement>('[data-workspace-active="true"] h1');

/**
 * Returns the function an application calls when its router has committed a navigation. It closes an
 * open Drawer and moves the focus to the new page's title, or to the section the hash names, so the
 * Drawer close does not undo the section focus at narrow widths. A change of the query alone
 * returns the focus to the button that opened the Drawer.
 */
export function useAppNavigationFocus(): (commit: AppNavigationCommit) => void {
  const { closeNavigation, navigationOpen } = useAppNavigation();

  return useCallback(
    ({ pathChanged, hashChanged = false, hash }: AppNavigationCommit) => {
      if (!navigationOpen) {
        return;
      }

      closeNavigation(
        hash && (pathChanged || hashChanged)
          ? () => {
              const section = document.getElementById(hash);
              section?.scrollIntoView({ block: 'start' });

              return section ?? activePageTitle();
            }
          : pathChanged
            ? activePageTitle
            : undefined,
      );
    },
    [closeNavigation, navigationOpen],
  );
}
