import type { DocumentContent } from '@nevo/specflow-contracts/documents';
import type { SpecificationTaskResponse } from '@nevo/specflow-contracts/tasks';
import { documentContentFixture } from '../../../../../test-support/documents/fixtures';
import { SPEC, TASK, taskResourceFor } from '../../execution/projections.stories-support';
import { confirmationAttemptHistory } from '../../execution/agent/agentAttempt.stories-support';
import { taskResponse } from '../../pages/ProjectTaskAuthoring.stories-support';

/** The result the Session's notice offers to confirm: Implementation's attempt 2 of the Task. */
export const RESULT_STEP = 'implement';
export const RESULT_ATTEMPT = 2;

/** The files that result hands over: the Task's registered documents, then a source file. */
export const RESULT_ARTIFACTS = [
  'specs/active/single-sign-on/tasks/t-04/backend.md',
  'specs/active/single-sign-on/tasks/t-04/sign-in.png',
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

/** The Task, with the handed-over files among its registered documents (the preview opens them). */
export function resultTask(): SpecificationTaskResponse {
  const response = taskResponse('started');
  const resource = taskResourceFor('review-agent');

  return {
    ...response,
    resource: {
      ...resource,
      documents: [
        ...resource.documents,
        { id: 'backend', path: 'backend.md', type: 'notes' },
        { id: 'sign-in', path: 'sign-in.png', type: 'mockup' },
      ],
    },
  };
}

/** The handed-over documents as the Runtime reads them: a text and a picture. */
export const resultDocumentApi = {
  getDocument: (_scope: string, id: string): Promise<DocumentContent> =>
    Promise.resolve(
      id === 'sign-in'
        ? documentContentFixture({
            id,
            path: 'sign-in.png',
            type: 'mockup',
            kind: 'image',
            mediaType: 'image/png',
            size: 84_581,
            content: undefined,
          })
        : documentContentFixture({
            id,
            content: '# Backend notes\n\nThe token exchange runs in the Runtime.\n',
          }),
    ),
};
