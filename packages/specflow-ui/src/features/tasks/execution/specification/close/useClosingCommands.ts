import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../../../app/useAppServices';
import type { ClosingCommands } from '../../../../git';
import { workflowRefusalOf, type WorkflowRefusal } from '../../refusal';
import { closeKeys, invalidateAfterClose } from './closeQueries';

export interface ClosingControls extends ClosingCommands {
  /** Why the last one did nothing. */
  readonly refusal: WorkflowRefusal | undefined;
}

/** Looks at a closing now, or gives it up. SpecFlow goes on with both by itself. */
export function useClosingCommands(
  specId: string,
  closing: Pick<SpecificationClosing, 'operationId'> | undefined,
): ClosingControls {
  const { workflowExecutionApi } = useAppServices();
  const client = useQueryClient();
  const command = useMutation({
    mutationFn: async (id: 'resume' | 'cancel') => {
      if (closing) {
        const { operationId } = closing;
        await (id === 'cancel'
          ? workflowExecutionApi.cancelClose(specId, operationId)
          : workflowExecutionApi.resumeClose(specId, { kind: 'specification-close', operationId }));
      }
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: closeKeys.pending(specId) }),
        invalidateAfterClose(client, specId),
      ]),
  });

  return {
    start: command.mutate,
    isPending: command.isPending,
    refusal: command.isError ? workflowRefusalOf(command.error) : undefined,
  };
}
