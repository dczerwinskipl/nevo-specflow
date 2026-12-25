import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../app/useAppServices';
import { liveReadNetwork } from '../../../shared/http/liveReads';

/**
 * An agent whose outcome is unknown, the subject's own or another one's, holds the checkout: nothing
 * can start or be committed in it.
 */
export const unknownOutcomeHolds = (
  projection: Pick<WorkflowActionProjection, 'agentAttempt' | 'checkoutHold'> | undefined,
): boolean =>
  projection?.agentAttempt?.turn.state === 'unknown' ||
  projection?.checkoutHold?.kind === 'agent-outcome-unknown';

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

  return useQuery({
    queryKey,
    queryFn: ({ signal }) => taskAuthoringApi.specificationActions(specId, signal),
    enabled,
    refetchOnWindowFocus,
    // The Overview reads it again every 10 s: offline, its Now says the read failed.
    ...liveReadNetwork(queryClient, queryKey),
  });
}
