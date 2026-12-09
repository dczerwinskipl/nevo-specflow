import type { SpecificationTaskResponse } from '@nevo/specflow-contracts/tasks';
import { SPEC, TASK, taskResourceFor } from '../../execution/projections.stories-support';
import { confirmationAttemptHistory } from '../../execution/agent/agentAttempt.stories-support';
import { taskResponse } from '../../pages/ProjectTaskAuthoring.stories-support';

/** The result the Session's notice offers to confirm: Implementation's attempt 2 of the Task. */
export const RESULT_STEP = 'implement';
export const RESULT_ATTEMPT = 2;

/** The files that result hands over: the Task's registered document, then a source file. */
export const RESULT_ARTIFACTS = [
  'specs/active/single-sign-on/tasks/t-04/backend.md',
  'src/auth/token-exchange.ts',
] as const;

/** The Task's history whose newest attempt is that result, committed (the preview's commit line). */
export function resultAttemptHistory() {
  const history = confirmationAttemptHistory('committed');

  return {
    ...history,
    subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
    items: history.items.map((item) => ({
      ...item,
      step: RESULT_STEP,
      stepTitle: 'Implementation',
      attempt: RESULT_ATTEMPT,
    })),
  };
}

/** The Task, with `backend.md` among its registered documents (the preview opens it). */
export function resultTask(): SpecificationTaskResponse {
  const response = taskResponse('started');
  const resource = taskResourceFor('review-agent');

  return {
    ...response,
    resource: {
      ...resource,
      documents: [...resource.documents, { id: 'backend', path: 'backend.md', type: 'notes' }],
    },
  };
}
