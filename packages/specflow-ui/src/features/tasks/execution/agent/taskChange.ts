import { FILE_HEADERS_ONLY, createTwoFilesPatch } from 'diff';
import { isApiError } from '../../../../api';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';

/** The Task's document the agent asks to change. */
export const TASK_DOCUMENT = 'task.md';

/** The change as a Git patch, as the diff component reads it. */
export function taskChangePatch(before: string, after: string): string {
  const patch = createTwoFilesPatch(
    `a/${TASK_DOCUMENT}`,
    `b/${TASK_DOCUMENT}`,
    before,
    after,
    undefined,
    undefined,
    { context: 1, headerOptions: FILE_HEADERS_ONLY },
  );

  return `diff --git a/${TASK_DOCUMENT} b/${TASK_DOCUMENT}\n${patch}`;
}

/** Why the answer was not saved, in one sentence. */
export function taskChangeFailureKey(error: unknown) {
  const refusal = workflowRefusalOf(error);
  if (refusal.outcomeUnknown) {
    return 'workflowExecution.taskChange.failed.unknown' as const;
  }

  if (
    refusal.code === 'WORKFLOW_ACTOR_NOT_ALLOWED' ||
    (isApiError(error) && error.kind === 'forbidden')
  ) {
    return 'workflowExecution.taskChange.failed.forbidden' as const;
  }

  const key = workflowRefusalKey(refusal);

  return key === 'workflowExecution.refusal.busy' ||
    key === 'workflowExecution.refusal.lockRecovery'
    ? key
    : ('workflowExecution.taskChange.failed.other' as const);
}
