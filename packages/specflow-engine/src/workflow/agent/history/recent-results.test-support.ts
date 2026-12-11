/**
 * Shared record-rule fixtures for Last completed (data only, no Engine imports): one run's records
 * as the run stores them (and as `/workflow/history` returns them, newest first there) and the
 * results the record rule keeps, newest first, as `step#attempt`. The Engine's `recentResultsOf`
 * and the UI's rule over a Task history are both checked against them, so the rule stays one rule.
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

/**
 * implement#1 by the agent; review#1 rejected by the owner; implement#2 taken over (excluded);
 * implement#3 finished by the owner; an owner return (excluded); implement#4 returned (excluded);
 * wait#1 (no actor, excluded); review#2 confirmed; review#3 still pending (excluded: it is NOW).
 */
export const RECORD_RULE_RUN = {
  workflow: { id: 'task-workflow', revision: 'r1' },
  position: { state: 'awaiting-confirmation', step: 'review', attempt: 3 },
  attempts: [
    {
      step: 'implement',
      attempt: 1,
      sequence: 1,
      startedAt: '2026-12-01T09:00:00.000Z',
      endedAt: '2026-12-01T10:00:00.000Z',
      actor: agent,
      outcome: transition('done', 'pass'),
    },
    {
      step: 'review',
      attempt: 1,
      sequence: 2,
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
      step: 'implement',
      attempt: 2,
      sequence: 3,
      startedAt: '2026-12-01T11:05:00.000Z',
      endedAt: '2026-12-01T11:10:00.000Z',
      actor: agent,
      outcome: { kind: 'taken-over' },
    },
    {
      step: 'implement',
      attempt: 3,
      sequence: 4,
      startedAt: '2026-12-01T11:10:00.000Z',
      endedAt: '2026-12-01T12:00:00.000Z',
      actor: person,
      outcome: transition('done', 'pass'),
    },
    {
      step: 'implement',
      attempt: 4,
      sequence: 6,
      startedAt: '2026-12-01T12:20:00.000Z',
      endedAt: '2026-12-01T12:30:00.000Z',
      actor: person,
      outcome: { kind: 'returned', to: 'implement' },
    },
    {
      step: 'wait',
      attempt: 1,
      sequence: 7,
      startedAt: '2026-12-01T12:40:00.000Z',
      endedAt: '2026-12-01T12:50:00.000Z',
      outcome: transition('settled', 'pass'),
    },
    {
      step: 'review',
      attempt: 2,
      sequence: 8,
      startedAt: '2026-12-01T13:00:00.000Z',
      endedAt: '2026-12-01T13:30:00.000Z',
      actor: agent,
      outcome: transition('changes', 'fail', 'Split the API change.'),
      confirmation: { state: 'confirmed', at: '2026-12-01T14:00:00.000Z', actor: person },
    },
    {
      step: 'review',
      attempt: 3,
      sequence: 9,
      startedAt: '2026-12-01T14:10:00.000Z',
      endedAt: '2026-12-01T14:20:00.000Z',
      actor: agent,
      outcome: transition('approved', 'pass'),
      confirmation: { state: 'pending' },
    },
  ],
  returns: [
    {
      sequence: 5,
      at: '2026-12-01T12:10:00.000Z',
      from: { state: 'ready', step: 'review' },
      to: 'implement',
    },
  ],
} as const;

/** The results {@link RECORD_RULE_RUN} counts, newest first (`step#attempt`). */
export const RECORD_RULE_KEPT = ['review#2', 'implement#3', 'review#1', 'implement#1'] as const;
