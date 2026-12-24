import { describe, expect, it } from 'vitest';

import type { WorkflowDefinition } from '../../definitions/model';
import type { WorkflowRun } from '../../state/model';
import { RECORD_RULE_KEPT, RECORD_RULE_RUN } from './recent-results.test-support';
import { recentResultsOf, type RecentResult, type RecentResultRun } from './recent-results';

const to = (id: string, step: string, label?: string) => ({
  id,
  ...(label !== undefined ? { label } : {}),
  target: { kind: 'step', step },
  annotations: id === 'changes' ? { verdict: 'returns' } : {},
});

/** Only what the rule reads: step ids, titles, kinds and transitions with their verdicts. */
const definition = {
  entryStep: 'implement',
  steps: [
    {
      id: 'implement',
      title: 'Implement',
      kind: 'work',
      transitions: [to('done', 'review', 'Ready for review')],
    },
    {
      id: 'review',
      title: 'Review',
      kind: 'work',
      transitions: [
        {
          id: 'approved',
          label: 'Approved',
          target: { kind: 'terminal', outcome: 'completed' },
          annotations: { verdict: 'passes' },
        },
        to('changes', 'implement', 'Changes requested'),
      ],
    },
    { id: 'wait', title: 'Wait', kind: 'wait', transitions: [to('settled', 'review')] },
  ],
} as unknown as WorkflowDefinition;

const run = (value: unknown) => value as WorkflowRun;
const keys = (items: readonly RecentResult[]) =>
  items.map((item) =>
    item.subject.kind === 'task'
      ? `${item.subject.taskId}:${item.step}#${String(item.attempt)}`
      : `spec:${item.step}#${String(item.attempt)}`,
  );

const person = { class: 'human', details: { actorId: 'owner', trust: 'local' } } as const;

/** One finished attempt of `step` that took `transition`, ended at `endedAt`. */
const finished = (
  step: string,
  attempt: number,
  sequence: number,
  endedAt: string,
  transition = 'done',
) => ({
  step,
  attempt,
  sequence,
  startedAt: endedAt,
  endedAt,
  actor: person,
  outcome: { kind: 'transition', transition, result: 'pass', artifacts: [] },
});

const runOf = (...attempts: unknown[]) =>
  run({
    workflow: { id: 'task-workflow', revision: 'r1' },
    position: { state: 'ready', step: 'review' },
    attempts,
    returns: [],
  });

