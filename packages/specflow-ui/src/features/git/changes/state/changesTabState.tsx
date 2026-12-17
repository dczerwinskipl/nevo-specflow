import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import {
  createKeyedStore,
  useKeyedStoreValue,
  type KeyedStore,
} from '../../../../shared/state/keyedStore';

/**
 * What the owner changed in one viewer (contract §5.3: "the user's toggles are kept while the tab
 * lives"), by the source's key. Visit-scoped and never persisted: a commit opened again in the
 * same visit comes back as it was left.
 */
export interface ChangesTabState {
  /** The expanded cards; `undefined`: the initial expansion. */
  readonly expanded?: ReadonlySet<string>;
  /** The SpecFlow records group; `undefined`: closed, open when the commit has only records. */
  readonly recordsOpen?: boolean;
  /** Large files whose Load diff the owner pressed. */
  readonly loaded?: ReadonlySet<string>;
}

type ChangesTabStore = KeyedStore<ChangesTabState>;

const Context = createContext<ChangesTabStore | null>(null);

/** The visit's store of every Changes viewer's state. */
export function ChangesViewerStateProvider({ children }: { readonly children: ReactNode }) {
  const [store] = useState(() => createKeyedStore<ChangesTabState>());

  return <Context.Provider value={store}>{children}</Context.Provider>;
}

const EMPTY: ChangesTabState = {};

/**
 * One viewer's state and its updater. Outside the application (a story, a test) a viewer keeps
 * its own store for as long as it is mounted.
 */
export function useChangesTabState(
  key: string,
): [ChangesTabState, (change: (current: ChangesTabState) => ChangesTabState) => void] {
  const visit = useContext(Context);
  const [isolated] = useState(() => createKeyedStore<ChangesTabState>());
  const store = visit ?? isolated;
  const state = useKeyedStoreValue(store, key) ?? EMPTY;
  const update = useCallback(
    (change: (current: ChangesTabState) => ChangesTabState) =>
      store.update(key, (current) => change(current ?? EMPTY)),
    [store, key],
  );

  return [state, update];
}
