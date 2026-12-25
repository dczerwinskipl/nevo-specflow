import { WORKFLOW_EFFECTS, type WorkflowEffect } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { describeTransitions } from '../operations/step-context';
import { effectAuthorityOf, requiresOwnerConfirmation } from './effect-authority';
import type { WorkflowStep, WorkflowTransition } from './model';

const transition = (
  annotations: Partial<WorkflowTransition['annotations']> = {},
): WorkflowTransition => ({
  id: 'done',
  target: { kind: 'terminal', outcome: 'completed' },
  continuation: 'owner-action',
  feedback: 'optional',
  annotations: { effects: [], escalate: false, ...annotations },
});

describe('effect authority', () => {
  it('classifies every effect, and approving draft Tasks is the owner', () => {
    for (const effect of WORKFLOW_EFFECTS) {
      expect(['owner', 'agent']).toContain(effectAuthorityOf(effect));
    }

    expect(effectAuthorityOf('approve-draft-tasks')).toBe('owner');
  });

  it('fails closed: an effect without an agent classification needs the owner', () => {
    const unknown = 'future-effect' as unknown as WorkflowEffect;

    expect(requiresOwnerConfirmation(transition({ effects: [unknown] }))).toBe(true);
  });

  it.each([
    ['no effect and no marker', {}, false],
    ['an owner-authority effect', { effects: ['approve-draft-tasks' as const] }, true],
    ['the owner confirmation marker', { confirmation: 'owner' as const }, true],
  ])('requires owner confirmation for %s: %s', (_name, annotations, expected) => {
    expect(requiresOwnerConfirmation(transition(annotations))).toBe(expected);
  });

  it('is described with each result, so the agent knows before it finishes', () => {
    const step = {
      id: 'review',
      kind: 'work',
      transitions: [
        { ...transition({ confirmation: 'owner' }), id: 'approved', result: 'pass' },
        { ...transition(), id: 'returned', result: 'fail' },
      ],
    } as unknown as WorkflowStep;
    const [approved, returned] = describeTransitions({ steps: [step] }, step);

    expect(approved).toMatchObject({ id: 'approved', ownerConfirms: true });
    expect(returned).not.toHaveProperty('ownerConfirms');
  });
});
