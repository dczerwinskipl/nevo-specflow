import type { SpecFlowEngine } from '../../../application';
import { taskScopeReadOnlyMessage } from '../../../workflow/agent/scope/scope';
import { documentChangeError } from '../changes/errors';
import { containerOfPlan, isRequiredDocument } from '../changes/plan';
import type { DocumentChangePlan } from '../changes/plan/model';
import type { DocumentContainerRef } from '../loaded-specification';

/**
 * A Task's scope is its main document `task.md`. An agent attempt of that Task changes it only when
 * its step declares `taskScope: edit`; otherwise the write is refused here, at admission, before
 * anything is written, whatever the request named (the plan's resolved documents decide, so a batch
 * save is judged too). The owner's writes (no owned execution), an ad hoc Turn's and a Specification
 * attempt's (a `produces: tasks` step writing its drafts) are not judged here. The broker's scope
 * refuses the same write earlier with the same message; this is the Engine's own refusal.
 */
export async function assertTaskScopeWritable(
  engine: SpecFlowEngine,
  target: DocumentContainerRef,
  plan: DocumentChangePlan,
  ownedExecution: { readonly operationId: string } | undefined,
): Promise<void> {
  if (target.kind !== 'task' || ownedExecution === undefined) {
    return;
  }

  const container = containerOfPlan(plan);
  const changesScope =
    plan.documents.some((document) => isRequiredDocument(container, document)) ||
    plan.removedDocumentIds.some((id) => isRequiredDocument(container, { id }));
  if (!changesScope) {
    return;
  }

  const attempt = await engine.agentTaskScope?.(ownedExecution.operationId);
  if (
    attempt === undefined ||
    attempt.editable ||
    attempt.specId !== target.specId ||
    attempt.taskId !== target.taskId
  ) {
    return;
  }

  throw documentChangeError('task-scope-read-only', taskScopeReadOnlyMessage(target.taskId));
}
