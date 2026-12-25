// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveWork, TaskListResponse } from '@nevo/specflow-contracts/specs/workspace';
import type { TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { QueryClientProvider } from '@tanstack/react-query';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../../services';
import { SpecificationWorkGroups } from '../execution/now/SpecificationWorkGroups';
import { NowStaleProvider } from '../execution/now/nowStale';
import { nextWorkOf } from '../execution/now/nowModel';
import { TaskNow } from '../execution/TaskNow';
import { TaskRow } from '../list/TaskRow';
import { taskListViewOf } from '../list/taskListModel';
import { activeWorkStateOf } from '../list/activeWorkState';
import { TasksPage } from '../list/TasksPage';
import { controlCenterTaskList, controlCenterWorkspace } from './controlCenter.stories-support';

vi.mock('../execution/now/useTaskRowCommands', () => ({
  RowMovedOn: class RowMovedOn extends Error {},
  SessionMissing: class SessionMissing extends Error {},
  useTaskRowCommands: () => ({
    stop: { mutate: vi.fn(), isPending: false },
    checkOutcome: { mutate: vi.fn(), isPending: false },
    checkingOutcome: () => false,
    resume: { mutate: vi.fn(), isPending: false },
    openAgent: { mutate: vi.fn(), isPending: false },
    openSwitch: { mutate: vi.fn(), isPending: false },
    resumeBlockedOf: () => undefined,
    starting: () => false,
    failureOf: () => undefined,
    dialogs: null,
  }),
}));
vi.mock('../execution/agent/useOpenSession', () => ({ useOpenSession: () => vi.fn() }));
vi.mock('../../git/read-model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../git/read-model')>();

  return {
    ...actual,
    useCheckoutGitState: () => ({ state: undefined }),
  };
});
vi.mock('../../git', () => ({ CommitPanel: () => null }));

