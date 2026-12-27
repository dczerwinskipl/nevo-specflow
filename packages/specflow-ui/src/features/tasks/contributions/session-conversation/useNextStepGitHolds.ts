import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useGitOperationHolding } from '../../../git/read-model';
import { gitOperationOf } from '../../execution/agent/agentOption';
import { OPERATION_POLL_MS, usePolling } from '../../execution/agent/usePolling';

const NOTHING = () => undefined;

/**
 * The unfinished Git operation that the attempt's pending commit waits for (ADR 0047), as the Now
 * block's note tells it; a set-aside's or discard's snapshot waits for none.
 */
export function useCommitGitHold(
  specId: string,
  { attemptCommit }: Pick<WorkflowActionProjection, 'attemptCommit'>,
  { enabled }: { readonly enabled: boolean },
) {
  return useGitOperationHolding(specId, 'commit', {
    enabled: enabled && attemptCommit?.action === undefined,
  });
}

/**
 * What an unfinished Git operation holds of the next step a Session names, from the Git state: the
 * agent, and everyone when SpecFlow commits by itself. With `refresh` the projection is read again
 * while it alone names an operation. Nothing is read when not `enabled`.
 */
export function useNextStepGitHolds(
  specId: string,
  projection: WorkflowActionProjection,
  { enabled, refresh }: { readonly enabled: boolean; readonly refresh?: () => unknown },
) {
  const agent = useGitOperationHolding(specId, 'runWithAgent', { enabled });
  const anyone = useGitOperationHolding(specId, 'confirm', { enabled });
  const { position } = projection;
  const next =
    position.kind === 'ready' || position.kind === 'not-started' ? position.next.agent : undefined;
  usePolling(
    enabled && refresh !== undefined && agent === undefined && gitOperationOf(next) !== undefined,
    refresh ?? NOTHING,
    OPERATION_POLL_MS,
  );

  return { agent, anyone };
}
