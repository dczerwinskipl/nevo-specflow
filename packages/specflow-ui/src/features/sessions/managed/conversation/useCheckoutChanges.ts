import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { checkoutGitQuery, useCheckoutGitState } from '../../../git/read-model';
import type { WorkspaceChangesSource } from './useWorkspaceChangesAfterTurn';

/**
 * The uncommitted files of a Specification's checkout, for the outcome of a Turn. Nothing is read
 * until the Session asks (`refresh`); from then on focus reads it again, so a count on the screen
 * stays the one there is. `specId` absent: no checkout to read (standalone or archived).
 */
export function useCheckoutChanges(specId: string | undefined): WorkspaceChangesSource | undefined {
  const client = useQueryClient();
  const { checkoutGitApi } = useAppServices();
  const [asked, setAsked] = useState<string | undefined>(undefined);
  // The route stays mounted from one Session to the next: another Specification has to be asked for,
  // and so has this one after it.
  if (asked !== undefined && asked !== specId) {
    setAsked(undefined);
  }

  const { state } = useCheckoutGitState(specId ?? '', {
    onlyDuringOperation: true,
    enabled: specId !== undefined && asked === specId,
  });
  const refresh = useCallback(async () => {
    if (specId === undefined) {
      return false;
    }

    // By its Specification: the Session asks in an effect, before the query above follows a new one.
    const query = checkoutGitQuery(checkoutGitApi, specId);
    // A read that runs already may have begun before the Turn's last writes.
    void client.cancelQueries({ queryKey: query.queryKey, exact: true });
    const read = client.fetchQuery({ ...query, staleTime: 0 });
    // The query above joins the read that runs.
    setAsked(specId);

    // A failed read is not a new count.
    return read.then(
      () => true,
      () => false,
    );
  }, [client, checkoutGitApi, specId]);
  const hasCheckout = state !== undefined;
  // `files` is then empty or only the first ones: no number to state.
  const count = state?.incompleteCause ? undefined : state?.files.length;

  return useMemo(
    () => (specId === undefined ? undefined : { hasCheckout, count, refresh }),
    [specId, hasCheckout, count, refresh],
  );
}
