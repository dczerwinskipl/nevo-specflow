import { CurrentSpecsOverviewSchema } from '@nevo/specflow-contracts/specs/overview';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import type { RequestAuthorization } from '../../../auth';
import type { CurrentSpecRecord } from '../repository/model';
import { getCurrentOverview } from './get-overview';
import type { SpecificationAttemptTurn } from './row-attention';

const everyone = {
  can: () => true,
  filterByCapability: <T>(items: readonly T[]) => [...items],
} as unknown as RequestAuthorization;

function record(overrides: Partial<CurrentSpecRecord>): CurrentSpecRecord {
  return {
    id: 'spec',
    title: 'Spec',
    updatedAt: '2026-11-25T10:00:00.000Z',
    progress: { completed: 0, total: 2 },
    workflow: { kind: 'step', state: 'ready', step: { title: 'Review', position: 5, count: 7 } },
    signals: [],
    currentExecutions: [],
    ...overrides,
  };
}

describe('getCurrentOverview', () => {
  it('passes the first attention item and an unreadable reason on to the response', async () => {
    const items = [
      record({
        id: 'attention',
        signals: [
          {
            id: 'workflow-attention',
            kind: 'attention',
            label: 'Requires attention',
            count: 2,
            priority: 0,
            target: { kind: 'specification', specId: 'attention' },
          },
        ],
        attention: {
          first: {
            id: 'specification-attention',
            kind: 'specification',
            title: 'Review',
            reason: 'The owner starts Review.',
            code: 'owner-action',
            stepTitle: 'Review',
            actor: 'owner',
            action: 'start-step',
          },
        },
      }),
      record({ id: 'broken', workflow: null, signals: null, unreadable: { reason: 'invalid' } }),
    ];
    const overview = await getCurrentOverview({
      authorization: everyone,
      repository: {
        readCurrent: () => Promise.resolve({ revision: 'r', items }),
        readArchive: () => Promise.resolve({ revision: 'r', items: [] }),
      },
      sections: ['requires-attention', 'in-progress', 'not-started', 'ended'],
    });

    expect(overview.items[0]).toMatchObject({
      classification: { section: 'requires-attention', count: 2 },
      attention: { first: { action: 'start-step', stepTitle: 'Review' } },
    });
    expect(overview.items[1]).toMatchObject({
      workflow: null,
      classification: { section: 'unknown' },
      unreadable: { reason: 'invalid' },
    });
    expect(Value.Check(CurrentSpecsOverviewSchema, overview)).toBe(true);
  });

  it('leads a row with a Session that waits for the owner, as the Overview does (D9)', async () => {
    // An agent attempt at the step asked a question: the workflow itself has no attention item.
    const asking = record({
      id: 'asking',
      workflow: {
        kind: 'step',
        state: 'active',
        step: { title: 'Gather requirements', position: 1, count: 7 },
        attempt: {
          number: 1,
          startedAt: '2026-12-02T08:12:00.000Z',
          actor: { class: 'agent', details: { provider: 'claude' } } as never,
        },
      },
    });
    const sessionItem = {
      id: 'session-attention.s1',
      kind: 'session' as const,
      title: 'Gather requirements · attempt 1',
      reason: 'The session waits for your input.',
      targetId: 's1',
      priority: 'high' as const,
      code: 'session-input',
      actor: 'owner' as const,
      action: 'answer-session' as const,
    };
    const hidden = { ...sessionItem, id: 'session-attention.s2', targetId: 's2' };
    const overview = await getCurrentOverview({
      authorization: {
        ...everyone,
        // The caller may not see Session s2.
        can: (check: { scope: { sessionId?: string } }) => check.scope.sessionId !== 's2',
      } as unknown as RequestAuthorization,
      repository: {
        readCurrent: () =>
          Promise.resolve({ revision: 'r', items: [asking, record({ id: 'quiet' })] }),
        readArchive: () => Promise.resolve({ revision: 'r', items: [] }),
      },
      sections: ['requires-attention', 'in-progress', 'not-started', 'ended'],
      rowAttention: {
        sessionInput: (specId) =>
          Promise.resolve(
            specId === 'asking'
              ? {
                  attention: [sessionItem, hidden],
                  identities: [
                    { projectId: 'p', sessionId: 's1', specId: 'asking' },
                    { projectId: 'p', sessionId: 's2', specId: 'asking' },
                  ],
                }
              : { attention: [], identities: [] },
          ),
      },
    });

    expect(overview.items[0]).toMatchObject({
      id: 'asking',
      classification: { section: 'requires-attention', count: 1 },
      attention: { first: { kind: 'session', targetId: 's1', code: 'session-input' } },
    });
    expect(overview.items[1]).toMatchObject({
      id: 'quiet',
      classification: { section: 'in-progress' },
    });
    expect(Value.Check(CurrentSpecsOverviewSchema, overview)).toBe(true);
  });

  it('says an interrupted Task attempt as the Overview does, reads only rows that can have one, and isolates a failed row', async () => {
    const waiting = (id: string, inProgress: number): CurrentSpecRecord =>
      record({
        id,
        workflow: {
          kind: 'step',
          state: 'waiting',
          step: { title: 'Tasks', position: 4, count: 7 },
          tasks: { open: 3, total: 3, inProgress, readyToStart: 0 },
        },
      });
    const interrupted = {
      id: 'task-attention.T-1',
      kind: 'task' as const,
      title: 'Token endpoint',
      targetId: 'T-1',
      priority: 'normal' as const,
      reason: 'The agent stopped without a result.',
      code: 'attempt-interrupted',
      stepTitle: 'Implement',
      actor: 'owner' as const,
    };
    const attemptReads: string[] = [];
    const sessionReads: string[] = [];
    const errors: string[] = [];
    const overview = await getCurrentOverview({
      authorization: everyone,
      repository: {
        readCurrent: () =>
          Promise.resolve({
            revision: 'r',
            items: [
              waiting('stopped', 1),
              waiting('idle', 0),
              waiting('broken', 1),
              record({ id: 'ended', workflow: { kind: 'ended', outcome: 'completed' } }),
            ],
          }),
        readArchive: () => Promise.resolve({ revision: 'r', items: [] }),
      },
      sections: ['requires-attention', 'in-progress', 'not-started', 'ended'],
      rowAttention: {
        sessionInput: (specId) => {
          sessionReads.push(specId);

          return Promise.resolve({ attention: [], identities: [] });
        },
        attemptAttention: (specId) => {
          attemptReads.push(specId);
          if (specId === 'broken') {
            return Promise.reject(new Error('unexpected'));
          }

          return Promise.resolve([interrupted]);
        },
      },
      log: { error: (_details, message) => errors.push(message) },
    });

    expect(overview.items.find((item) => item.id === 'stopped')).toMatchObject({
      classification: { section: 'requires-attention', count: 1 },
      attention: { first: { code: 'attempt-interrupted', targetId: 'T-1' } },
    });
    // Only rows with a Task in progress are read for attempts; an ended row is not read at all.
    expect(attemptReads.sort()).toEqual(['broken', 'stopped']);
    expect(sessionReads).not.toContain('ended');
    // One row's failure is logged and leaves that row with its workflow's facts.
    expect(overview.items.find((item) => item.id === 'broken')).toMatchObject({
      classification: { section: 'in-progress' },
    });
    expect(errors).toHaveLength(1);
    expect(Value.Check(CurrentSpecsOverviewSchema, overview)).toBe(true);
  });

  it("adds the Specification's own interrupted agent attempt, never one that still works", async () => {
    const agentStep = (id: string, number = 1): CurrentSpecRecord =>
      record({
        id,
        workflow: {
          kind: 'step',
          state: 'active',
          step: { title: 'Gather requirements', position: 1, count: 7 },
          attempt: {
            number,
            startedAt: '2026-12-02T14:09:58.884Z',
            actor: { class: 'agent', details: { provider: 'claude', archetype: 'spec-writer' } },
          },
        },
      });
    const turns: Record<string, SpecificationAttemptTurn> = {
      // A hard kill ended the Turn without a result (dogfood 5b, nevo-10).
      killed: { step: 'requirements', attempt: 1, turn: 'ended' },
      working: { step: 'requirements', attempt: 1, turn: 'working' },
      applying: { step: 'requirements', attempt: 1, turn: 'ended', applying: true },
      lost: { step: 'requirements', attempt: 1, turn: 'unknown' },
      // A reading of another attempt is never applied to the row's.
      stale: { step: 'requirements', attempt: 1, turn: 'ended' },
    };
    const reads: string[] = [];
    const overview = await getCurrentOverview({
      authorization: everyone,
      repository: {
        readCurrent: () =>
          Promise.resolve({
            revision: 'r',
            items: [
              agentStep('killed'),
              agentStep('working'),
              agentStep('applying'),
              agentStep('lost'),
              agentStep('stale', 2),
              record({ id: 'owner' }),
            ],
          }),
        readArchive: () => Promise.resolve({ revision: 'r', items: [] }),
      },
      sections: ['requires-attention', 'in-progress', 'not-started', 'ended'],
      rowAttention: {
        specificationAttempt: (specId) => {
          reads.push(specId);

          return Promise.resolve(turns[specId]);
        },
      },
    });
    const item = (id: string) => overview.items.find((entry) => entry.id === id);

    expect(item('killed')).toMatchObject({
      classification: { section: 'requires-attention', count: 1 },
      attention: {
        first: {
          kind: 'specification',
          targetId: 'killed',
          code: 'attempt-interrupted',
          stepTitle: 'Gather requirements',
        },
      },
    });
    expect(item('lost')).toMatchObject({
      attention: { first: { code: 'attempt-outcome-unknown' } },
    });
    for (const id of ['working', 'applying', 'stale']) {
      expect(item(id)).toMatchObject({ classification: { section: 'in-progress' } });
      expect(item(id)?.attention).toBeUndefined();
    }

    // Only a row whose own step an agent works on is read.
    expect(reads).not.toContain('owner');
    expect(Value.Check(CurrentSpecsOverviewSchema, overview)).toBe(true);
  });
});
