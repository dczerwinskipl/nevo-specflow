import { createContext, useContext } from 'react';

/**
 * The page shows data it could not refresh (F6: two quiet reads failed in a row, or the owner's own
 * Refresh failed): every state-changing NOW command is disabled in place and no command is the
 * primary; navigation stays live. One failed read changes nothing.
 */
const NowStaleContext = createContext(false);

export const NowStaleProvider = NowStaleContext.Provider;

export function useNowStale(): boolean {
  return useContext(NowStaleContext);
}
