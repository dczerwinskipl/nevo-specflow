import { describe, expect, it } from 'vitest';

import type { AgentAttemptJournal, WorkflowDependencies } from '@nevo/specflow-engine';

import {
  agentStepOrigins,
  agentStepTitle,
  sessionStepAttempts,
  shownSessionTitle,
} from './session-titles';

describe('agent step Session titles at read time', () => {
  it('names each agent Session by the step and attempt it was made for, with the Task title', async () => {
    const workflow = {
      store: {
        read: () =>
          Promise.resolve({
            specId: 'SPEC-1',
            manifests: [{ value: { id: 'T-1', title: 'Login form' } }],
            runs: [
              {
                value: {
                  taskId: 'T-1',
                  run: {
                    workflow: { id: 'task-flow', version: 1 },
                    attempts: [
                      {
                        sequence: 1,
                        step: 'implement',
                        attempt: 2,
                        startedAt: '2026-11-21T10:00:00Z',
                        actor: { class: 'agent', details: { sessionId: 's-1' } },
                      },
                    ],
                    returns: [],
                  },
                },
              },
            ],
          }),
      },
      catalogue: {
        workflow: () => ({ steps: [{ id: 'implement', title: 'Implement' }] }),
      },
    } as unknown as Pick<WorkflowDependencies, 'catalogue' | 'store'>;

    const origins = await agentStepOrigins(() => Promise.resolve(workflow), 'SPEC-1');

    expect(Object.fromEntries(origins)).toEqual({
      's-1': {
        stepId: 'implement',
        stepTitle: 'Implement',
        attempt: 2,
        taskId: 'T-1',
        taskTitle: 'Login form',
      },
    });
    expect(agentStepTitle(origins.get('s-1')!)).toBe('Implement · attempt 2 · Login form');
  });

  it('replaces only no title or the generic one an older Session was created with', () => {
    expect(shownSessionTitle('Agent step execution', 'Implement · attempt 2')).toBe(
      'Implement · attempt 2',
    );
    expect(shownSessionTitle(undefined, 'Implement · attempt 2')).toBe('Implement · attempt 2');
    expect(shownSessionTitle('My notes', 'Implement · attempt 2')).toBe('My notes');
    expect(shownSessionTitle('Agent step execution', undefined)).toBe('Agent step execution');
  });
});

describe('the step attempts of a Session at read time', () => {
  it('lists each with the Turn that finished it: the last its journal bound, none while open', async () => {
    const bound = (attemptId: string, step: string, attempt: number, ended: boolean) => ({
      sequence: attempt,
      step,
      attempt,
      startedAt: `2026-11-21T1${attempt}:00:00Z`,
      actor: { class: 'agent', details: { sessionId: 's-1' } },
      hostData: { kind: 'agent-attempt', attemptId, workspaceId: 'w' },
      ...(ended ? { endedAt: `2026-11-21T1${attempt}:30:00Z` } : {}),
    });
    const workflow = {
      store: {
        read: () =>
          Promise.resolve({
            specId: 'SPEC-1',
            manifests: [{ value: { id: 'T-1', title: 'Login form' } }],
            runs: [
              {
                value: {
                  taskId: 'T-1',
                  run: {
                    workflow: { id: 'task-flow', version: 1 },
                    attempts: [
                      bound('a-1', 'implement', 1, true),
                      bound('a-2', 'review', 2, false),
                    ],
                    returns: [],
                  },
                },
              },
            ],
          }),
      },
      catalogue: {
        workflow: () => ({
          steps: [
            { id: 'implement', title: 'Implement' },
            { id: 'review', title: 'Review' },
          ],
        }),
      },
    } as unknown as Pick<WorkflowDependencies, 'catalogue' | 'store'>;
    const journals = {
      read: (attemptId: string) =>
        Promise.resolve({
          operationId: attemptId,
          // The owner's message continued the attempt in a second Turn: that one finished it.
          turns: [{ turnId: 'turn-1' }, { turnId: 'turn-2' }],
        } as unknown as AgentAttemptJournal),
    };

    await expect(sessionStepAttempts(workflow, journals, 'SPEC-1', 's-1')).resolves.toEqual([
      {
        attemptId: 'a-1',
        stepId: 'implement',
        stepTitle: 'Implement',
        attempt: 1,
        taskId: 'T-1',
        finishedTurnId: 'turn-2',
      },
      { attemptId: 'a-2', stepId: 'review', stepTitle: 'Review', attempt: 2, taskId: 'T-1' },
    ]);
    await expect(sessionStepAttempts(workflow, journals, 'SPEC-1', 's-other')).resolves.toEqual([]);
  });
});
