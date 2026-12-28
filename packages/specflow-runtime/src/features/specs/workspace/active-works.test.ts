import type { ActiveWork, WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import type { AttentionItem } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { activeWorksOf, type OpenAgentAttempt } from '../../tasks/workspace/active-works';
import { workspaceAttentionOf } from '../../tasks/workspace/engine-contribution';
import { composeActiveWorks, orderActiveWorks } from './active-works';
import type { WorkspaceReadModel } from './repository';

type Sections = WorkspaceReadModel['sections'];

const work = (taskId: string, overrides: Partial<ActiveWork> = {}): ActiveWork => ({
  taskId,
  taskTitle: `Task ${taskId}`,
  step: { id: 'implement', title: 'Implementation' },
  attempt: 1,
  state: 'working',
  needsOwner: false,
  actor: { provider: 'claude' },
  activityAt: '2026-12-01T10:00:00.000Z',
  sessionId: `session-${taskId}`,
  ...overrides,
});

const tasksSection = (
  activeWorks: ActiveWork[],
  attention: WorkspaceAttention[] = [],
): Sections['tasks'] => ({
  state: 'available',
  data: {
    groups: [],
    completed: 0,
    total: 3,
    attention,
    overview: { rows: [], compact: [] },
    activeWorks,
    recentResults: { items: [], hasMore: false },
  },
});

const sessionInput = (sessionId: string): WorkspaceAttention => ({
  id: `session-attention.${sessionId}`,
  kind: 'session',
  title: 'Session',
  reason: 'The session waits for your input.',
  targetId: sessionId,
  priority: 'high',
  code: 'session-input',
  actor: 'owner',
  action: 'answer-session',
});

const sessionsSection = (
  attention: WorkspaceAttention[],
  items: { id: string; updatedAt: string }[] = [],
): Sections['sessions'] => ({
  state: 'available',
  data: {
    items: items.map((item) => ({
      ...item,
      lastActivityAt: item.updatedAt,
      taskIds: [],
      status: 'attention',
      providerId: 'claude',
    })),
    attention,
  },
});

const worksOf = (section: Sections['tasks']) =>
  section.state === 'available' ? section.data.activeWorks : [];

describe('composeActiveWorks', () => {
  it('reads a working attempt whose Session waits for input as waiting for the owner', () => {
    const composed = composeActiveWorks(
      tasksSection([work('a'), work('b')]),
      sessionsSection(
        [sessionInput('session-a')],
        [{ id: 'session-a', updatedAt: '2026-12-01T10:07:00.000Z' }],
      ),
    );

    expect(worksOf(composed)).toEqual([
      work('a', {
        state: 'waiting-for-owner',
        needsOwner: true,
        activityAt: '2026-12-01T10:07:00.000Z',
      }),
      work('b'),
    ]);
  });

  it('never makes a stopped or interrupted attempt waiting', () => {
    const composed = composeActiveWorks(
      tasksSection([
        work('a', { state: 'stopped', needsOwner: true }),
        work('b', { state: 'stopping' }),
      ]),
      sessionsSection([sessionInput('session-a'), sessionInput('session-b')]),
    );

    expect(worksOf(composed).map((entry) => entry.state)).toEqual(['stopped', 'stopping']);
  });

  it('keeps the attempts working when the Sessions cannot be read', () => {
    const composed = composeActiveWorks(tasksSection([work('a')]), {
      state: 'unavailable',
      reason: 'source_unavailable',
    });

    expect(worksOf(composed)).toEqual([work('a')]);
  });
});

describe('orderActiveWorks', () => {
  it('puts those that need the owner first and saved answers last, then the most recent activity, then Task id', () => {
    const ordered = orderActiveWorks([
      work('old', { activityAt: '2026-12-01T09:00:00.000Z' }),
      work('confirm', {
        state: 'awaiting-confirmation',
        needsOwner: true,
        activityAt: '2026-12-01T08:00:00.000Z',
      }),
      work('saved', { state: 'answer-saved', activityAt: '2026-12-01T12:00:00.000Z' }),
      work('new', { activityAt: '2026-12-01T11:00:00.000Z' }),
      work('stopped', {
        state: 'stopped',
        needsOwner: true,
        activityAt: '2026-12-01T10:00:00.000Z',
      }),
      work('tie-b', { activityAt: '2026-12-01T10:00:00.000Z' }),
      work('tie-a', { activityAt: '2026-12-01T10:00:00.000Z' }),
    ]);

    expect(ordered.map((entry) => entry.taskId)).toEqual([
      'stopped',
      'confirm',
      'new',
      'tie-a',
      'tie-b',
      'old',
      'saved',
    ]);
  });
});

describe('the active works and Requires attention', () => {
  const attempt = (taskId: string, extra: Partial<OpenAgentAttempt> = {}): OpenAgentAttempt => ({
    taskId,
    taskTitle: `Task ${taskId}`,
    step: { id: 'implement', title: 'Implementation' },
    attempt: 1,
    position: 'active',
    actor: { provider: 'claude' },
    sessionId: `session-${taskId}`,
    startedAt: '2026-12-01T10:00:00.000Z',
    ...extra,
  });
  const confirmation: AttentionItem = {
    subject: { kind: 'task', specId: 'spec', taskId: 'confirm' },
    step: 'implement',
    stepTitle: 'Implementation',
    confirmationAttempt: { step: 'implement', attempt: 1 },
    reason: 'awaiting-confirmation',
    actor: 'owner',
    action: 'confirm-result',
    message: 'Confirm or reject.',
  };
  const turn = (state: 'working' | 'ended' | 'stopping') =>
    ({
      step: 'implement',
      attempt: 1,
      turn: state,
      startedAt: '2026-12-01T10:01:00.000Z',
    }) as const;

  it('lists every work that needs the owner in Requires attention, and every such item in the list', () => {
    const engineAttention = [confirmation];
    const active = activeWorksOf({
      attempts: [
        attempt('working'),
        attempt('asking'),
        attempt('stopped'),
        attempt('stopping'),
        attempt('confirm', {
          position: 'awaiting-confirmation',
          endedAt: '2026-12-01T10:30:00.000Z',
        }),
      ],
      attention: engineAttention,
      turns: new Map([
        ['working', turn('working')],
        ['asking', turn('working')],
        ['stopped', turn('ended')],
        ['stopping', turn('stopping')],
      ]),
    });
    const taskAttention = [
      ...engineAttention.map((item) => workspaceAttentionOf(item, new Map())),
      ...active.attention,
    ];
    // Another Session (not an attempt's) waits too: it is Requires attention only.
    const sessionAttention = [sessionInput('session-asking'), sessionInput('session-chat')];
    const works = worksOf(
      composeActiveWorks(
        tasksSection(active.works, taskAttention),
        sessionsSection(sessionAttention),
      ),
    );
    const requiresAttention = [...taskAttention, ...sessionAttention];

    expect(works.map((entry) => [entry.taskId, entry.state])).toEqual([
      ['confirm', 'awaiting-confirmation'],
      ['asking', 'waiting-for-owner'],
      ['stopped', 'stopped'],
      ['stopping', 'stopping'],
      ['working', 'working'],
    ]);

    const itemOf = (entry: ActiveWork) =>
      requiresAttention.find((item) =>
        item.kind === 'session'
          ? item.targetId === entry.sessionId
          : item.kind === 'task' && item.targetId === entry.taskId,
      );
    for (const entry of works) {
      expect(Boolean(itemOf(entry)), entry.taskId).toBe(entry.needsOwner);
    }

    const attemptSessions = new Set(works.map((entry) => entry.sessionId));
    for (const item of requiresAttention) {
      const listed =
        item.kind === 'session'
          ? works.find((entry) => entry.sessionId === item.targetId)
          : works.find((entry) => entry.taskId === item.targetId);
      if (item.kind === 'task' || attemptSessions.has(item.targetId)) {
        expect(listed?.needsOwner, item.id).toBe(true);
      }
    }
  });
});
