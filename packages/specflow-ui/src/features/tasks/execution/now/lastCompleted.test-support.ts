import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';

/*
 * The Engine's record-rule fixture (`RECORD_RULE_RUN` in
 * packages/specflow-engine/src/workflow/agent/history/recent-results.test-support.ts) as the Task's
 * `/workflow/history` returns it: the same run, newest first. The UI's Last completed rule over it
 * keeps the same results in the same order (`RECORD_RULE_KEPT` there), so the rule stays one rule.
 * Keep both files in step when the fixture changes.
 */

const agent = {
  class: 'agent',
  details: { provider: 'claude', model: 'claude-opus-5-5', sessionId: 'session-impl-1' },
} as const;
const person = { class: 'human', details: { actorId: 'owner', trust: 'local' } } as const;

const transition = (id: string, result: 'pass' | 'fail', feedback?: string) => ({
  kind: 'transition' as const,
  transition: id,
  result,
  ...(feedback !== undefined ? { feedback } : {}),
  artifacts: [],
});

/** The agent detail of an attempt whose result went to confirmation (and nothing decided yet). */
const awaitingConfirmation = {
  attemptId: 'attempt-review-3',
  provider: 'claude',
  sessionId: 'session-impl-1',
  turns: 1,
  ended: 'finished',
  events: [{ kind: 'awaiting-confirmation', at: '2026-12-01T14:20:00.000Z' }],
  work: { documents: [], changes: [], files: [] },
} as unknown as NonNullable<
  Extract<WorkflowHistory['items'][number], { kind: 'attempt' }>['agent']
>;

export const RECORD_RULE_HISTORY: WorkflowHistory = {
  subject: { kind: 'task', specId: 'spec-1', taskId: 'task-1' },
  items: [
    {
      kind: 'attempt',
      sequence: 9,
      step: 'review',
      stepTitle: 'Review',
      attempt: 3,
      startedAt: '2026-12-01T14:10:00.000Z',
      endedAt: '2026-12-01T14:20:00.000Z',
      actor: agent,
      outcome: transition('approved', 'pass'),
      agent: awaitingConfirmation,
    },
    {
      kind: 'attempt',
      sequence: 8,
      step: 'review',
      stepTitle: 'Review',
      attempt: 2,
      startedAt: '2026-12-01T13:00:00.000Z',
      endedAt: '2026-12-01T13:30:00.000Z',
      actor: agent,
      outcome: transition('changes', 'fail', 'Split the API change.'),
      transitionVerdict: 'returns',
      transitionTarget: { kind: 'step', step: 'implement', stepTitle: 'Implement' },
      confirmation: { state: 'confirmed', at: '2026-12-01T14:00:00.000Z', actor: person },
    },
    {
      kind: 'attempt',
      sequence: 7,
      step: 'wait',
      stepTitle: 'Wait',
      attempt: 1,
      startedAt: '2026-12-01T12:40:00.000Z',
      endedAt: '2026-12-01T12:50:00.000Z',
      outcome: transition('settled', 'pass'),
    },
    {
      kind: 'attempt',
      sequence: 6,
      step: 'implement',
      stepTitle: 'Implement',
      attempt: 4,
      startedAt: '2026-12-01T12:20:00.000Z',
      endedAt: '2026-12-01T12:30:00.000Z',
      actor: person,
      outcome: { kind: 'returned', to: 'implement' },
    },
    { kind: 'return', sequence: 5, at: '2026-12-01T12:10:00.000Z', to: 'implement' },
    {
      kind: 'attempt',
      sequence: 4,
      step: 'implement',
      stepTitle: 'Implement',
      attempt: 3,
      startedAt: '2026-12-01T11:10:00.000Z',
      endedAt: '2026-12-01T12:00:00.000Z',
      actor: person,
      outcome: transition('done', 'pass'),
      transitionTarget: { kind: 'step', step: 'review', stepTitle: 'Review' },
    },
    {
      kind: 'attempt',
      sequence: 3,
      step: 'implement',
      stepTitle: 'Implement',
      attempt: 2,
      startedAt: '2026-12-01T11:05:00.000Z',
      endedAt: '2026-12-01T11:10:00.000Z',
      actor: agent,
      outcome: { kind: 'taken-over' },
    },
    {
      kind: 'attempt',
      sequence: 2,
      step: 'review',
      stepTitle: 'Review',
      attempt: 1,
      startedAt: '2026-12-01T10:05:00.000Z',
      endedAt: '2026-12-01T10:30:00.000Z',
      actor: agent,
      outcome: transition('approved', 'pass'),
      confirmation: {
        state: 'rejected',
        at: '2026-12-01T11:00:00.000Z',
        actor: person,
        feedback: 'Cover the empty state.',
      },
    },
    {
      kind: 'attempt',
      sequence: 1,
      step: 'implement',
      stepTitle: 'Implement',
      attempt: 1,
      startedAt: '2026-12-01T09:00:00.000Z',
      endedAt: '2026-12-01T10:00:00.000Z',
      actor: agent,
      outcome: transition('done', 'pass'),
      transitionTarget: { kind: 'step', step: 'review', stepTitle: 'Review' },
    },
  ],
};

/** The results the rule keeps from {@link RECORD_RULE_HISTORY}, newest first (`step#attempt`). */
export const RECORD_RULE_KEPT = ['review#2', 'implement#3', 'review#1', 'implement#1'] as const;
