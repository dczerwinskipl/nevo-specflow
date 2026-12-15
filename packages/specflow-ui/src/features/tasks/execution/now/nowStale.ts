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

/**
 * The id of the page's one stale notice (the Overview's "Shown as read …", the Task page's read
 * failure): the reason every command a stale page disabled points to.
 */
export const NOW_STALE_REASON_ID = 'now-stale-reason';

/** `aria-describedby` for a command the stale page disabled: the notice that says why. */
export function useStaleReason(): { readonly 'aria-describedby'?: string } {
  return useNowStale() ? { 'aria-describedby': NOW_STALE_REASON_ID } : {};
}
