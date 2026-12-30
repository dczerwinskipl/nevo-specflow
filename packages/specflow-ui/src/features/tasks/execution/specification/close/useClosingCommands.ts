import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../../../app/useAppServices';
import type { ClosingCommands } from '../../../../git';
import { workflowRefusalOf, type WorkflowRefusal } from '../../refusal';
import { closeKeys, invalidateAfterClose } from './closeQueries';

export interface ClosingControls extends ClosingCommands {
  /** Why the last one did nothing, until the Specification is closed. */
  readonly refusal: WorkflowRefusal | undefined;
}

interface Sent extends Pick<SpecificationClosing, 'operationId'> {
  readonly id: 'resume' | 'cancel';
}

/** Looks at a closing now, or gives it up. SpecFlow goes on with both by itself. */
export function useClosingCommands(
  specId: string,
  closing: Pick<SpecificationClosing, 'operationId' | 'closedAt'> | undefined,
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

  // The reason can be the step it is at by now, so another step does not make it old.
  const isAboutThis =
    closing?.closedAt === undefined && command.variables?.operationId === closing?.operationId;

  return {
    start: (id) => {
      if (closing) {
        command.mutate({ id, operationId: closing.operationId });
      }
    },
    isPending: command.isPending,
    refusal: command.isError && isAboutThis ? workflowRefusalOf(command.error) : undefined,
  };
}
