import type { Finding, FindingSignal, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { SPEC } from '../projections.stories-support';

/** Three rounds of "Audit log of sign-in events": two findings came back, one was never answered. */
const agent = {
  class: 'agent' as const,
  details: { provider: 'claude', providerTitle: 'Claude Code' },
};
const review = (attempt: number) => ({ step: 'review', attempt, sequence: attempt * 2 });
const fix = (attempt: number, at: string) => ({
  step: 'implement',
  attempt,
  sequence: attempt * 2 - 1,
  actor: agent,
  at,
});

export const sentBackFindings: readonly Finding[] = [
  {
    id: 'F1',
    place: 'src/audit/writer.ts:64',
    severity: 'blocking',
    text: 'An event is lost when the store is locked: the write is not repeated and the sign-in still succeeds.',
    ...review(1),
    state: 'open',
    answers: [
      {
        ...fix(2, '2026-12-15T09:10:00Z'),
        kind: 'addressed',
        text: 'The write is repeated three times.',
      },
      {
        ...fix(3, '2026-12-15T10:35:00Z'),
        kind: 'addressed',
        text: 'The event goes to a queue file first.',
      },
    ],
    remarks: [
      { ...review(2), text: 'After the third try the event is still dropped without a trace.' },
      {
        ...review(3),
        text: 'The queue file is not read after a restart, so its events stay there.',
      },
    ],
  },
  {
    id: 'F2',
    place: 'src/audit/event.ts:18',
    severity: 'blocking',
    text: 'The event stores the full e-mail address. The Specification asks for the user id only.',
    ...review(1),
    state: 'open',
    answers: [
      { ...fix(2, '2026-12-15T09:10:00Z'), kind: 'addressed', text: 'The address is hashed.' },
      {
        ...fix(3, '2026-12-15T10:35:00Z'),
        kind: 'disputed',
        text: 'Support cannot find a user by id, and task.md asks for a searchable log.',
      },
    ],
    remarks: [
      { ...review(2), text: 'A hash of an address can be guessed; the id was asked for.' },
      {
        ...review(3),
        text: 'The Specification and task.md disagree here; the owner has to choose.',
      },
    ],
  },
  {
    id: 'F5',
    place: 'src/audit/writer.test.ts',
    severity: 'blocking',
    text: 'No test covers a restart with events still in the queue file.',
    ...review(3),
    state: 'open',
    answers: [],
    remarks: [],
  },
];

export const sentBackSignals: readonly FindingSignal[] = [
  { kind: 'still-open-after-fixes', step: 'review', findings: ['F1'], rounds: 2 },
  { kind: 'still-open-after-fixes', step: 'review', findings: ['F2'], rounds: 2 },
  { kind: 'returned-repeatedly', step: 'review', findings: ['F1', 'F2'], rounds: 3 },
];

/** The third review returned the Task with words only: no finding is recorded. */
export const bareReviewHistory = (): WorkflowHistory =>
  ({
    subject: { kind: 'task', specId: SPEC, taskId: 'T-05' },
    items: [
      {
        kind: 'attempt',
        ...review(3),
        stepTitle: 'Review',
        startedAt: '2026-12-15T11:40:00Z',
        endedAt: '2026-12-15T11:56:00Z',
        actor: agent,
        outcome: {
          kind: 'transition',
          transition: 'changes',
          artifacts: [],
          result: 'fail',
          feedback:
            'The log still misses events when the store is locked during a restart.\n\nThe retry added in this round covers a locked store, and the queue covers a restart, but not both together. Requirement 4 asks that no sign-in event is lost, without saying for how long the queue is kept.',
        },
        transitionLabel: 'Changes requested',
        transitionVerdict: 'returns',
      },
    ],
  }) as unknown as WorkflowHistory;