describe('Cross-view Task state presentation consistency', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('presents identical activeWork states, changesRequested, and hold reasons across NOW, TaskRow, TasksPage, and TaskNow', async () => {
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
        {
          id: 'on-hold',
          name: 'On hold',
          summary: 'row',
          collapsed: false,
          tasks: [
            {
              id: 'T-09',
              title: 'Audit webhook retry',
              type: { id: 'implement', title: 'Implement' },
              dependsOn: [],
              status: { id: 'on-hold', label: 'On hold', lifecycle: 'blocked' },
              holdReason: 'Waiting on API contract',
              facts: {
                preparation: 'ready',
                escalated: false,
                position: { state: 'not-started' },
                startable: false,
                startBlockers: [{ kind: 'status', status: 'on-hold' }],
                definitionChanged: false,
              },
            },
          ],
        },
      ],
    };
    const workspace = await controlCenterWorkspace('waiting');
    const stoppedWork: ActiveWork = {
      taskId: 'T-08',
      taskTitle: 'Session refresh worker',
      step: { id: 'implement', title: 'Implement' },
      attempt: 1,
      state: 'stopped',
      needsOwner: true,
      actor: { provider: 'claude', providerTitle: 'Claude' },
      activityAt: new Date().toISOString(),
      sessionId: 'session-T-08',
      stop: { cause: 'runtime-interrupted' },
    };
    const activeWorks: ActiveWork[] = [
      ...(workspace.sections.tasks.state === 'available'
        ? workspace.sections.tasks.data.activeWorks
        : []),
      stoppedWork,
    ];
    const workStateOf = activeWorkStateOf(activeWorks);
    const view = taskListViewOf(response);
    const nextWork = nextWorkOf(response, []);
    const queryClient = createSpecFlowQueryClient();

    const stoppedResource = {
      id: 'T-08',
      specId: 'sso',
      title: 'Session refresh worker',
      type: 'implement',
      status: 'ready',
      dependsOn: [],
      documents: [],
      facts: {
        preparation: 'ready',
        escalated: false,
        position: { state: 'active', step: 'implement', attempt: 1 },
        startable: false,
        startBlockers: [],
        definitionChanged: false,
      },
      readiness: { kind: 'ready' },
    } as unknown as TaskResourceFacts;
    const stoppedProjection = {
      subject: { kind: 'task', specId: 'sso', taskId: 'T-08' },
      workflowId: 'implement-flow',
      revision: 'r1',
      position: {
        kind: 'active',
        step: { id: 'implement', title: 'Implement', kind: 'work', purpose: 'Implement' },
        attempt: {
          number: 1,
          startedAt: '2026-12-01T10:00:00.000Z',
          actor: { class: 'agent', details: { provider: 'claude', providerTitle: 'Claude' } },
        },
        exits: [],
        waitingFor: [],
      },
      transitions: [],
      gates: [],
      actions: {},
      activeWork: stoppedWork,
      agentAttempt: {
        attemptId: 'attempt-1',
        sessionId: 'session-T-08',
        continue: { kind: 'available' },
        takeOver: { kind: 'available' },
        interrupt: { kind: 'available' },
        work: { documents: [], mixed: [], declared: [] },
        turn: {
          state: 'ended',
          boundAt: '2026-12-01T10:00:00.000Z',
          endedAt: '2026-12-01T10:05:00.000Z',
          endCause: 'runtime-interrupted',
        },
      },
    } as unknown as WorkflowActionProjection;
    const heldResource = {
      ...stoppedResource,
      id: 'T-09',
      title: 'Audit webhook retry',
      status: 'on-hold',
      statusChange: {
        reason: 'Waiting on API contract',
        at: '2026-12-01T10:00:00.000Z',
        source: 'decision',
      },
    } as unknown as TaskResourceFacts;
    const heldProjection = {
      subject: { kind: 'task', specId: 'sso', taskId: 'T-09' },
      workflowId: 'implement-flow',
      revision: 'r1',
      position: { kind: 'blocked', blockers: [{ kind: 'status', status: 'on-hold' }] },
      transitions: [],
      gates: [],
      actions: {},
    } as unknown as WorkflowActionProjection;

    render(
      <QueryClientProvider client={queryClient}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <NowStaleProvider value={false}>
              <div data-testid="now-view">
                <SpecificationWorkGroups
                  specId="sso"
                  activeWorks={[stoppedWork]}
                  attention={[]}
                  next={nextWork}
                  readAt={Date.now()}
                  fullTaskHref={(id) => `/specs/sso/tasks/${id}`}
                  onOpenTask={vi.fn()}
                />
              </div>
            </NowStaleProvider>
            <div data-testid="task-detail-now">
              <TaskNow
                specId="sso"
                taskId="T-08"
                typeTitle="Implement"
                resource={stoppedResource}
                projection={stoppedProjection}
                onOpenDocument={vi.fn()}
              />
              <TaskNow
                specId="sso"
                taskId="T-09"
                typeTitle="Implement"
                resource={heldResource}
                projection={heldProjection}
                onOpenDocument={vi.fn()}
              />
            </div>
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

    const nowView = screen.getByTestId('now-view');
    const taskDetailNow = screen.getByTestId('task-detail-now');
    const singleRow = screen.getByTestId('single-row');
    const tasksPage = screen.getByTestId('tasks-page');

    // Changes requested from Runtime TaskListRow renders identically across NOW, TaskRow, and TasksPage without recentResults.
    expect(nowView.textContent).toContain('Changes requested');
    expect(singleRow.textContent).toContain('Changes requested');
    expect(tasksPage.textContent).toContain('Changes requested');
    expect(singleRow.querySelector('[data-task-work-state]')?.className).toContain(
      'text-status-attention',
    );

    // ActiveWork state ('Agent stopped') renders consistently across NOW, TasksPage, and Task Detail (TaskNow).
    expect(nowView.textContent).toContain('Agent stopped');
    expect(tasksPage.textContent).toContain('Agent stopped');
    expect(taskDetailNow.textContent).toContain('Agent stopped');

    // Hold reason renders consistently across TasksPage and Task Detail (TaskNow).
    expect(tasksPage.textContent).toContain('Waiting on API contract');
    expect(taskDetailNow.textContent).toContain('Waiting on API contract');
  });
});
