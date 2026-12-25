import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { checkoutGitKey } from '../../../git/read-model';

/**
 * Reads the state of the checkout again when an open attempt of the Specification changes, its own
 * commit begins or ends (`attemptCommit`), or an agent, also another Specification's, begins or ends
 * its work in the checkout (`inUse`): all change what is uncommitted, and the checkout's own refresh
 * is slower than the page's.
 */
export function useCheckoutFollowsWork(
  specId: string,
  activeWorks: readonly Pick<ActiveWork, 'taskId' | 'step' | 'attempt' | 'state'>[],
  attemptCommit: WorkflowActionProjection['attemptCommit'],
  inUse: boolean,
) {
  const queryClient = useQueryClient();
  const digest = JSON.stringify([
    activeWorks.map(({ taskId, step, attempt, state }) => [taskId, step.id, attempt, state]),
    attemptCommit?.attemptId,
    attemptCommit?.reason,
    inUse,
  ]);
  const seen = useRef(digest);
  useEffect(() => {
    if (seen.current !== digest) {
      seen.current = digest;
      void queryClient.invalidateQueries({ queryKey: checkoutGitKey(specId) });
    }
  }, [digest, queryClient, specId]);
}
