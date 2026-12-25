import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { checkoutGitKey } from '../../../git/read-model';

/**
 * Reads the state of the checkout again when an open attempt of the Specification changes, or its own
 * commit begins or ends (`attemptCommit`): both change what is uncommitted, and the checkout's own
 * refresh is slower than the page's.
 */
export function useCheckoutFollowsWork(
  specId: string,
  activeWorks: readonly Pick<ActiveWork, 'taskId' | 'step' | 'attempt' | 'state'>[],
  attemptCommit: WorkflowActionProjection['attemptCommit'],
) {
  const queryClient = useQueryClient();
  const digest = JSON.stringify([
    activeWorks.map(({ taskId, step, attempt, state }) => [taskId, step.id, attempt, state]),
    attemptCommit?.attemptId,
    attemptCommit?.reason,
  ]);
  const seen = useRef(digest);
  useEffect(() => {
    if (seen.current !== digest) {
      seen.current = digest;
      void queryClient.invalidateQueries({ queryKey: checkoutGitKey(specId) });
    }
  }, [digest, queryClient, specId]);
}
