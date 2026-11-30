// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskHistoryPage, TaskSnapshot } from '@nevo/specflow-contracts/specs/workspace';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import type { TaskApi } from '../api';
import { useTaskHistory } from './useTaskPages';

afterEach(cleanup);

/** A Task snapshot with only what the history read uses: its revision and history lease. */
const snapshotAt = (revision: string) =>
  ({
    revision,
    sections: { history: { state: 'available', data: { token: `token-${revision}` } } },
  }) as unknown as TaskSnapshot;

const page = (ids: readonly string[]) =>
  ({ items: ids.map((id) => ({ id })), nextCursor: null }) as unknown as TaskHistoryPage;

function History({ snapshot, taskId = 'task' }: { snapshot: TaskSnapshot; taskId?: string }) {
  const query = useTaskHistory('spec', taskId, snapshot);
  const entries = query.data?.pages.flatMap((entry) => entry.items) ?? [];

  return (
    <div>
      {query.isPending ? <p>Loading history</p> : null}
      <ul>
        {entries.map((entry) => (
          <li key={entry.id} data-entry={entry.id}>
            {entry.id}
          </li>
        ))}
      </ul>
    </div>
  );
}

function renderHistory(getHistory: NonNullable<TaskApi['getHistory']>) {
  const services = createSpecFlowAppServices({
    taskApi: { getTaskList: vi.fn(), getTask: vi.fn(), getHistory },
  });
  const client = createSpecFlowQueryClient();
  const ui = (snapshot: TaskSnapshot, taskId?: string) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <History snapshot={snapshot} {...(taskId ? { taskId } : {})} />
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const view = render(ui(snapshotAt('r1')));

  return {
    ...view,
    rerenderAt: (revision: string, taskId?: string) =>
      view.rerender(ui(snapshotAt(revision), taskId)),
  };
}

describe('the Task history while the Task moves on', () => {
  it('keeps its rows mounted, without a loading state, while a new revision is read', async () => {
    let releaseSecond!: (value: TaskHistoryPage) => void;
    const getHistory = vi.fn<NonNullable<TaskApi['getHistory']>>((_spec, _task, token) =>
      token === 'token-r1'
        ? Promise.resolve(page(['created', 'started']))
        : new Promise((resolve) => {
            releaseSecond = resolve;
          }),
    );
    const view = renderHistory(getHistory);
    const row = await screen.findByText('started');

    // An agent's attempt moves the Task to a new revision: a new history lease, a new read.
    view.rerenderAt('r2');
    await waitFor(() => expect(getHistory).toHaveBeenCalledTimes(2));
    expect(screen.getByText('started')).toBe(row);
    expect(screen.queryByText('Loading history')).toBeNull();

    releaseSecond(page(['created', 'started', 'attempt']));
    await screen.findByText('attempt');
    expect(screen.getByText('started')).toBe(row);
  });

  it('does not show another Task’s history while that Task is read', async () => {
    const getHistory = vi.fn<NonNullable<TaskApi['getHistory']>>((_spec, task) =>
      task === 'task' ? Promise.resolve(page(['created'])) : new Promise(() => undefined),
    );
    const view = renderHistory(getHistory);
    await screen.findByText('created');

    view.rerenderAt('r1', 'other');
    await screen.findByText('Loading history');
    expect(screen.queryByText('created')).toBeNull();
  });
});
