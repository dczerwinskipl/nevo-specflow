import { describe, expect, it } from 'vitest';

import type { WorkflowDependencies } from '../../operations/loaded-execution';
import type { AgentAttemptJournal } from '../journal/model';
import {
  readAgentSessionAttempts,
  readAgentSessionOrigins,
  readAgentTaskChangeWaits,
} from './sessions';

const agent = (sessionId: string, archetype = 'planner') => ({
  class: 'agent',
  details: { archetype, provider: 'claude', sessionId },
});
const owner = { class: 'human', details: { userId: 'owner' } };
const attempt = (step: string, number: number, startedAt: string, actor: unknown) => ({
  sequence: number,
  step,
  attempt: number,
  startedAt,
  actor,
});
const run = (workflow: string, attempts: unknown[]) => ({
  workflow: { id: workflow, version: 1 },
  attempts,
  returns: [],
});

/** The run records of one Specification, as the store reads them; the catalogue's step titles. */
function workflowOf(): Pick<WorkflowDependencies, 'catalogue' | 'store'> {
  const snapshot = {
    specId: 'SPEC-1',
    specification: {
      value: {
        run: run('spec-flow', [
          attempt('breakdown', 1, '2026-11-20T10:00:00Z', agent('s-spec')),
          attempt('breakdown', 2, '2026-11-20T11:00:00Z', owner),
          // A reused Session keeps the attempt it was made for.
          attempt('breakdown', 3, '2026-11-20T12:00:00Z', agent('s-spec', 'reviewer')),
        ]),
      },
    },
    manifests: [{ value: { id: 'T-1', title: 'Login form' } }],
    runs: [
      {
        value: {
          specId: 'SPEC-1',
          taskId: 'T-1',
          run: run('task-flow', [
            attempt('implement', 1, '2026-11-21T10:00:00Z', agent('s-task')),
            attempt('gone', 1, '2026-11-21T11:00:00Z', agent('s-gone')),
          ]),
        },
      },
    ],
  };
  const definitions: Record<string, { steps: { id: string; title: string }[] }> = {
    'spec-flow': { steps: [{ id: 'breakdown', title: 'Break the solution down' }] },
    'task-flow': { steps: [{ id: 'implement', title: 'Implement' }] },
  };

  return {
    store: { read: () => Promise.resolve(snapshot) },
    catalogue: { workflow: (id: string) => definitions[id] },
  } as unknown as Pick<WorkflowDependencies, 'catalogue' | 'store'>;
}

describe('the agent attempt each agent Session was made for', () => {
  it('is read from the run records: step title, attempt and the Task, the first attempt of a reused Session', async () => {
    const origins = await readAgentSessionOrigins(workflowOf(), 'SPEC-1');

    expect(Object.fromEntries(origins)).toEqual({
      's-spec': {
        subject: { kind: 'specification', specId: 'SPEC-1' },
        step: { id: 'breakdown', title: 'Break the solution down' },
        attempt: 1,
        // It works in the role of its latest attempt.
        latestArchetype: 'reviewer',
      },
      's-task': {
        subject: { kind: 'task', specId: 'SPEC-1', taskId: 'T-1' },
        step: { id: 'implement', title: 'Implement' },
        attempt: 1,
        task: { id: 'T-1', title: 'Login form' },
        latestArchetype: 'planner',
      },
      // A step the pinned workflow no longer defines is named by its id.
      's-gone': {
        subject: { kind: 'task', specId: 'SPEC-1', taskId: 'T-1' },
        step: { id: 'gone', title: 'gone' },
        attempt: 1,
        task: { id: 'T-1', title: 'Login form' },
        latestArchetype: 'planner',
      },
    });
  });
});

