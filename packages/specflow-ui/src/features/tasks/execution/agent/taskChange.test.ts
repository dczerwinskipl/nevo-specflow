import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../../api';
import { refusal } from '../ProjectWorkflowExecution.stories-support';
import { agentAttemptProjection } from './agentAttempt.stories-support';
import { continuableAttemptOf, openTaskChangeOf } from './agentAttempt';
import { taskChangeFailureKey, taskChangePatch } from './taskChange';

const failed = 'workflowExecution.taskChange.failed';

describe('the change of its Task an agent asks for', () => {
  it('is a Git patch of the lines that change', () => {
    const patch = taskChangePatch('a\nb\nc\nd\n', 'a\nb\nx\nd\n');

    expect(patch.split('\n')).toEqual([
      'diff --git a/task.md b/task.md',
      '--- a/task.md',
      '+++ b/task.md',
      '@@ -2,3 +2,3 @@',
      ' b',
      '-c',
      '+x',
      ' d',
      '',
    ]);
  });

  it('replaces the whole text when nearly every line changed, without comparing for long', () => {
    const text = (word: string, end: string) =>
      Array.from({ length: 5000 }, (_, index) => `${word} ${String(index)}`).join('\n') + end;
    const lines = taskChangePatch(text('old', '\n'), text('new', '')).split('\n');

    expect(lines.slice(1, 5)).toEqual([
      '--- a/task.md',
      '+++ b/task.md',
      '@@ -1,5000 +1,5000 @@',
      '-old 0',
    ]);
    expect(lines.slice(5003, 5005)).toEqual(['-old 4999', '+new 0']);
    expect(lines.slice(-3)).toEqual(['+new 4999', '\\ No newline at end of file', '']);
  });

  it.each([
    [refusal('WORKFLOW_STATE_CONFLICT'), `${failed}.other`],
    [refusal('WORKFLOW_ACTOR_NOT_ALLOWED'), `${failed}.forbidden`],
    [refusal('WORKFLOW_SPECIFICATION_BUSY'), 'workflowExecution.refusal.busy'],
    [
      new ApiError({
        kind: 'network',
        operation: 'workflow.task-change-answer',
        outcome: 'unknown',
        retryable: true,
      }),
      `${failed}.unknown`,
    ],
  ])('says why its answer was not saved (%#)', (error, key) => {
    expect(taskChangeFailureKey(error)).toBe(key);
  });

  it('waits for the owner, unless its result is applied or its Turn is not settled', () => {
    const projection = agentAttemptProjection('task-change');
    const view = projection.agentAttempt!;
    const proposal = { transition: 'done', submittedAt: '2026-11-13T12:10:00Z' };

    expect(openTaskChangeOf(view)?.state).toBe('open');
    expect(continuableAttemptOf(projection)).toBeUndefined();
    expect(openTaskChangeOf({ ...view, turn: { ...view.turn, state: 'unknown' } })).toBeUndefined();
    expect(
      openTaskChangeOf({ ...view, proposal: { ...proposal, state: 'pending' } }),
    ).toBeUndefined();
  });
});
