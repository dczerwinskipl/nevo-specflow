import type {
  RecentResult,
  SpecificationWorkspaceResponse,
} from '@nevo/specflow-contracts/specs/workspace';
import { describe, expect, it } from 'vitest';

import { authorizeSessionReferences } from './authorize-projection';

const VISIBLE = '00000000-0000-4000-8000-000000000001';
const HIDDEN = '00000000-0000-4000-8000-000000000002';

const result = (sequence: number, sessionId?: string): RecentResult => ({
  subject: { kind: 'task', taskId: 'api', taskTitle: 'API' },
  step: { id: 'implement', title: 'Implement' },
  attempt: sequence,
  sequence,
  at: `2026-12-01T10:0${String(sequence)}:00.000Z`,
  transition: { id: 'done' },
  target: { kind: 'step', step: { id: 'review', title: 'Review' } },
  actor: sessionId ? { provider: 'claude' } : { actorId: 'owner' },
  ...(sessionId ? { sessionId } : {}),
  hasFeedback: false,
});

function workspace(items: RecentResult[]): SpecificationWorkspaceResponse {
  return {
    revision: '1',
    workspaceId: '0b8f1c1e-0a11-4c6e-9a01-000000000001',
    specification: {
      id: 'spec-1',
      title: 'Spec',
      summary: '',
      preparationState: 'prepared',
      attention: [],
    },
    sections: {
      tasks: {
        state: 'available',
        data: {
          groups: [],
          completed: 0,
          total: 1,
          attention: [],
          overview: { rows: [], compact: [] },
          activeWorks: [],
          recentResults: { items, hasMore: true },
        },
      },
      documents: { state: 'unavailable', reason: 'not_implemented' },
      sessions: { state: 'available', data: { items: [], attention: [] } },
      activity: { state: 'available', data: { items: [] } },
      repository: { state: 'available', data: { attention: [] } },
      changes: { state: 'unavailable', reason: 'not_implemented' },
    },
    actions: { startSession: { available: false } },
  };
}

describe('authorizeSessionReferences: recent results', () => {
  it('keeps every result and drops only the Session link the caller may not view', () => {
    const response = workspace([result(3, HIDDEN), result(2, VISIBLE), result(1)]);

    const { tasks } = authorizeSessionReferences(response, (id) => id === VISIBLE).sections;

    expect(tasks.state === 'available' && tasks.data.recentResults).toEqual({
      items: [
        (({ sessionId: _hidden, ...rest }) => rest)(result(3, HIDDEN)),
        result(2, VISIBLE),
        result(1),
      ],
      hasMore: true,
    });
  });
});
