import type { TFunction } from 'i18next';
import { openTasksText } from '../presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from '../refusal';

/**
 * A cancelled Task's stashed work that its Drop refused (the Task stays cancelled): the refusal,
 * kept apart from a refused lifecycle command so it is explained as a failed delete.
 */
export class StashDropFailed {
  constructor(readonly cause: unknown) {}
}

/** "Couldn't delete the stashed changes: <reason> They are still listed under Stashed changes." */
export function stashDropFailedText(t: TFunction, failure: StashDropFailed) {
  const refusal = workflowRefusalOf(failure.cause);

  return t('workflowExecution.work.cancelDrop.failed', {
    reason: t(workflowRefusalKey(refusal), { tasks: openTasksText(t, refusedTasks(refusal)) }),
  });
}
