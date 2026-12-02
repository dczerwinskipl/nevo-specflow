import { CurrentSpecsOverviewSchema } from '@nevo/specflow-contracts/specs/overview';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import type { RequestAuthorization } from '../../../auth';
import type { CurrentSpecRecord } from '../repository/model';
import { getCurrentOverview } from './get-overview';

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
});
