import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import { WorkflowError } from '../../errors';

const readExecutionJournal = vi.fn();
const agentAttemptScope = vi.fn();
const assertAgentDraftTask = vi.fn();

vi.mock('../../../execution/journal', () => ({
  readExecutionJournal: (...args: unknown[]) => readExecutionJournal(...args) as unknown,
}));
vi.mock('../../composition', () => ({
  loadExecutionCatalogue: () => Promise.resolve({}),
  engineExecutionStore: () => ({}),
}));
vi.mock('../journal/store', () => ({ filesystemAgentAttemptJournal: () => ({}) }));
vi.mock('./attempt', () => ({
  agentAttemptScope: (...args: unknown[]) => agentAttemptScope(...args) as unknown,
}));
vi.mock('../../operations/task-resource', () => ({
  assertAgentDraftTask: (...args: unknown[]) => assertAgentDraftTask(...args) as unknown,
}));

const { judgeAgentTaskScopeWrite } = await import('./execution');
const { deriveAgentScope } = await import('./scope');

const engine = { context: {} } as unknown as SpecFlowEngine;
const target = { specId: 'S1', taskId: 'T1' };
const actor = { class: 'agent', details: { provider: 'claude', sessionId: 's' } };

const attemptExecution = () =>
  readExecutionJournal.mockResolvedValue({ intent: { attempt: { attemptId: 'A1' } } });

function attemptOf(binding: { taskId?: string; taskScopeEditable?: boolean; specId?: string }) {
  return {
    stepFound: true,
    journal: { actor },
    scope: deriveAgentScope({
      kind: 'attempt',
      specId: binding.specId ?? 'S1',
      ...(binding.taskId !== undefined ? { taskId: binding.taskId } : {}),
      attemptId: 'A1',
      step: 'implement',
      attempt: 1,
      producesTasks: binding.taskId === undefined,
      taskScopeEditable: binding.taskScopeEditable ?? false,
    }),
  };
}

beforeEach(() => {
  readExecutionJournal.mockReset();
  agentAttemptScope.mockReset();
  assertAgentDraftTask.mockReset();
});

describe("judging an agent execution's write of a Task's task.md", () => {
  it('does not judge a Turn without an attempt (an ad hoc Turn)', async () => {
    readExecutionJournal.mockResolvedValue({ intent: {} });
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({
      kind: 'not-an-attempt',
    });
  });

  it('fails closed when the execution, the attempt journal or the pinned step cannot be resolved', async () => {
    readExecutionJournal.mockResolvedValue(undefined);
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'unresolved' });

    attemptExecution();
    agentAttemptScope.mockResolvedValue(undefined);
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'unresolved' });

    agentAttemptScope.mockResolvedValue({ ...attemptOf({ taskId: 'T1' }), stepFound: false });
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'unresolved' });

    agentAttemptScope.mockRejectedValue(
      new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The pinned definition is missing.'),
    );
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'unresolved' });
  });

  it("judges a Task attempt's own Task by its step, and refuses any other Task", async () => {
    attemptExecution();
    agentAttemptScope.mockResolvedValue(attemptOf({ taskId: 'T1' }));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'read-only' });
    agentAttemptScope.mockResolvedValue(attemptOf({ taskId: 'T1', taskScopeEditable: true }));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'allowed' });

    // Editable or not, another Task's scope is never its to change.
    agentAttemptScope.mockResolvedValue(attemptOf({ taskId: 'T2', taskScopeEditable: true }));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({
      kind: 'other-task',
      ownTaskId: 'T2',
    });
    agentAttemptScope.mockResolvedValue(attemptOf({ taskId: 'T1', specId: 'S2' }));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toMatchObject({
      kind: 'other-task',
    });
  });

  it("admits a Specification attempt's own draft only, as assertAgentDraftTask judges it", async () => {
    attemptExecution();
    agentAttemptScope.mockResolvedValue(attemptOf({}));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({ kind: 'allowed' });
    expect(assertAgentDraftTask).toHaveBeenCalledWith(expect.anything(), {
      specId: 'S1',
      taskId: 'T1',
      actor,
      agentAttempt: { attemptId: 'A1' },
    });

    assertAgentDraftTask.mockRejectedValue(
      new WorkflowError('WORKFLOW_EXECUTOR_NOT_ALLOWED', 'Not a draft of the step.'),
    );
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({
      kind: 'not-a-draft',
    });
    agentAttemptScope.mockResolvedValue(attemptOf({ specId: 'S2' }));
    expect(await judgeAgentTaskScopeWrite(engine, 'turn', target)).toEqual({
      kind: 'not-a-draft',
    });
  });
});
