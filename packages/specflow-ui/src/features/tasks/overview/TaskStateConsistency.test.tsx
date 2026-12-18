// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskListResponse } from '@nevo/specflow-contracts/specs/workspace';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { QueryClientProvider } from '@tanstack/react-query';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../../services';
import { TaskRow } from '../list/TaskRow';
import { taskListViewOf } from '../list/taskListModel';
import { activeWorkStateOf } from '../list/activeWorkState';
import { TasksPage } from '../list/TasksPage';
import { controlCenterTaskList, controlCenterWorkspace } from './controlCenter.stories-support';

describe('Cross-view Task state presentation consistency', () => {
  afterEach(cleanup);

  it('presents identical activeWork states and changesRequested across TaskRow and TasksPage', async () => {
    const response: TaskListResponse = {
      ...controlCenterTaskList('waiting'),
      groups: [
        {
          id: 'in-progress',
          name: 'In progress',
          summary: 'row',
          collapsed: false,
          tasks: [
            {
              id: 'T-02',
              title: 'Token exchange endpoint',
              type: { id: 'implement', title: 'Implement' },
              dependsOn: [],
              status: { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' },
              facts: {
                preparation: 'ready',
                escalated: false,
                position: { state: 'ready', step: 'review' },
                startable: true,
                startBlockers: [],
                definitionChanged: false,
              },
              changesRequested: true,
            },
            {
              id: 'T-08',
              title: 'Session refresh worker',
              type: { id: 'implement', title: 'Implement' },
              dependsOn: [],
              status: { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' },
              facts: {
                preparation: 'ready',
                escalated: false,
                position: { state: 'active', step: 'implement', attempt: 1 },
                startable: false,
                startBlockers: [],
                definitionChanged: false,
              },
            },
          ],
        },
      ],
    };
    const workspace = await controlCenterWorkspace('waiting');
    const activeWorks = [
      ...(workspace.sections.tasks.state === 'available'
        ? workspace.sections.tasks.data.activeWorks
        : []),
      {
        taskId: 'T-08',
        taskTitle: 'Session refresh worker',
        stepId: 'implement',
        stepTitle: 'Implement',
        attempt: 1,
        state: 'stopped' as const,
        needsOwner: true,
        actor: { provider: 'claude', providerTitle: 'Claude' },
        startedAt: new Date().toISOString(),
        stop: { kind: 'interrupted' as const },
      },
    ];
    const workStateOf = activeWorkStateOf(activeWorks);
    const view = taskListViewOf(response);
    const queryClient = createSpecFlowQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <div data-testid="single-row">
              <ul>
                <TaskRow
                  row={view.groups[0]!.rows[0]!}
                  fullTaskHref="/specs/sso/tasks/T-02"
                  onOpen={vi.fn()}
                  workStateOf={workStateOf}
                />
              </ul>
            </div>
            <div data-testid="tasks-page">
              <TasksPage
                state={{ status: 'ready', view }}
                blocking={false}
                fullTaskHref={(id) => `/specs/sso/tasks/${id}`}
                onOpenTask={vi.fn()}
                onClearFilter={vi.fn()}
                workStateOf={workStateOf}
              />
            </div>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    const singleRow = screen.getByTestId('single-row');
    const tasksPage = screen.getByTestId('tasks-page');

    // Changes requested from Runtime TaskListRow renders identically without recentResults.
    expect(singleRow.textContent).toContain('Changes requested');
    expect(tasksPage.textContent).toContain('Changes requested');
    expect(singleRow.querySelector('[data-task-work-state]')?.className).toContain(
      'text-status-attention',
    );

    // ActiveWork state from activeWorkStateOf renders identically.
    expect(tasksPage.textContent).toContain('Agent stopped');
  });
});
