import { describe, expect, it } from 'vitest';
import { historyResultsOf } from './lastCompleted';
import { RECORD_RULE_HISTORY, RECORD_RULE_KEPT } from './lastCompleted.test-support';

const task = { taskId: 'task-1', taskTitle: 'Outbox' };

describe('historyResultsOf', () => {
  // The copied fixture must keep the Engine's expected order: this list is `RECORD_RULE_KEPT` of
  // packages/specflow-engine/src/workflow/agent/history/recent-results.test-support.ts, verbatim.
  // When the Engine's list changes, this assertion fails until the copy is brought in step.
  it("keeps the Engine fixture's expected order, word for word", () => {
    expect(RECORD_RULE_KEPT).toEqual(['review#2', 'implement#3', 'review#1', 'implement#1']);
  });

  it('keeps the results of the Engine record rule, in its order', () => {
    const results = historyResultsOf(RECORD_RULE_HISTORY, task);

    expect(results.map((item) => `${item.step.id}#${item.attempt}`)).toEqual(RECORD_RULE_KEPT);
  });

  it('names a rejection, its feedback and the step the run went back to', () => {
    const rejected = historyResultsOf(RECORD_RULE_HISTORY, task).find(
      (item) => item.confirmation?.state === 'rejected',
    );

    expect(rejected).toMatchObject({
      at: '2026-12-01T11:00:00.000Z',
      target: { kind: 'step', step: { id: 'review' } },
      hasFeedback: true,
      confirmation: { actor: { actorId: 'owner' } },
    });
  });

  it('keeps a manual completion without a Session', () => {
    const manual = historyResultsOf(RECORD_RULE_HISTORY, task).find(
      (item) => item.step.id === 'implement' && item.attempt === 3,
    );

    expect(manual).toMatchObject({ actor: { actorId: 'owner' }, hasFeedback: false });
    expect(manual?.sessionId).toBeUndefined();
  });

  it('leaves out the attempt the projection shows as waiting for confirmation', () => {
    const history = {
      ...RECORD_RULE_HISTORY,
      items: RECORD_RULE_HISTORY.items.map((item) =>
        item.kind === 'attempt' && item.sequence === 9 ? { ...item, agent: undefined } : item,
      ),
    };

    expect(
      historyResultsOf(history, task, { step: 'review', attempt: 3 }).map((item) => item.sequence),
    ).toEqual([8, 4, 2, 1]);
  });
});
