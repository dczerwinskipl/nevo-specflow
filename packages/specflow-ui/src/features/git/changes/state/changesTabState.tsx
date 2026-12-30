import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import {
  createKeyedStore,
  useKeyedStoreValue,
  type KeyedStore,
} from '../../../../shared/state/keyedStore';
import type { CardsStart } from '../list/listModel';
import type { RendererGeometry } from '../loading/rendererWindow';

/**
 * What the owner changed in one viewer ("the owner's toggles are kept while the tab
 * lives"), by the source's key. Visit-scoped and never persisted: a commit opened again in the
 * same visit comes back as it was left.
 */
export interface ChangesTabState {
  /**
   * How the list's cards started when it was first shown. Kept while it is read again: a list that
   * grows past the limit must not collapse the file being read.
   */
  readonly start?: CardsStart;
  /** The cards the owner expanded (`true`) or collapsed; every other one is as it starts. */
  readonly toggles?: ReadonlyMap<string, boolean>;
  /** The SpecFlow records group; `undefined`: closed, open when the commit has only records. */
  readonly recordsOpen?: boolean;
  /** Large files whose Load diff the owner pressed. */
  readonly loaded?: ReadonlySet<string>;
  /** What the list's render window measured: a tab shown again sizes its far diffs as they were. */
  readonly geometry?: RendererGeometry;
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
