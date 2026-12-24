import { useEffect, useSyncExternalStore, type MouseEvent } from 'react';
import { useRouter, useRouterState } from '@tanstack/react-router';
import type { AuthStore } from '../../../auth/store';
import { useSessionAssociation } from '../../../features/sessions/associations/queries';
import { homeSpecification } from '../../../features/sessions/associations/useSessionHomeSpecification';
import {
  addressSubject,
  afterVisit,
  type OpenSpecification,
  type SessionHome,
} from './openSpecification';
import { openSpecificationStore } from './openSpecificationStore';

/** Whether the shell is shown to somebody: while signing out it still stands at the old address. */
function hasUser(auth: AuthStore): boolean {
  const state = auth.getState();

  return (
    state.status === 'ready' &&
    (state.session.authenticated || !state.session.authenticationRequired)
  );
}

/**
 * Keeps the tab's open Specification in step with where the user goes. Mounted with the shell: the
 * navigation that shows it is a Drawer, unmounted while closed.
 */
export function useOpenSpecificationSync(auth: AuthStore): void {
  const signedIn = useSyncExternalStore(
    (listener) => auth.subscribe(listener),
    () => hasUser(auth),
    () => hasUser(auth),
  );
  const location = useRouterState({ select: (state) => state.location });
  const association = useSessionAssociation(addressSubject(location.pathname).sessionId ?? null);
  const home = homeSpecification(association.data);
  const specId = home?.specId;
  const collection = home?.collection === 'archived' ? 'archive' : 'current';
  const answered = association.data !== undefined || association.isRefused;
  const { pathname, href } = location;
  const archived = location.search.collection === 'archive';
  const index = location.state.__TSR_index;

  useEffect(() => {
    if (!signedIn) {
      return;
    }

    const sessionHome: SessionHome =
      specId !== undefined ? { specId, collection } : answered ? 'none' : 'unknown';
    openSpecificationStore.set(
      afterVisit(
        openSpecificationStore.get(),
        { pathname, address: href, collection: archived ? 'archive' : 'current', index },
        sessionHome,
      ),
    );
  }, [signedIn, pathname, href, archived, index, specId, collection, answered]);
}

export function useOpenSpecification(): OpenSpecification | undefined {
  return useSyncExternalStore(
    openSpecificationStore.subscribe,
    openSpecificationStore.get,
    openSpecificationStore.get,
  );
}

/**
 * Props of the link back to the open Specification: a real address, so it also opens in a new tab;
 * a plain click steps back to the visit itself while the history still has it.
 */
export function useReturnToSpecification(open: OpenSpecification | undefined) {
  const router = useRouter();
  const current = useRouterState({ select: (state) => state.location.state.__TSR_index });

  return {
    href: open?.address,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      if (
        !open ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();
      if (open.index !== undefined && current !== undefined && open.index < current) {
        router.history.go(open.index - current);
      } else {
        router.history.push(open.address);
      }
    },
  };
}