describe('the agent attempts that worked in a Session', () => {
  /** A reused Session: Implement 1 and 2 ended here, Review runs in it now; another Session's. */
  function reusedWorkflow(): Pick<WorkflowDependencies, 'catalogue' | 'store'> {
    const bound = (id: string, step: string, number: number, at: string, ended: boolean) => ({
      ...attempt(step, number, at, agent(id === 'a-other' ? 's-other' : 's-task')),
      hostData: { kind: 'agent-attempt', attemptId: id, workspaceId: 'w' },
      ...(ended ? { endedAt: at } : {}),
    });
    const snapshot = {
      specId: 'SPEC-1',
      manifests: [{ value: { id: 'T-1', title: 'Login form' } }],
      runs: [
        {
          value: {
            specId: 'SPEC-1',
            taskId: 'T-1',
            run: run('task-flow', [
              bound('a-review', 'review', 1, '2026-11-21T13:00:00Z', false),
              bound('a-impl-1', 'implement', 1, '2026-11-21T10:00:00Z', true),
              bound('a-other', 'implement', 2, '2026-11-21T11:00:00Z', true),
              bound('a-impl-3', 'implement', 3, '2026-11-21T12:00:00Z', true),
              // An owner's attempt names no Session.
              attempt('implement', 4, '2026-11-21T12:30:00Z', owner),
            ]),
          },
        },
      ],
    };
    const definitions: Record<string, { steps: { id: string; title: string }[] }> = {
      'task-flow': {
        steps: [
          { id: 'implement', title: 'Implement' },
          { id: 'review', title: 'Review' },
        ],
      },
    };

    return {
      store: { read: () => Promise.resolve(snapshot) },
      catalogue: { workflow: (id: string) => definitions[id] },
    } as unknown as Pick<WorkflowDependencies, 'catalogue' | 'store'>;
  }

  /** Each attempt's journal: its Turns in binding order (a Continue bound the second). */
  const journals = (missing: readonly string[] = []) => ({
    read: (attemptId: string) =>
      Promise.resolve(
        missing.includes(attemptId)
          ? undefined
          : ({
              operationId: attemptId,
              turns: [{ turnId: `${attemptId}-t1` }, { turnId: `${attemptId}-t2` }],
            } as unknown as AgentAttemptJournal),
      ),
  });

  it('lists them oldest first, each ended one with the last Turn its journal bound', async () => {
    const attempts = await readAgentSessionAttempts(
      reusedWorkflow(),
      journals(),
      'SPEC-1',
      's-task',
    );

    expect(attempts).toEqual([
      {
        attemptId: 'a-impl-1',
        subject: { kind: 'task', specId: 'SPEC-1', taskId: 'T-1' },
        step: { id: 'implement', title: 'Implement' },
        attempt: 1,
        task: { id: 'T-1', title: 'Login form' },
        finishedTurnId: 'a-impl-1-t2',
      },
      expect.objectContaining({ attemptId: 'a-impl-3', attempt: 3, finishedTurnId: 'a-impl-3-t2' }),
      expect.objectContaining({ attemptId: 'a-review', step: { id: 'review', title: 'Review' } }),
    ]);
    // Still open: no Turn finished it yet.
    expect(attempts[2]?.finishedTurnId).toBeUndefined();
  });

  it('with a limit, keeps the latest attempts and reads only their journals', async () => {
    const read = journals();
    const reads: string[] = [];
    const attempts = await readAgentSessionAttempts(
      reusedWorkflow(),
      { read: (attemptId) => (reads.push(attemptId), read.read(attemptId)) },
      'SPEC-1',
      's-task',
      2,
    );

    expect(attempts.map((attempt) => attempt.attemptId)).toEqual(['a-impl-3', 'a-review']);
    // The open Review has no journal to read; the older attempt is never read.
    expect(reads).toEqual(['a-impl-3']);
  });

  it('names the Session whose open attempt waits for the answer to a Task change', async () => {
    const reads: string[] = [];
    const waits = (state: string) =>
      readAgentTaskChangeWaits(
        reusedWorkflow(),
        {
          read(attemptId) {
            reads.push(attemptId);

            return Promise.resolve({
              operationId: attemptId,
              turns: [],
              taskChanges: [{ state, proposedAt: '2026-11-21T13:05:00Z' }],
            } as unknown as AgentAttemptJournal);
          },
        },
        'SPEC-1',
      );

    expect(await waits('open')).toEqual(new Map([['s-task', '2026-11-21T13:05:00Z']]));
    expect(await waits('denied')).toEqual(new Map());
    // The attempts that ended ask nobody: their journals are not read.
    expect(new Set(reads)).toEqual(new Set(['a-review']));
  });

  it('leaves the Turn out when the journal cannot be read, and never takes another attempt’s', async () => {
    const attempts = await readAgentSessionAttempts(
      reusedWorkflow(),
      {
        read: (attemptId) =>
          attemptId === 'a-impl-1'
            ? Promise.resolve(undefined)
            : Promise.resolve({
                operationId: 'a-elsewhere',
                turns: [{ turnId: 'x' }],
              } as unknown as AgentAttemptJournal),
      },
      'SPEC-1',
      's-task',
    );

    expect(attempts.map((item) => item.finishedTurnId)).toEqual([undefined, undefined, undefined]);
  });
});
