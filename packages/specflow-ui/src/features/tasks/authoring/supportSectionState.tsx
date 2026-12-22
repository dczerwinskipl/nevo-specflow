import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import {
  createKeyedStore,
  useKeyedStoreValue,
  type KeyedStore,
} from '../../../shared/state/keyedStore';

const Context = createContext<KeyedStore<boolean> | null>(null);

/**
 * Visit-scoped (in-memory, never persisted) open or collapsed choices of the Tasks feature's
 * disclosures: the Full Task's supporting sections (by Task and section), the Overview's Tasks
 * groups (by Specification and group) and an agent attempt's change rows in a history (by attempt
 * and row, so Back returns focus to the file or document that opened a screen). Leaving the page
 * and coming back keeps them.
 */
export function SupportSectionStateProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createKeyedStore<boolean>);

  return <Context.Provider value={store}>{children}</Context.Provider>;
}

/**
 * The user's explicit open/collapsed choice for one section of one Task (`undefined` until the
 * user toggles it) and its setter. Outside the application (a story, a test) the section keeps
 * its own choice.
 */
export function useSupportSectionChoice(
  key: string,
): [boolean | undefined, (open: boolean) => void] {
  const visit = useContext(Context);
  const [isolated] = useState(createKeyedStore<boolean>);
  const store = visit ?? isolated;
  const value = useKeyedStoreValue(store, key);
  const set = useCallback((open: boolean) => store.set(key, open), [store, key]);

  return [value, set];
}
