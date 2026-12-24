import { useEffect } from 'react';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';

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
