import { describe, expect, it } from 'vitest';

import {
  AGENT_ROUTING_TITLE,
  admitAgentOperation,
  deriveAgentScope,
  taskScopeReadOnlyMessage,
} from './scope';

const scope = deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' });

describe('agent write scope', () => {
  it('gives an ad-hoc Turn the documents of its home Specification, agent notes and new draft Tasks (D11b, ADR 0031, ADR 0042)', () => {
    expect(scope).toEqual({
      kind: 'ad-hoc',
      specId: 'S1',
      operations: [
        'documents.create',
        'documents.save',
        'documents.classify',
        'documents.accept-initial',
        'documents.authoring',
        'tasks.create',
        'notes.add',
        'notes.resolve',
        'notes.reject',
        'notes.reopen',
        'notes.retarget',
        'notes.escalate',
      ],
    });
    expect(deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' })).toEqual(scope);
  });

  it.each([
    'documents.create',
    'documents.save',
    'documents.classify',
    'documents.accept-initial',
    'documents.authoring',
    'tasks.create',
    'notes.add',
    'notes.resolve',
    'notes.reject',
    'notes.reopen',
    'notes.retarget',
    'notes.escalate',
  ])('admits %s of the home Specification', (operation) => {
    expect(admitAgentOperation(scope, { operation, specId: 'S1' })).toEqual({
      admitted: true,
      operation,
    });
  });

  it.each([
    [{ operation: 'tasks.edit', specId: 'S1' }, 'operation-not-in-scope', /may run only/],
    [{ operation: 'tasks.remove', specId: 'S1' }, 'operation-not-in-scope', /may run only/],
    [{ operation: 'tasks.create', specId: 'S2' }, 'other-specification', /S1, not for S2/],
    [{ operation: 'workflow.finish', specId: 'S1' }, 'operation-not-in-scope', /owner/],
    [{ operation: 'notes.add', specId: 'S2' }, 'other-specification', /S1, not for S2/],
    [{ operation: 'documents.save', specId: 'S2' }, 'other-specification', /S1, not for S2/],
    [{ operation: 'documents.save', specId: 'S1', taskId: 'T1' }, 'task-not-in-scope', /Task T1/],
  ] as const)('refuses %o with an actionable reason', (target, reason, message) => {
    const decision = admitAgentOperation(scope, target);
    expect(decision).toMatchObject({ admitted: false, reason });
    expect(decision.admitted === false && decision.message).toMatch(message);
  });

  const attempt = (
    overrides: {
      taskId?: string;
      producesTasks?: boolean;
      taskScopeEditable?: boolean;
      readsPredecessor?: boolean;
    } = {},
  ) =>
    deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      attemptId: '00000000-0000-4000-8000-000000000001',
      step: 'breakdown',
      attempt: 2,
      producesTasks: overrides.producesTasks ?? false,
      taskScopeEditable: overrides.taskScopeEditable ?? false,
      ...(overrides.readsPredecessor !== undefined
        ? { readsPredecessor: overrides.readsPredecessor }
        : {}),
      ...(overrides.taskId !== undefined ? { taskId: overrides.taskId } : {}),
    });

  it('gives an attempt its documents and finish proposal, and Task drafts only for a producing step', () => {
    expect(attempt()).toEqual({
      kind: 'attempt',
      specId: 'S1',
      attempt: { attemptId: '00000000-0000-4000-8000-000000000001', step: 'breakdown', attempt: 2 },
      operations: [
        'documents.create',
        'documents.save',
        'documents.classify',
        'documents.accept-initial',
        'documents.authoring',
        'workflow.finish',
        'notes.add',
        'notes.resolve',
        'notes.reject',
        'notes.reopen',
        'notes.retarget',
        'notes.escalate',
      ],
    });
    expect(attempt({ producesTasks: true }).operations).toEqual([
      'documents.create',
      'documents.save',
      'documents.classify',
      'documents.accept-initial',
      'documents.authoring',
      'tasks.create',
      'tasks.edit',
      'tasks.remove',
      'workflow.finish',
      'notes.add',
      'notes.resolve',
      'notes.reject',
      'notes.reopen',
      'notes.retarget',
      'notes.escalate',
    ]);
    expect(attempt({ producesTasks: true }).draftTasks).toBe(true);
    // A Task subject writes its Task's documents; its finish names the Task.
    expect(attempt({ taskId: 'T1' }).operations).toEqual([
      'documents.create',
      'documents.save',
      'documents.classify',
      'documents.accept-initial',
      'tasks.propose-change',
      'workflow.finish',
      'notes.add',
      'notes.resolve',
      'notes.reject',
      'notes.reopen',
      'notes.retarget',
      'notes.escalate',
    ]);
  });

  it('lets an attempt propose a change of its own read-only Task alone (ADR 0026 D24)', () => {
    const change = (taskId?: string) => ({
      operation: 'tasks.propose-change',
      specId: 'S1',
      ...(taskId !== undefined ? { taskId } : {}),
    });
    const own = attempt({ taskId: 'T1' });

    expect(admitAgentOperation(own, change('T1'))).toMatchObject({ admitted: true });
    for (const other of [change('T2'), change()]) {
      expect(admitAgentOperation(own, other)).toMatchObject({ reason: 'task-not-in-scope' });
    }

    // One that may edit its task.md proposes nothing, and neither does an agent without a Task.
    for (const bound of [
      attempt({ taskId: 'T1', taskScopeEditable: true }),
      attempt({ producesTasks: true }),
      scope,
    ]) {
      expect(admitAgentOperation(bound, change('T1'))).toMatchObject({
        reason: 'operation-not-in-scope',
      });
    }
  });

  it('admits agent notes and their lifecycle in every attempt scope and in an ad-hoc Turn, for its own Specification only (ADR 0031, 0032)', () => {
    for (const bound of [
      scope,
      attempt(),
      attempt({ taskId: 'T1' }),
      attempt({ producesTasks: true }),
    ]) {
      for (const operation of [
        'notes.add',
        'notes.resolve',
        'notes.reject',
        'notes.reopen',
        'notes.retarget',
        'notes.escalate',
      ]) {
        // A note names no subject: a Task subject's notes are judged by the Engine (ADR 0032).
        expect(admitAgentOperation(bound, { operation, specId: 'S1' })).toEqual({
          admitted: true,
          operation,
        });
        expect(admitAgentOperation(bound, { operation, specId: 'S2' })).toMatchObject({
          admitted: false,
          reason: 'other-specification',
        });
      }
    }
  });

  it.each([
    ['documents.save', 'T1', true],
    ['documents.create', 'T1', true],
    ['documents.classify', 'T2', false],
    ['documents.save', undefined, false],
  ] as const)('admits %s of Task %s only for the Task subject (%s)', (operation, taskId, ok) => {
    const decision = admitAgentOperation(attempt({ taskId: 'T1' }), {
      operation,
      specId: 'S1',
      ...(taskId !== undefined ? { taskId } : {}),
    });
    expect(decision).toMatchObject(
      ok ? { admitted: true } : { admitted: false, reason: 'task-not-in-scope' },
    );
  });

  it('admits the finish of the attempt subject only', () => {
    const task = attempt({ taskId: 'T1' });
    expect(
      admitAgentOperation(task, { operation: 'workflow.finish', specId: 'S1', taskId: 'T1' }),
    ).toMatchObject({ admitted: true });
    expect(
      admitAgentOperation(task, { operation: 'workflow.finish', specId: 'S1', taskId: 'T2' }),
    ).toMatchObject({ admitted: false, reason: 'task-not-in-scope' });
    expect(admitAgentOperation(task, { operation: 'workflow.finish', specId: 'S1' })).toMatchObject(
      { admitted: false, reason: 'task-not-in-scope' },
    );
    expect(
      admitAgentOperation(attempt(), { operation: 'tasks.create', specId: 'S1' }),
    ).toMatchObject({ admitted: false, reason: 'operation-not-in-scope' });
    expect(
      admitAgentOperation(attempt({ producesTasks: true }), {
        operation: 'tasks.edit',
        specId: 'S1',
      }),
    ).toMatchObject({ admitted: true, operation: 'tasks.edit' });
  });

  it("admits a producing step's document write of a Task draft by shape, for the Engine to judge", () => {
    expect(
      admitAgentOperation(attempt({ producesTasks: true }), {
        operation: 'documents.save',
        specId: 'S1',
        taskId: 'api',
      }),
    ).toEqual({ admitted: true, operation: 'documents.save', draftTask: 'api' });
    expect(
      admitAgentOperation(attempt(), { operation: 'documents.save', specId: 'S1', taskId: 'api' }),
    ).toMatchObject({ admitted: false, reason: 'task-not-in-scope' });
  });

  it("makes a Task subject's task.md read-only unless its step declares taskScope: edit", () => {
    expect(attempt({ taskId: 'T1' }).taskScope).toBe('read-only');
    expect(attempt({ taskId: 'T1', taskScopeEditable: true }).taskScope).toBe('editable');
    // Only a Task subject has a Task scope: a Specification attempt and an ad hoc Turn have none.
    expect(attempt().taskScope).toBeUndefined();
    expect(attempt({ producesTasks: true }).taskScope).toBeUndefined();
    expect(scope.taskScope).toBeUndefined();
  });

  it('refuses a save of the read-only task.md with an actionable reason, and admits every other write', () => {
    const readOnly = attempt({ taskId: 'T1' });
    const decision = admitAgentOperation(readOnly, {
      operation: 'documents.save',
      specId: 'S1',
      taskId: 'T1',
      documentId: 'task',
    });
    expect(decision).toMatchObject({ admitted: false, reason: 'task-scope-read-only' });
    expect(decision.admitted === false && decision.message).toBe(taskScopeReadOnlyMessage('T1'));
    expect(taskScopeReadOnlyMessage('T1')).toMatch(/read-only in this step/);
    expect(taskScopeReadOnlyMessage('T1')).toContain(`"${AGENT_ROUTING_TITLE}" in your brief`);

    // Other documents of the Task, new documents, notes and the finish stay admitted.
    for (const target of [
      { operation: 'documents.save', specId: 'S1', taskId: 'T1', documentId: 'review' },
      { operation: 'documents.create', specId: 'S1', taskId: 'T1' },
      { operation: 'notes.add', specId: 'S1' },
      { operation: 'workflow.finish', specId: 'S1', taskId: 'T1' },
    ]) {
      expect(admitAgentOperation(readOnly, target)).toMatchObject({ admitted: true });
    }

    // The step declares taskScope: edit.
    expect(
      admitAgentOperation(attempt({ taskId: 'T1', taskScopeEditable: true }), {
        operation: 'documents.save',
        specId: 'S1',
        taskId: 'T1',
        documentId: 'task',
      }),
    ).toMatchObject({ admitted: true, operation: 'documents.save' });
    // A producing step's draft task.md is admitted by shape (the Engine judges the draft).
    expect(
      admitAgentOperation(attempt({ producesTasks: true }), {
        operation: 'documents.save',
        specId: 'S1',
        taskId: 'api',
        documentId: 'task',
      }),
    ).toEqual({ admitted: true, operation: 'documents.save', draftTask: 'api' });
  });

  it('admits accepting the initial content of task.md exactly like saving it', () => {
    const target = { operation: 'documents.accept-initial', specId: 'S1', documentId: 'task' };
    // A Task attempt's read-only task.md: refused, with the same reason as a save.
    expect(
      admitAgentOperation(attempt({ taskId: 'T1' }), { ...target, taskId: 'T1' }),
    ).toMatchObject({ admitted: false, reason: 'task-scope-read-only' });
    expect(
      admitAgentOperation(attempt({ taskId: 'T1', taskScopeEditable: true }), {
        ...target,
        taskId: 'T1',
      }),
    ).toMatchObject({ admitted: true, operation: 'documents.accept-initial' });
    // A planner's draft: admitted by shape, for the Engine to judge the draft.
    expect(
      admitAgentOperation(attempt({ producesTasks: true }), { ...target, taskId: 'api' }),
    ).toEqual({ admitted: true, operation: 'documents.accept-initial', draftTask: 'api' });
    expect(admitAgentOperation(attempt(), { ...target, taskId: 'api' })).toMatchObject({
      admitted: false,
      reason: 'task-not-in-scope',
    });
  });

  it('grants the previous-conversation read only to an attempt whose archetype continues other work (ADR 0036)', () => {
    expect(attempt({ readsPredecessor: true }).operations.at(-1)).toBe('workflow.previous');
    expect(
      admitAgentOperation(attempt({ taskId: 'T1', readsPredecessor: true }), {
        operation: 'workflow.previous',
        specId: 'S1',
        taskId: 'T1',
      }),
    ).toEqual({ admitted: true, operation: 'workflow.previous' });
    // Another subject is refused like any operation.
    expect(
      admitAgentOperation(attempt({ readsPredecessor: true }), {
        operation: 'workflow.previous',
        specId: 'S2',
      }),
    ).toMatchObject({ admitted: false, reason: 'other-specification' });

    const independent = admitAgentOperation(attempt({ readsPredecessor: false }), {
      operation: 'workflow.previous',
      specId: 'S1',
    });
    expect(independent).toMatchObject({ admitted: false, reason: 'operation-not-in-scope' });
    expect(independent.admitted === false && independent.message).toMatch(/judges independently/);

    const adHoc = admitAgentOperation(scope, { operation: 'workflow.previous', specId: 'S1' });
    expect(adHoc.admitted === false && adHoc.message).toMatch(/Session view/);
  });
});
