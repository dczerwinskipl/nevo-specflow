import type { SpecFlowEngine } from '../../../application';
import { taskScopeReadOnlyMessage } from '../../../workflow/agent/scope/scope';
import { documentChangeError } from '../changes/errors';
import { containerOfPlan, isRequiredDocument } from '../changes/plan';
import type { DocumentChangePlan } from '../changes/plan/model';
import type { DocumentContainerRef } from '../loaded-specification';

/**
 * A Task's scope is its main document `task.md`. Under an agent execution, a write that changes it
 * (the plan's resolved documents decide, whatever the request named, so a batch save is judged too)
 * is admitted only when the workflow allows it (`SpecFlowEngine.agentTaskScopeWrite`): a Task
 * attempt's own Task with `taskScope: edit`, or a Specification attempt's own draft. Otherwise it is
 * refused here, at admission, before anything is written: read-only (`task-scope-read-only`),
 * another Task's or not a draft of the step (`task-scope-not-own`), or an attempt that cannot be
 * resolved or an Engine without the port, where the rule cannot be checked (`task-scope-unresolved`,
 * never admitted). The owner's writes (no owned execution) are not judged here; an ad hoc Turn's is
 * admitted when the port answers `not-an-attempt`, and refused without the port like any agent write.
 * The broker's scope refuses the same writes earlier.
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

  // Fail closed: without the workflow's port the scope rule cannot be checked.
  if (engine.agentTaskScopeWrite === undefined) {
    throw documentChangeError(
      'task-scope-unresolved',
      `SpecFlow cannot check the scope rule for this agent write (no workflow is composed), so the scope (task.md) of Task ${target.taskId} is not changed. Stop and tell the owner.`,
    );
  }

  const verdict = await engine.agentTaskScopeWrite(ownedExecution.operationId, target);
  switch (verdict.kind) {
    case 'not-an-attempt':
    case 'allowed':
      return;
    case 'read-only':
      throw documentChangeError('task-scope-read-only', taskScopeReadOnlyMessage(target.taskId));
    case 'other-task':
      throw documentChangeError(
        'task-scope-not-own',
        `This attempt works on Task ${verdict.ownTaskId}; the scope (task.md) of Task ${target.taskId} is not its to change. Ask the owner to change it.`,
      );
    case 'not-a-draft':
      throw documentChangeError(
        'task-scope-not-own',
        `Task ${target.taskId} is not a draft of this attempt's step, so its scope (task.md) is not this attempt's to change. Ask the owner to change it.`,
      );
    case 'unresolved':
      throw documentChangeError(
        'task-scope-unresolved',
        `SpecFlow cannot tell which agent attempt and step this write belongs to, so the scope (task.md) of Task ${target.taskId} is not changed. Stop and tell the owner.`,
      );
    default: {
      const exhaustive: never = verdict;

      return exhaustive;
    }
  }
}
