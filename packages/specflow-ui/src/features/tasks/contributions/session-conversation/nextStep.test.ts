import { describe, expect, it } from 'vitest';
import type { AgentOption, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowI18n } from '../../../../i18n';
import { agentOptions } from '../../execution/agent/agentStart.stories-support';
import { movedOnLine, whoLine, type StartableStep } from './nextStep';

const t = createSpecFlowI18n('en').t;
const stepWith = (agent: AgentOption, human = false) =>
  ({ step: { id: 'review', title: 'Review' }, agent, human }) as unknown as StartableStep;
const review = stepWith(agentOptions.review);

describe('who does the next step', () => {
  it('is the role, or the role or the owner by hand; never where it works', () => {
    expect(whoLine(t, review)).toBe('Reviewer');
    expect(whoLine(t, stepWith(agentOptions.reuse, true))).toBe('Implementer or manually');
    expect(whoLine(t, stepWith({ kind: 'unavailable', reason: 'not-an-executor' }, true))).toBe(
      'You do this step.',
    );
  });
});

describe('where the workflow is, for a Session it moved past', () => {
  const confirming = (attempt: number, answer?: { readonly state: 'saved' | 'needs-review' }) =>
    ({
      position: {
        kind: 'awaiting-confirmation',
        step: { id: 'review', title: 'Review' },
        attempt: { number: attempt },
        ...(answer ? { answer } : {}),
      },
    }) as unknown as WorkflowActionProjection;
  const line = (projection: WorkflowActionProjection, stepId: string) =>
    movedOnLine(t, projection, { stepId, title: 'Step', attempt: 1 } as never);

  it('says that a result waits for the owner only until they answered it', () => {
    expect(line(confirming(1), 'implement')).toBe(
      'The workflow moved on — Review waits for your confirmation.',
    );
    expect(line(confirming(1, { state: 'saved' }), 'implement')).toBe(
      'The workflow moved on — your answer to the result of Review is saved.',
    );
    expect(line(confirming(1, { state: 'needs-review' }), 'implement')).toBe(
      'The workflow moved on — Review waits for your confirmation.',
    );
  });

  it('says it of a later attempt of the same step', () => {
    expect(line(confirming(2), 'review')).toBe(
      'A later attempt of Review (attempt 2) waits for your confirmation.',
    );
    expect(line(confirming(2, { state: 'saved' }), 'review')).toBe(
      'Your answer to a later attempt of Review (attempt 2) is saved.',
    );
  });
});
