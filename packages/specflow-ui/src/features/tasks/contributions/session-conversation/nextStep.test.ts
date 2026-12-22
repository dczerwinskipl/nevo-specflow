import { describe, expect, it } from 'vitest';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowI18n } from '../../../../i18n';
import { agentOptions } from '../../execution/agent/agentStart.stories-support';
import { whoLine, type StartableStep } from './nextStep';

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
