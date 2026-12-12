import type { ActiveWork, WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import { describe, expect, it } from 'vitest';

import type { CurrentSpecRecord } from '../repository/model';
import { withRowAttention, withRunningTasks } from './row-attention';

const item = (code: string, extra: Partial<WorkspaceAttention> = {}): WorkspaceAttention => ({
  id: `item.${code}`,
  kind: 'task',
  title: code,
  reason: code,
  code,
  ...extra,
});

const row = (own?: WorkspaceAttention): CurrentSpecRecord => ({
  id: 'spec-1',
  title: 'Spec',
  updatedAt: '2026-12-01T10:00:00.000Z',
  progress: { completed: 0, total: 2 },
  workflow: { kind: 'step', state: 'waiting' },
  signals: own
    ? [
        {
          id: 'workflow-attention',
          kind: 'attention',
          label: 'Requires attention',
          count: 1,
          priority: 0,
          target: { kind: 'specification', specId: 'spec-1' },
        },
      ]
    : [],
  ...(own ? { attention: { first: own } } : {}),
  currentExecutions: [],
});

describe('withRowAttention: the lead item', () => {
  it('leads with an interrupted attempt over a workflow item the Overview folds into Next', () => {
    const attempt = item('attempt-interrupted');
    const lead = withRowAttention(row(item('provider-not-chosen')), {
      sessions: [],
      attempts: [attempt],
    });

    expect(lead.attention).toEqual({ first: attempt });
    // Sort and count unchanged: every item still counts.
    expect(lead.signals?.find((signal) => signal.id === 'workflow-attention')?.count).toBe(2);
  });

  it("follows the Overview's Needs you order among items that need a person", () => {
    const own = item('tasks-stuck', { kind: 'specification' });
    const session = item('session-input', { kind: 'session' });

    expect(withRowAttention(row(own), { sessions: [session], attempts: [] }).attention).toEqual({
      first: session,
    });
    // The Overview lists attempt rows before attention rows.
    const unknown = item('attempt-outcome-unknown');
    expect(withRowAttention(row(own), { sessions: [], attempts: [unknown] }).attention).toEqual({
      first: unknown,
    });

    const broken = item('task-broken', { priority: 'critical' });
    expect(withRowAttention(row(broken), { sessions: [session], attempts: [] }).attention).toEqual({
      first: broken,
    });
    expect(withRowAttention(row(broken), { sessions: [], attempts: [unknown] }).attention).toEqual({
      first: unknown,
    });
  });
});

describe('withRunningTasks: the running Tasks of a wait step, as the Overview counts them', () => {
  const work = (taskId: string, state: ActiveWork['state'], sessionId?: string): ActiveWork => ({
    taskId,
    taskTitle: taskId,
    step: { id: 'implement', title: 'Implement' },
    attempt: 1,
    state,
    needsOwner: false,
    actor: { actorId: 'agent' },
    activityAt: '2026-12-01T10:00:00.000Z',
    ...(sessionId ? { sessionId } : {}),
  });
  const waiting: CurrentSpecRecord = {
    ...row(),
    workflow: {
      kind: 'step',
      state: 'waiting',
      tasks: { open: 5, total: 6, inProgress: 5, readyToStart: 0 },
    },
  };

  it('counts working, stopping and owner-working attempts, not interrupted or waiting ones', () => {
    const counted = withRunningTasks(
      waiting,
      [
        work('T-1', 'working', 'S-1'),
        work('T-2', 'owner-working'),
        work('T-3', 'interrupted', 'S-3'),
        work('T-4', 'awaiting-confirmation', 'S-4'),
        // Its Session waits for the owner's input: waiting for the owner, as on the Overview.
        work('T-5', 'working', 'S-5'),
      ],
      [item('session-input', { kind: 'session', targetId: 'S-5' })],
    );

    expect(counted.workflow).toMatchObject({ tasks: { inProgress: 5, running: 2 } });
  });

  it('leaves a row that is not at a wait step as it is', () => {
    const active = row();

    expect(withRunningTasks(active, [work('T-1', 'working')], [])).toBe(active);
  });
});