describe('recentResultsOf', () => {
  it('keeps work-step results that took a transition, by decision time (shared fixtures)', () => {
    const task: RecentResultRun = {
      subject: { kind: 'task', taskId: 'api', title: 'API' },
      run: run(RECORD_RULE_RUN),
      definition,
    };

    const { items, hasMore } = recentResultsOf([task]);

    expect(items.map((item) => `${item.step}#${String(item.attempt)}`)).toEqual(RECORD_RULE_KEPT);
    expect(hasMore).toBe(false);
  });

  it('names the facts of a result: actor, confirmation, target step title and feedback', () => {
    const { items } = recentResultsOf([
      { subject: { kind: 'specification' }, run: run(RECORD_RULE_RUN), definition },
    ]);
    const [confirmed, manual, rejected, agent] = items;

    // Confirmed: at the decision, with who decided it; the transition's target names its step.
    expect(confirmed).toMatchObject({
      at: '2026-12-01T14:00:00.000Z',
      stepTitle: 'Review',
      transition: 'changes',
      transitionLabel: 'Changes requested',
      result: 'fail',
      transitionVerdict: 'returns',
      target: { kind: 'step', step: 'implement', stepTitle: 'Implement' },
      confirmation: { state: 'confirmed', at: '2026-12-01T14:00:00.000Z', actor: person },
      hasFeedback: true,
    });
    // A person's manual completion: no Session, no confirmation.
    expect(manual).toMatchObject({
      at: '2026-12-01T12:00:00.000Z',
      actor: person,
      target: { kind: 'step', step: 'review', stepTitle: 'Review' },
      hasFeedback: false,
    });
    expect(manual).not.toHaveProperty('confirmation');
    expect(manual).not.toHaveProperty('transitionVerdict');
    // Rejected: back to its own step, with the rejection's feedback.
    expect(rejected).toMatchObject({
      at: '2026-12-01T11:00:00.000Z',
      target: { kind: 'step', step: 'review', stepTitle: 'Review' },
      confirmation: { state: 'rejected' },
      hasFeedback: true,
    });
    expect(rejected?.confirmation).not.toHaveProperty('feedback');
    expect(agent).toMatchObject({
      actor: { class: 'agent', details: { sessionId: 'session-impl-1' } },
      target: { kind: 'step', step: 'review', stepTitle: 'Review' },
    });
  });

  it("names an agent attempt's id from its binding, so its journal can be looked up", () => {
    const agent = {
      class: 'agent',
      details: { provider: 'claude', sessionId: 'session-1' },
    } as const;
    const { items } = recentResultsOf([
      {
        subject: { kind: 'specification' },
        run: runOf(finished('implement', 1, 1, '2026-12-01T10:00:00.000Z'), {
          ...finished('review', 1, 2, '2026-12-01T11:00:00.000Z', 'approved'),
          actor: agent,
          hostData: { kind: 'agent-attempt', attemptId: 'attempt-review-1' },
        }),
        definition,
      },
    ]);

    expect(items.map((item) => item.attemptId)).toEqual(['attempt-review-1', undefined]);
    expect(items[1]).not.toHaveProperty('attemptId');
  });

  it('interleaves the Specification and its Tasks, resolving equal times deterministically', () => {
    const at = '2026-12-02T10:00:00.000Z';
    const specification: RecentResultRun = {
      subject: { kind: 'specification' },
      run: runOf(
        finished('implement', 1, 1, '2026-12-02T08:00:00.000Z'),
        finished('implement', 2, 2, at),
      ),
      definition,
    };
    const b: RecentResultRun = {
      subject: { kind: 'task', taskId: 'b', title: 'B' },
      run: runOf(
        finished('implement', 1, 1, at),
        finished('implement', 2, 2, '2026-12-02T09:00:00.000Z'),
      ),
      definition,
    };
    const a: RecentResultRun = {
      subject: { kind: 'task', taskId: 'a', title: 'A' },
      // Two results of one run at the same time: the later sequence first.
      run: runOf(finished('implement', 1, 1, at), finished('implement', 2, 2, at)),
      definition,
    };

    expect(keys(recentResultsOf([b, a, specification]).items)).toEqual([
      'spec:implement#2',
      'a:implement#2',
      'a:implement#1',
      'b:implement#1',
      'b:implement#2',
      'spec:implement#1',
    ]);
  });

  it('returns at most the limit and says when there are more', () => {
    const attempts = Array.from({ length: 12 }, (_, index) =>
      finished(
        'implement',
        index + 1,
        index + 1,
        `2026-12-03T10:${String(index).padStart(2, '0')}:00.000Z`,
      ),
    );
    const many: RecentResultRun = {
      subject: { kind: 'specification' },
      run: runOf(...attempts),
      definition,
    };

    const limited = recentResultsOf([many]);
    expect(limited.items).toHaveLength(10);
    expect(limited.items[0]?.attempt).toBe(12);
    expect(limited.hasMore).toBe(true);

    const exact = recentResultsOf([{ ...many, run: runOf(...attempts.slice(0, 10)) }]);
    expect(exact.items).toHaveLength(10);
    expect(exact.hasMore).toBe(false);
  });

  it('falls back to step ids and the run itself when the pinned definition changed', () => {
    const changed: RecentResultRun = {
      subject: { kind: 'task', taskId: 'api', title: 'API' },
      run: run({
        ...runOf(finished('implement', 1, 1, '2026-12-04T09:00:00.000Z'), {
          ...finished('review', 1, 2, '2026-12-04T10:00:00.000Z', 'approved'),
        }),
        position: { state: 'terminal', outcome: 'completed' },
      }),
    };

    const [last, first] = recentResultsOf([changed]).items;

    expect(first).toMatchObject({
      stepTitle: 'implement',
      target: { kind: 'step', step: 'review', stepTitle: 'review' },
    });
    expect(first).not.toHaveProperty('transitionLabel');
    expect(last).not.toHaveProperty('transitionVerdict');
    expect(last).toMatchObject({
      stepTitle: 'review',
      target: { kind: 'terminal', outcome: 'completed' },
    });
  });
});
