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

    const { tasks } = authorizeSessionReferences(response, (id) => id === VISIBLE, true).sections;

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

describe('authorizeSessionReferences: an agent that waits for the owner after its Turn', () => {
  it('works, without a word of its Turn, for a caller who may not view its Session', () => {
    const waiting = {
      taskId: 'task-1',
      taskTitle: 'Task',
      step: { id: 'build', title: 'Build' },
      attempt: 1,
      state: 'waiting-for-owner' as const,
      needsOwner: true,
      actor: { provider: 'claude' },
      activityAt: '2026-12-01T10:00:00.000Z',
      sessionId: HIDDEN,
      turnEnded: true as const,
    };
    const response = workspace([]);
    if (response.sections.tasks.state === 'available') {
      response.sections.tasks.data.activeWorks = [waiting];
    }

    const worksFor = (allowed: boolean) => {
      const { tasks } = authorizeSessionReferences(response, () => allowed, true).sections;

      return tasks.state === 'available' ? tasks.data.activeWorks : undefined;
    };

    const { sessionId: _session, turnEnded: _ended, ...rest } = waiting;
    expect(worksFor(true)).toEqual([waiting]);
    expect(worksFor(false)).toEqual([{ ...rest, state: 'working', needsOwner: false }]);
  });
});

describe('authorizeSessionReferences: an agent its provider stopped on a limit', () => {
  it('ended with an error for a caller who may not view limits', () => {
    const stop = {
      cause: 'provider-limit' as const,
      limit: { kind: 'usage' as const, resetsAt: '2026-12-01T17:00:00.000Z' },
    };
    const response = workspace([]);
    if (response.sections.tasks.state === 'available') {
      response.sections.tasks.data.activeWorks = [
        {
          taskId: 'task-1',
          taskTitle: 'Task',
          step: { id: 'build', title: 'Build' },
          attempt: 1,
          state: 'stopped',
          needsOwner: true,
          actor: { provider: 'claude' },
          activityAt: '2026-12-01T10:00:00.000Z',
          stop,
        },
      ];
    }

    const stopFor = (viewLimits: boolean) => {
      const { tasks } = authorizeSessionReferences(response, () => true, viewLimits).sections;

      return tasks.state === 'available' ? tasks.data.activeWorks[0]?.stop : undefined;
    };

    expect(stopFor(true)).toEqual(stop);
    expect(stopFor(false)).toEqual({ cause: 'provider-error' });
  });
});
