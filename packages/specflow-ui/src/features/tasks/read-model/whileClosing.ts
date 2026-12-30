import { useCallback, useSyncExternalStore } from 'react';
import { notifyManager, useQueryClient } from '@tanstack/react-query';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';

interface ReadWorkspace {
  readonly closing?: SpecificationClosing;
  readonly closedAt?: string;
}

/**
 * What the page of the Specification read last. It only looks into the cache: an observer without a
 * read of its own would replace the read of the page.
 */
function useReadWorkspace<Selected extends string | boolean | undefined>(
  specId: string,
  select: (workspace: ReadWorkspace | undefined) => Selected,
): Selected {
  const client = useQueryClient();
  const read = () =>
    // `specificationKeys.detail`: that read model depends on this one.
    select(client.getQueryData<ReadWorkspace>(['specifications', specId, 'workspace']));

  return useSyncExternalStore(
    useCallback(
      (changed) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
      [client],
    ),
    read,
    read,
  );
}

const isBeingClosed = (workspace: ReadWorkspace | undefined) => workspace?.closing !== undefined;

/** Whether the Specification is being closed, also when only the last parts of it are left. */
export const useIsBeingClosed = (specId: string): boolean =>
  useReadWorkspace(specId, isBeingClosed);

const isClosed = (workspace: ReadWorkspace | undefined) =>
  (workspace?.closedAt ?? workspace?.closing?.closedAt) !== undefined;

/** Whether the Specification is closed: the integration branch has its archive. */
export const useIsClosed = (specId: string): boolean => useReadWorkspace(specId, isClosed);

/**
 * What a person may do with a Specification or its Task while it is being closed: read it. The
 * Runtime refuses every change of its workflow and Tasks until the closing ends or is cancelled, and
 * the projection does not say so.
 */
export function whileClosing({
  task: _task,
  ...projection
}: WorkflowActionProjection): WorkflowActionProjection {
  const { specification } = projection;

  return {
    ...projection,
    actions: {},
    ...(specification
      ? {
          specification: {
            ...specification,
            createTask: { kind: 'unavailable', reason: 'specification-ended' },
          },
        }
      : {}),
  };
}
