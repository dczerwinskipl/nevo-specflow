import { useState } from 'react';
import { useDropSecuredWork } from '../../execution/secured-work/securedWork';
import { StashDropFailed } from '../../execution/secured-work/stashDropFailed';
import type { useTaskCommands } from '../useTaskAuthoring';

type SetStatus = ReturnType<typeof useTaskCommands>['setStatus'];

/**
 * Cancel a Task, then drop the stashed attempts chosen in its confirmation (ADR 0037). The Engine
 * allows a Drop after the cancel, so the cancel goes first: a refused cancel drops nothing, and a
 * refused Drop leaves the Task cancelled and stops at that attempt (`done` gets the refusal; no
 * retry). `pending` covers the whole sequence.
 */
export function useCancelTask(specId: string, taskId: string, setStatus: SetStatus) {
  const drop = useDropSecuredWork({ specId, taskId });
  const [dropping, setDropping] = useState(false);
  const dropEach = async (attemptIds: readonly string[]) => {
    try {
      for (const attemptId of attemptIds) {
        await drop.mutateAsync(attemptId);
      }

      return undefined;
    } catch (error) {
      return new StashDropFailed(error);
    }
  };

  return {
    pending: setStatus.isPending || dropping,
    cancel: (
      reason: string,
      dropAttemptIds: readonly string[],
      done: (dropFailed: StashDropFailed | undefined) => void,
    ) =>
      setStatus.mutate(
        { status: 'cancelled', ...(reason ? { reason } : {}) },
        {
          onSuccess: () => {
            if (dropAttemptIds.length === 0) {
              done(undefined);

              return;
            }

            setDropping(true);
            void dropEach(dropAttemptIds).then((failed) => {
              setDropping(false);
              done(failed);
            });
          },
        },
      ),
  };
}
