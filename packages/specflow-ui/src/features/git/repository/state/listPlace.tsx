import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useAppContentScrollOwner } from '@nevo/ui';
import { MergeAnswersProvider } from '../../branch-update/mergeAnswers';
import { createKeyedStore, type KeyedStore } from '../../../../shared/state/keyedStore';

/** Where the reader was in a list in full: what was searched for, and how far it was scrolled. */
export interface ListPlace {
  readonly query: string;
  readonly top: number;
}

type ListPlaces = KeyedStore<ListPlace>;

const Context = createContext<ListPlaces | null>(null);

/**
 * The visit's places in the lists of the Repository page. On a phone a file or a commit replaces its
 * list on the screen, so the list itself cannot keep them; the answers about a merge that waits are
 * given on the page and in its list alike.
 */
export function RepositoryStateProvider({ children }: { readonly children: ReactNode }) {
  const [places] = useState(() => createKeyedStore<ListPlace>());

  return (
    <Context.Provider value={places}>
      <MergeAnswersProvider>{children}</MergeAnswersProvider>
    </Context.Provider>
  );
}

/** The visit's places; outside the application (a story, a test) those of this component. */
export function useListPlaces(): ListPlaces {
  const visit = useContext(Context);
  const [own] = useState(() => createKeyedStore<ListPlace>());

  return visit ?? own;
}

/** Opens a list on a phone at the place it was left at. `leave`: call it as something opens over it. */
export function useListPlace(key: string): {
  readonly query: string | undefined;
  readonly leave: (query: string) => void;
} {
  const places = useListPlaces();
  const [start] = useState(() => places.get(key));
  const scroller = useAppContentScrollOwner()?.element;
  const top = start?.top ?? 0;
  useLayoutEffect(() => {
    if (scroller && top > 0) {
      scroller.scrollTop = top;
    }
  }, [scroller, top]);

  return {
    query: start?.query,
    leave: (query) => places.set(key, { query, top: scroller?.scrollTop ?? 0 }),
  };
}
