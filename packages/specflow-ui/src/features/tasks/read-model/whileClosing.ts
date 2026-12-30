import { useCallback, useSyncExternalStore } from 'react';
import { notifyManager, useQueryClient } from '@tanstack/react-query';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';

/**
 * Whether the Specification is being closed, as its page read it last. It only looks into the cache:
 * an observer without a read of its own would replace the read of the page.
 */
export function useIsBeingClosed(specId: string): boolean {
  const client = useQueryClient();
  const isBeingClosed = () =>
    client.getQueryData<{ readonly closing?: SpecificationClosing }>(
      // `specificationKeys.detail`: that read model depends on this one.
      ['specifications', specId, 'workspace'],
    )?.closing !== undefined;

  return useSyncExternalStore(
    useCallback(
      (changed) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
      [client],
    ),
    isBeingClosed,
    isBeingClosed,
  );
}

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
