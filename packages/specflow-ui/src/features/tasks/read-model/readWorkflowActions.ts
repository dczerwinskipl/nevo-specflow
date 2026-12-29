import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { dropDocumentReads, taskDocumentScope } from '../../documents/read-model';

const confirmationOf = (projection: WorkflowActionProjection | undefined) =>
  projection?.position.kind === 'awaiting-confirmation' ? projection.position : undefined;

/**
 * Reads the workflow projection of a subject. Its `confirmsDigest` covers the text of the draft Tasks
 * that Confirm approves: once it is another one than the last read, what was read of those Tasks may
 * be older than what Confirm now approves. It is dropped here, before Confirm carries the new digest,
 * so the owner never approves a text that they were shown an earlier version of.
 */
export async function readWorkflowActions(
  cache: QueryClient,
  queryKey: QueryKey,
  specId: string,
  read: () => Promise<WorkflowActionProjection>,
): Promise<WorkflowActionProjection> {
  const projection = await read();
  const now = confirmationOf(projection);
  const before = confirmationOf(cache.getQueryData<WorkflowActionProjection>(queryKey));
  if (now && now.confirmsDigest !== before?.confirmsDigest) {
    const drafts = now.confirms.approvesDrafts ?? [];
    for (const taskId of drafts) {
      dropDocumentReads(cache, taskDocumentScope(specId, taskId));
      // Which documents it has.
      void cache.invalidateQueries({ queryKey: ['specifications', specId, 'task', taskId] });
    }

    if (drafts.length > 0) {
      // The titles of the Tasks.
      void cache.invalidateQueries({ queryKey: ['specifications', specId, 'workspace'] });
    }
  }

  return projection;
}
