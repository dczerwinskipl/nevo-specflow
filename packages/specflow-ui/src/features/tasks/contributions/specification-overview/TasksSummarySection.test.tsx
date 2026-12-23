// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskListResponse } from '@nevo/specflow-contracts/tasks';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { mapWorkspaceResponse } from '../../../specs/read-model/mapWorkspaceResponse';
import { createFakeWorkspaceRuntime } from '../../../specs/workspace/WorkspaceContext';
import {
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../overview/controlCenter.stories-support';
import { specificationWorkflowProjection } from '../../execution/projections.stories-support';
import { SupportSectionStateProvider } from '../../authoring/supportSectionState';
import { emptyTasksLine, TasksSummarySection } from './TasksSummarySection';

// The Overview's Tasks read the Tasks page's list (`GET /api/specs/:specId/tasks`).
const getTaskList = vi.hoisted(() =>
  vi.fn<() => Promise<TaskListResponse>>(() => new Promise(() => undefined)),
);
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ taskApi: { getTaskList } }),
}));

afterEach(() => {
  cleanup();
  getTaskList.mockReset();
});

async function renderSummary(list: () => Promise<TaskListResponse>) {
  getTaskList.mockImplementation(list);
  const data = mapWorkspaceResponse(await controlCenterWorkspace('waiting'));
  const actions = createFakeWorkspaceRuntime({ openTasks: vi.fn(), openTask: vi.fn() });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const summary = <TasksSummarySection specId="sso" data={data} actions={actions} />;
  const view = render(
    <QueryClientProvider client={client}>
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        {/* One visit: a remount keeps the user's group toggles. */}
        <SupportSectionStateProvider>{summary}</SupportSectionStateProvider>
      </LocalizationProvider>
    </QueryClientProvider>,
  );

  return { ...view, actions, client };
}

/** The scenario's list as the default grouping configures it: Done and Cancelled start collapsed. */
const taskList = (): TaskListResponse => {
  const list = controlCenterTaskList('waiting');

  return {
    ...list,
    groups: list.groups.map((group) => ({
      ...group,
      collapsed: group.id === 'done' || group.id === 'cancelled',
    })),
  };
};

const rows = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('[data-row-task]')].map((row) => row.dataset.rowTask);

describe('Overview Tasks', () => {
  it('lists every Task under its group header, Done and Cancelled collapsed, with the total count', async () => {
    const list = taskList();
    const { container } = await renderSummary(() => Promise.resolve(list));

    await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
    const done = list.groups.find((group) => group.id === 'done')!;
    const expected = list.groups
      .filter((group) => !group.collapsed)
      .flatMap((group) => group.tasks.map((task) => task.id));
    expect(rows(container)).toEqual(expected);
    // No preview limit and no "Show more" link: the full list.
    expect(container.querySelector('[data-summary-more]')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Expand Done section' }).getAttribute('aria-expanded'),
    ).toBe('false');
    const total = list.groups.reduce((count, group) => count + group.tasks.length, 0);
    expect(container.querySelector('#tasks-summary-heading')?.nextElementSibling?.textContent).toBe(
      String(total),
    );

    // The toggle is remembered for the visit.
    fireEvent.click(screen.getByRole('button', { name: 'Expand Done section' }));
    expect(rows(container)).toEqual(expect.arrayContaining(done.tasks.map((task) => task.id)));
    expect(
      screen.getByRole('button', { name: 'Collapse Done section' }).getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('opens the Full Task from a row and the Tasks page from All tasks', async () => {
    const list = taskList();
    const first = list.groups.find((group) => !group.collapsed && group.tasks.length > 0)!
      .tasks[0]!;
    const { actions } = await renderSummary(() => Promise.resolve(list));

    fireEvent.click(await screen.findByRole('link', { name: first.title }));
    fireEvent.click(screen.getByRole('button', { name: 'All tasks' }));

    expect(actions.openTask).toHaveBeenCalledWith(first.id);
    expect(actions.openTasks).toHaveBeenCalledWith();
  });

  it('keeps only its header before the first answer, and says an unreadable list with Retry', async () => {
    const pending = await renderSummary(() => new Promise(() => undefined));
    expect(screen.getByRole('heading', { name: 'Tasks' })).not.toBeNull();
    expect(screen.queryByText('No tasks yet')).toBeNull();
    pending.unmount();

    await renderSummary(() => Promise.reject(new Error('offline')));
    expect(await screen.findByRole('button', { name: 'Retry' })).not.toBeNull();
  });

  it('says it has no Tasks in place', async () => {
    await renderSummary(() => Promise.resolve({ ...taskList(), groups: [] }));

    expect(await screen.findByText('No tasks yet')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'All tasks' })).not.toBeNull();
  });
});

describe('the line of a Tasks section without Tasks', () => {
  it('never says "yet" once the workflow ended', () => {
    const { t } = createSpecFlowI18n('en');

    expect(emptyTasksLine(t, specificationWorkflowProjection('completed'))).toBe(
      'No tasks were created',
    );
    expect(emptyTasksLine(t, undefined)).toBe('No tasks yet');
  });
});
