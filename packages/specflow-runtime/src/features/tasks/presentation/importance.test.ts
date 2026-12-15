import { describe, expect, it } from 'vitest';
import type { TaskListEntry } from '@nevo/specflow-contracts/tasks';
import { byImportance } from './importance';

const row = (id: string, lifecycle: string, reason?: string) =>
  ({
    id,
    status: { id: lifecycle === 'in_progress' ? 'in-progress' : 'ready', lifecycle },
    ...(reason ? { attention: { reason, message: reason } } : {}),
  }) as unknown as TaskListEntry;

describe('Task importance', () => {
  it('puts only attention that needs a person first, as the row marks it', () => {
    const rows = [
      row('launch', 'ready', 'model-missing'),
      row('next', 'ready', 'owner-action'),
      row('working', 'in_progress'),
      row('escalated', 'ready', 'task-escalated'),
    ];

    expect(byImportance(rows, new Set()).map((task) => task.id)).toEqual([
      'escalated',
      'working',
      'launch',
      'next',
    ]);
  });
});
