import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../../../app/useAppServices';
import type { ClosingCommands } from '../../../../git';
import { workflowRefusalOf, type WorkflowRefusal } from '../../refusal';
import { closeKeys, invalidateAfterClose } from './closeQueries';

export interface ClosingControls extends ClosingCommands {
  /** Why the last one did nothing, while the closing is where it was sent for. */
  readonly refusal: WorkflowRefusal | undefined;
}

interface Sent extends Pick<SpecificationClosing, 'operationId' | 'step'> {
  readonly id: 'resume' | 'cancel';
}

/** Looks at a closing now, or gives it up. SpecFlow goes on with both by itself. */
export function useClosingCommands(
  specId: string,
  closing: Pick<SpecificationClosing, 'operationId' | 'step'> | undefined,
): ClosingControls {
  const { workflowExecutionApi } = useAppServices();
  const client = useQueryClient();
  const command = useMutation({
    mutationFn: async ({ id, operationId }: Sent) => {
      await (id === 'cancel'
        ? workflowExecutionApi.cancelClose(specId, operationId)
        : workflowExecutionApi.resumeClose(specId, { kind: 'specification-close', operationId }));
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: closeKeys.pending(specId) }),
        invalidateAfterClose(client, specId),
      ]),
  });

  const { variables: sent } = command;
  const isWhereItWas = sent?.operationId === closing?.operationId && sent?.step === closing?.step;

  return {
    start: (id) => {
      if (closing) {
        command.mutate({ id, operationId: closing.operationId, step: closing.step });
      }
    },
    isPending: command.isPending,
    refusal: command.isError && isWhereItWas ? workflowRefusalOf(command.error) : undefined,
  };
}
