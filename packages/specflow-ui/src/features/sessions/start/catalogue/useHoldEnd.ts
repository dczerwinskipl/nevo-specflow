import { useEffect } from 'react';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';

/** How often a screen that shows a held provider asks whether the hold ended early. */
const HOLD_REFRESH_MS = 60_000;

/**
 * The `refetchInterval` of a provider catalogue on screen: every minute while one of `providers` is
 * held, only in a visible tab. A newer reading of the limits can end a hold before its reset, and
 * without the permission to view limits the time of the reset is not known.
 */
export const holdRefetchInterval = (
  providers: readonly ProviderDescriptor[] | undefined,
): number | false => (providers?.some(({ startHeld }) => startHeld) ? HOLD_REFRESH_MS : false);

/** Reads the catalogue again once a hold of one of its providers has passed. */
export function useHoldEnd(
  providers: readonly ProviderDescriptor[] | undefined,
  read: () => unknown,
): void {
  const now = useNow();
  const passed = providers?.some(
    ({ startHeld }) => startHeld?.until !== undefined && Date.parse(startHeld.until) <= now,
  );
  useEffect(() => {
    if (passed) {
      void read();
    }
  }, [passed, read]);
}
