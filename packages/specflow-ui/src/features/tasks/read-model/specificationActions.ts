import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { liveReadNetwork } from '../../../shared/http/liveReads';
import { readWorkflowActions } from './readWorkflowActions';
import { useIsBeingClosed, whileClosing } from './whileClosing';

/** The Specification's workflow action projection, under the Specification scope. */
export const specificationActionsKey = (specId: string) =>
  ['specifications', specId, 'workflow-actions'] as const;

/**
 * What the owner may do with the Specification now (`createTask`, the allowed task types) and how
 * its workflow uses each document (`documentRelations`). A read hook other features may use.
 * `refetchOnWindowFocus: 'always'` reads it again whenever the tab becomes visible again, however
 * fresh the last read.
 */
export function useSpecificationActions(
  specId: string,
  enabled = true,
  refetchOnWindowFocus: 'always' | false = false,
) {
  const { taskAuthoringApi } = useAppServices();
  const queryClient = useQueryClient();
  const queryKey = specificationActionsKey(specId);
  const isBeingClosed = useIsBeingClosed(specId);

  return useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      readWorkflowActions(queryClient, queryKey, specId, () =>
        taskAuthoringApi.specificationActions(specId, signal),
      ),
    ...(isBeingClosed ? { select: whileClosing } : {}),
    enabled,
    refetchOnWindowFocus,
    // The Overview reads it again every 10 s: offline, its Now says the read failed.
    ...liveReadNetwork(queryClient, queryKey),
  });
}
