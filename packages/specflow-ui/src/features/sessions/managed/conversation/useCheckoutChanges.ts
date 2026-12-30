import { useCallback, useMemo, useState } from 'react';
import { useCheckoutGitState } from '../../../git/read-model';
import type { WorkspaceChangesSource } from './useWorkspaceChangesAfterTurn';

/**
 * The uncommitted files of a Specification's checkout, for the outcome of a Turn. Nothing is read
 * until the Session asks (`refresh`); from then on focus reads it again, so a count on the screen
 * stays the one there is. `specId` absent: no checkout to read (standalone or archived).
 */
export function useCheckoutChanges(specId: string | undefined): WorkspaceChangesSource | undefined {
  // The route stays mounted from one Session to the next: another Specification has to be asked for.
  const [asked, setAsked] = useState<string | undefined>(undefined);
  const { state, refetch } = useCheckoutGitState(specId ?? '', {
    onlyDuringOperation: true,
    enabled: specId !== undefined && asked === specId,
  });
  const refresh = useCallback(async () => {
    // Before the query is enabled, which then joins this read instead of starting its own.
    const read = refetch();
    setAsked(specId);

    // A failed read is not a new count.
    return !(await read).isError;
  }, [refetch, specId]);
  const hasCheckout = state !== undefined;
  // `files` is then empty or only the first ones: no number to state.
  const count = state?.incompleteCause ? undefined : state?.files.length;

  return useMemo(
    () => (specId === undefined ? undefined : { hasCheckout, count, refresh }),
    [specId, hasCheckout, count, refresh],
  );
}
