import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { agentOptions } from '../../execution/agent/agentStart.stories-support';
import { executionLine, type StartableStep } from './nextStep';

const t = createSpecFlowI18n('en').t;
const independent = {
  step: { id: 'review', title: 'Review' },
  agent: agentOptions.independent,
  human: false,
} as unknown as StartableStep;

describe('how the next step runs', () => {
  it('names the Task and its context only for a Task’s step', () => {
    expect(executionLine(t, independent, 'session-1', true)).toMatch(
      /the Task, the previous step’s hand-off \(its result and files\) and the Task’s context/,
    );
    const forSpecification = executionLine(t, independent, 'session-1', false);
    expect(forSpecification).toMatch(
      /the previous step’s hand-off \(its result and files\) and the Specification’s documents/,
    );
    expect(forSpecification).not.toMatch(/Task/);
  });
});
