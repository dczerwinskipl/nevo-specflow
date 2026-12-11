import type { WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import { describe, expect, it } from 'vitest';

import type { CurrentSpecRecord } from '../repository/model';
import { withRowAttention } from './row-attention';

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
