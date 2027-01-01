// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import {
  ACTIVE_WORK_STATES,
  type ActiveWork,
  type SpecificationWorkspaceResponse,
} from '@nevo/specflow-contracts/specs/workspace';
import { createAuthStore } from '../../../auth/store';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { appI18n } from '../../../i18n';
import { createSpecFlowAppServices, type SpecFlowAppServices } from '../../../services';
import { specificationKeys } from '../../specs/read-model/queries';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import type { AutomationApi } from '../execution/automation/api';
import { TASKS_REFRESH_MS } from '../list/TasksScreen';
import {
  automationApiOf,
  type AutomationFixture,
} from '../execution/automation/automation.stories-support';
import { scenarioReads, type Scenario } from '../execution/now/SpecificationNow.stories-support';
import { SPEC } from '../execution/projections.stories-support';
import { specificationActionsKey } from '../read-model';
import { OVERVIEW_REFRESH_MS } from '../execution/specification/useSpecificationOverviewRefresh';
import {
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
  type ControlCenterScenario,
} from './controlCenter.stories-support';

beforeEach(async () => {
  installWorkspaceWidth(1400);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
  await appI18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const OTHER_SESSION = '0193a5f2-6a1b-7c3d-8e4f-000000000999';
const local: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'local', name: 'Local' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

async function renderAt(
  url: string,
  scenario: ControlCenterScenario,
  workspace: () => Promise<SpecificationWorkspaceResponse> = () => controlCenterWorkspace(scenario),
  start = vi.fn(() => Promise.resolve({}) as never),
  more: Partial<SpecFlowAppServices> = {},
) {
  const projection = controlCenterProjection(scenario);
  const specificationActions = vi.fn(() => Promise.resolve(projection));
  const router = createSpecFlowRouter(
    createMemoryHistory({ initialEntries: [url] }),
    createSpecFlowAppServices({
      authStore: createAuthStore(
        {
          getSession: () => Promise.resolve(local),
          loginWithPassword: () => Promise.reject(new Error('unused')),
          startOidc: () => Promise.reject(new Error('unused')),
          logout: () => Promise.resolve(),
        },
        local,
      ),
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      specificationApi: { getSpecificationWorkspace: workspace },
      taskApi: {
        getTask: () => new Promise(() => undefined),
        getTaskList: (_specId, query) => Promise.resolve(controlCenterTaskList(scenario, query)),
      },
      taskAuthoringApi: fakeTaskAuthoringApi({
        specificationActions,
      }),
      workflowExecutionApi: {
        start,
        finish: vi.fn(),
        returnTo: vi.fn(),
        reevaluateWait: vi.fn(),
        abandon: vi.fn(),
        checkAgentExecution: vi.fn(),
        startAgentExecution: vi.fn(),
        stopAgentExecution: vi.fn(),
        taskChange: vi.fn(),
        answerTaskChange: vi.fn(),
        findings: vi.fn(),
        decideFinding: vi.fn(),
        answerFinding: vi.fn(),
        retryAttemptCommit: vi.fn(),
        confirmResult: vi.fn(),
        takeOverAgentExecution: vi.fn(),
        checkAgentInterrupt: vi.fn(),
        interruptAgentExecution: vi.fn(),
        checkHeldSuspensionSecure: vi.fn(),
        listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
        restoreSecuredWork: vi.fn(),
        dropSecuredWork: vi.fn(),
        // An empty history: nothing completed yet (a read must never resolve to nothing).
        history: vi.fn(() =>
          Promise.resolve({ subject: { kind: 'specification' as const, specId: SPEC }, items: [] }),
        ),
        rejectResult: vi.fn(),
        withdrawAnswer: vi.fn(),
        closePreview: vi.fn(),
        closeOccupancy: vi.fn(),
        close: vi.fn(),
        worktreeClosePreview: vi.fn(),
        closeWorktree: vi.fn(),
        pendingClose: vi.fn(),
        closeOperation: vi.fn(),
        resumeClose: vi.fn(),
        cancelClose: vi.fn(),
      },
      ...more,
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <RouterProvider router={router} />
      </UiModulesProvider>
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  return { router, start, projection, specificationActions, queryClient };
}

/** The NOW region: named by the wait step's title over the phase bar, else "Now". */
const NOW_REGION = /^(Now|Waiting for tasks)$/;
/** A Task's open attempt as a NOW row (its `activeWorks` state). */
const activeRow = () =>
  document.querySelector<HTMLElement>(
    ACTIVE_WORK_STATES.map((state) => `[data-now-row="${state}"]`).join(', '),
  );

describe('Specification control center', () => {
  it('explains why it is stuck in Now and opens the blocking Tasks from Review tasks', async () => {
    const { router } = await renderAt(`/specs/${SPEC}`, 'stuck');
    const now = await screen.findByRole('region', { name: NOW_REGION });

    await waitFor(() =>
      expect(now.querySelector('[data-now-stuck]')?.textContent).toBe(
        'It cannot continue now: Return users to where they were is a draft, Audit log of sign-in events is on hold and no other task is open.',
      ),
    );
    // The Tasks by their titles; their keys stay on the Tasks page.
    expect(
      within(now)
        .getByRole('link', { name: 'Return users to where they were' })
        .getAttribute('href'),
    ).toContain(`/specs/${SPEC}/tasks/T-04`);
    // Now explains; it offers no action while the workflow waits by itself.
    expect(now.querySelector('[data-slot="workflow-actions"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Review tasks' }));
    const bar = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-blocking-filter]');
      expect(element).not.toBeNull();

      return element!;
    });
    expect(router.state.location.pathname).toBe(`/specs/${SPEC}/tasks`);
    expect(router.state.location.search).toMatchObject({ blocking: 'specification' });
    await waitFor(() => expect(bar.textContent).toContain('Blocking specification · 2 tasks'));

    fireEvent.click(
      within(bar).getByRole('button', { name: 'Clear filter: blocking specification' }),
    );
    await waitFor(() => expect(document.querySelector('[data-blocking-filter]')).toBeNull());
    expect(router.state.location.search).not.toHaveProperty('blocking');
  });

  it("places each attention item by its kind: an owner's start is its Task's Next row", async () => {
    await renderAt(`/specs/${SPEC}`, 'waiting');
    const now = await screen.findByRole('region', { name: NOW_REGION });
    // The step's purpose belongs to the Workflow panel, never to Now.
    expect(within(now).queryByText(/Wait until every Task is finished/)).toBeNull();

    // `owner-action` (T-02): the Next row offers the start; no second row repeats it.
    const next = await screen.findByRole('group', { name: 'Next' });
    const t02 = await waitFor(() => {
      const row = within(next)
        .getByRole('link', { name: /Token exchange endpoint and session cookie/ })
        .closest('li');
      expect(row).not.toBeNull();

      return row!;
    });
    expect(within(t02).getByRole('button', { name: 'Run with agent…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start Implementation' })).toBeNull();
    // `context-unresolved` (T-07) blocks every way forward: its own Needs you row, its action.
    const needsYou = screen.getByRole('group', { name: 'Needs you' });
    expect(within(needsYou).getByRole('button', { name: 'Edit context' })).toBeTruthy();
    // Requires attention is gone from the Overview.
    expect(document.querySelector('[data-requires-attention]')).toBeNull();
    // The Tasks list marks only the item that needs a person: T-02's start is its Next row.
    await waitFor(() => expect(document.querySelector('[data-row-task="T-02"]')).not.toBeNull());
    expect(
      document.querySelector('[data-row-task="T-02"]')?.hasAttribute('data-task-attention'),
    ).toBe(false);
  });

  it('shows no Task progress in Now when every Task was cancelled', async () => {
    await renderAt(`/specs/${SPEC}`, 'waiting', async () => {
      const response = await controlCenterWorkspace('waiting');
      const tasks = response.sections.tasks;
      if (tasks.state !== 'available') {
        throw new Error('The scenario has Tasks.');
      }

      return {
        ...response,
        sections: {
          ...response.sections,
          tasks: {
            ...tasks,
            data: { ...tasks.data, completed: 0, total: 0, cancelled: 2, ended: 0, onHold: 0 },
          },
        },
      };
    });
    const now = await screen.findByRole('region', { name: NOW_REGION });

    expect(now.querySelector('[data-now-tasks-progress]')).toBeNull();
    expect(now.textContent).not.toContain('0 of 0');
  });

  it('follows an attempt changed on another device while the Overview stays open', async () => {
    // Dogfood round 5 D2: the Overview re-read only while an attempt worked, so a start, a
    // Continue or a finish made elsewhere never reached an open page. Only the interval is faked.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let server: 'nothing' | ActiveWork['state'] = 'nothing';
      const workspace = async () => {
        const response = await controlCenterWorkspace('waiting');
        const tasks = response.sections.tasks;
        if (server === 'nothing' || tasks.state !== 'available') {
          return response;
        }

        const work: ActiveWork = {
          taskId: 'T-02',
          taskTitle: 'Token exchange endpoint and session cookie',
          step: { id: 'implementation', title: 'Implementation' },
          attempt: 1,
          state: server,
          needsOwner: server === 'stopped',
          actor: { provider: 'claude', providerTitle: 'Claude Code' },
          activityAt: new Date().toISOString(),
        };

        return {
          ...response,
          sections: {
            ...response.sections,
            tasks: {
              state: 'available' as const,
              data: {
                ...tasks.data,
                activeWorks: [work],
                attention: [
                  ...(server === 'stopped'
                    ? [
                        {
                          id: 'task-attention.T-02',
                          kind: 'task' as const,
                          title: work.taskTitle,
                          targetId: 'T-02',
                          stepTitle: 'Implementation',
                          priority: 'normal' as const,
                          actor: 'owner' as const,
                          code: 'attempt-interrupted',
                          reason: 'The agent stopped without a result.',
                        },
                      ]
                    : []),
                  ...tasks.data.attention.filter((item) => item.targetId !== 'T-02'),
                ],
              },
            },
          },
        };
      };

      // An interrupted attempt's row offers its decisions (one row: no second attention row).
      const resume = () => screen.queryByRole('button', { name: 'Resume agent' });
      const { specificationActions } = await renderAt(`/specs/${SPEC}`, 'waiting', workspace);
      await screen.findByRole('region', { name: NOW_REGION });
      expect(activeRow()).toBeNull();
      const reads = specificationActions.mock.calls.length;
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });

      // Run with agent on another device, then the agent stops without a result there.
      server = 'stopped';
      await tick();
      await waitFor(() => expect(activeRow()?.dataset.nowRow).toBe('stopped'));
      expect(resume()).toBeTruthy();
      expect(screen.queryByText(/continue it, take it over or return the step/)).toBeNull();
      // The Specification's own Now is read again too (a step change shows without a reload).
      expect(specificationActions.mock.calls.length).toBeGreaterThan(reads);

      // Continue on another device: nothing here works by itself, and the page still follows it.
      server = 'working';
      await tick();
      await waitFor(() => expect(activeRow()?.dataset.nowRow).toBe('working'));
      expect(resume()).toBeNull();

      // Finished there: the list is gone.
      server = 'nothing';
      await tick();
      await waitFor(() => expect(activeRow()).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a Task taken over from the agent active, as the owner's work, until it is finished", async () => {
    // #252: after Take over the owner's attempt dropped out of the Tasks' open attempts.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      type Server = 'agent' | 'owner' | 'person' | 'finished';
      let server: Server = 'agent';
      const base = {
        taskId: 'T-02',
        taskTitle: 'Token exchange endpoint and session cookie',
        step: { id: 'implementation', title: 'Implementation' },
        needsOwner: false,
        activityAt: new Date().toISOString(),
      };
      const works: Record<Server, ActiveWork[]> = {
        agent: [
          {
            ...base,
            attempt: 1,
            state: 'working',
            actor: { provider: 'claude', providerTitle: 'Claude Code' },
            sessionId: '0193a5f2-6a1b-7c3d-8e4f-000000000001',
          },
        ],
        // The local user ("you") took it over: attempt 2 is theirs, with no Session.
        owner: [{ ...base, attempt: 2, state: 'owner-working', actor: { actorId: 'user:local' } }],
        // Someone else works on it: named, as the Task's Now names them.
        person: [{ ...base, attempt: 2, state: 'owner-working', actor: { actorId: 'user:ann' } }],
        finished: [],
      };
      const workspace = async () => {
        const response = await controlCenterWorkspace('waiting');
        const tasks = response.sections.tasks;
        if (tasks.state !== 'available') {
          return response;
        }

        return {
          ...response,
          sections: {
            ...response.sections,
            tasks: {
              state: 'available' as const,
              data: {
                ...tasks.data,
                activeWorks: works[server],
                attention: tasks.data.attention.filter((item) => item.targetId !== 'T-02'),
              },
            },
          },
        };
      };

      const row = activeRow;
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });

      await renderAt(`/specs/${SPEC}`, 'waiting', workspace);
      await waitFor(() => expect(row()?.dataset.nowRow).toBe('working'));
      // The row opens its Task; the agent's attempt can be stopped from its ⋯ operations.
      expect(within(row()!).getByRole('link').getAttribute('href')).toContain('/tasks/T-02');
      expect(within(row()!).getByRole('button', { name: /^More for / })).toBeTruthy();

      // Take over: still active, now the owner's own work, which needs no one.
      server = 'owner';
      await tick();
      await waitFor(() => expect(row()?.dataset.nowRow).toBe('owner-working'));
      const owned = within(row()!).getByRole('link');
      expect(owned).toHaveProperty(
        'textContent',
        expect.stringMatching(/Implementation · You’re working on it · /),
      );
      expect(owned.getAttribute('href')).not.toMatch(/\/sessions\//);
      expect(owned.getAttribute('aria-label') ?? owned.textContent).not.toMatch(/Claude/);
      expect(row()?.querySelector('[data-now-row-state]')?.className).toMatch(/text-status-info/);
      expect(screen.queryByText(/need you|needs you/)).toBeNull();

      server = 'person';
      await tick();
      await waitFor(() => expect(row()?.textContent).toMatch(/ann is working on it/));

      // The owner finished the step: nothing is active any more.
      server = 'finished';
      await tick();
      await waitFor(() => expect(row()).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-reads quietly in the background and says only a persistent failure', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      let next: 'ok' | 'pending' | 'fail' | 'gone' | 'step-fails' = 'ok';
      let release: () => void = () => undefined;
      const gone = new HttpClientError('503', {
        kind: 'http',
        status: 503,
        data: { code: 'SPEC_WORKSPACE_UNAVAILABLE' },
      });
      const workspace = () => {
        if (next === 'fail') {
          return Promise.reject(new Error('429'));
        }

        if (next === 'gone') {
          return Promise.reject(gone);
        }

        const read = controlCenterWorkspace('waiting');

        return next === 'pending'
          ? new Promise<SpecificationWorkspaceResponse>((resolve) => {
              release = () => resolve(read);
            })
          : read;
      };

      const specificationActions = () =>
        next === 'gone' || next === 'step-fails'
          ? Promise.reject(gone)
          : Promise.resolve(controlCenterProjection('waiting'));
      const { queryClient } = await renderAt(`/specs/${SPEC}`, 'waiting', workspace, undefined, {
        taskAuthoringApi: fakeTaskAuthoringApi({ specificationActions }),
      });
      await screen.findByRole('region', { name: NOW_REGION });
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });
      const stale = () => screen.queryByText(/^Shown as read /);
      const stepStale = () => screen.queryByText(/could not refresh this step/);

      // A background re-read in flight is not the owner's Refresh: nothing says "Refreshing".
      next = 'pending';
      await tick();
      expect(screen.queryByText('Refreshing…')).toBeNull();
      // The released read lands before the next tick starts.
      await act(async () => {
        release();
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(queryClient.getQueryState(specificationKeys.detail(SPEC))?.fetchStatus).toBe('idle'),
      );

      // One failed tick (a blip, a 429) shows nothing; a second in a row says the data may be stale.
      next = 'fail';
      // NOW's state-changing commands follow it: live after one failure, disabled once stale.
      const run = () =>
        within(screen.getByRole('group', { name: 'Next' })).getByRole<HTMLButtonElement>('button', {
          name: 'Run with agent…',
        });
      await tick();
      expect(stale()).toBeNull();
      expect(run().disabled).toBe(false);
      await tick();
      expect(await screen.findByText(/^Shown as read /)).toBeTruthy();
      // The notice says why the commands are off, and each disabled one points at it.
      expect(screen.getByText(/Commands are off until the page is read again/)).toBeTruthy();
      await waitFor(() => expect(run().disabled).toBe(true));
      expect(
        document.getElementById(run().getAttribute('aria-describedby') ?? '')?.textContent,
      ).toMatch(/Commands are off/);
      // Navigation stays live.
      expect(
        screen.getAllByRole('link', { name: /Token exchange endpoint/ }).length,
      ).toBeGreaterThan(0);

      // A cause that no later read removes is named, once for the page and its step.
      next = 'gone';
      await tick();
      expect(await screen.findByText('The worktree folder is missing')).toBeTruthy();
      expect(
        document.getElementById(run().getAttribute('aria-describedby') ?? '')?.textContent,
      ).toMatch(/^It was deleted.* Older data is shown, and commands are off\.$/);
      expect(stale()).toBeNull();
      await tick();
      await waitFor(() =>
        expect(queryClient.getQueryState(specificationActionsKey(SPEC))?.errorUpdateCount).toBe(2),
      );
      expect(stepStale()).toBeNull();
      // Its Retry reads the step again too.
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() =>
        expect(queryClient.getQueryState(specificationActionsKey(SPEC))?.errorUpdateCount).toBe(3),
      );

      // Only the step still fails: its own notice says it.
      next = 'step-fails';
      await tick();
      expect(await screen.findByText(/could not refresh this step/)).toBeTruthy();
      expect(screen.queryByText('The worktree folder is missing')).toBeNull();
      expect(run().disabled).toBe(true);

      // The next good read clears it.
      next = 'ok';
      await tick();
      await waitFor(() => expect(stepStale()).toBeNull());
      await waitFor(() => expect(run().disabled).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it('honours the group filter in the URL and clears it', async () => {
    const { router } = await renderAt(`/specs/${SPEC}/tasks?group=cancelled`, 'waiting');
    const chip = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-group-filter="cancelled"]');
      expect(element?.textContent).toBe('Cancelled');

      return element!;
    });

    expect(document.querySelectorAll('[data-row-task]')).toHaveLength(1);
    fireEvent.click(within(chip).getByRole('button', { name: 'Clear filter: Cancelled' }));
    await waitFor(() => expect(document.querySelector('[data-group-filter]')).toBeNull());
    expect(router.state.location.search).not.toHaveProperty('group');
    await waitFor(() =>
      expect(document.querySelectorAll('[data-row-task]').length).toBeGreaterThan(1),
    );
  });

  describe('with automation', () => {
    type Automation = Awaited<ReturnType<AutomationApi['state']>>;
    const on: Automation = {
      specId: SPEC,
      revision: 1,
      state: 'on',
      tasks: controlCenterTaskList('waiting').groups.flatMap(({ tasks }) =>
        tasks.map(({ id }) => id),
      ),
      needsYou: [],
      missing: [],
      queued: [],
      starts: 0,
      progress: { completed: 0, total: 1 },
      capabilities: { manage: true },
    };

    it('reads the Tasks page again while it is on, also when its state stays the same', async () => {
      const getTaskList = vi.fn(() => Promise.resolve(controlCenterTaskList('waiting')));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await renderAt(`/specs/${SPEC}/tasks`, 'waiting', undefined, undefined, {
          taskApi: { getTask: () => new Promise(() => undefined), getTaskList },
          automationApi: { state: () => Promise.resolve(on), options: vi.fn(), set: vi.fn() },
        });
        await screen.findByRole('button', { name: 'Automation is on…' });
        const before = getTaskList.mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(TASKS_REFRESH_MS));

        expect(getTaskList.mock.calls.length).toBe(before + 1);
      } finally {
        vi.useRealTimers();
      }
    });

    describe('follows each start and end of a step within one read of its state', () => {
      const tasks = ['T-03', 'T-05'];
      const [first, second] = [
        'Sign-in button and provider redirect',
        'Audit log of sign-in events',
      ];
      const running = { kind: 'running' } as const;
      /** What the Runtime answers one after another; `starts` alone tells two steps apart. */
      const ANSWERS: readonly {
        readonly scenario: Scenario;
        readonly automation: AutomationFixture & Partial<Pick<Automation, 'queued' | 'starts'>>;
        readonly next: readonly string[];
        readonly working?: readonly [title: string, step: string];
      }[] = [
        {
          scenario: 'automationIdle',
          automation: { tasks, standing: running, queued: tasks, starts: 0 },
          next: [first, second],
        },
        {
          scenario: 'automationOn',
          automation: { tasks, standing: running, queued: ['T-05'], starts: 1 },
          next: [second],
          working: [first, 'Implementation'],
        },
        {
          scenario: 'automationReview',
          automation: { tasks, standing: running, queued: ['T-05'], starts: 2 },
          next: [second],
          working: [first, 'Review'],
        },
        {
          scenario: 'automationBetween',
          automation: { tasks, standing: running, queued: tasks, starts: 2 },
          next: [first, second],
        },
        {
          scenario: 'automationSecond',
          automation: { tasks, standing: running, queued: [], starts: 3 },
          next: [],
          working: [second, 'Implementation'],
        },
      ];

      /** A Runtime that goes through the answers, and the page read 100 ms at a time. */
      async function open(page: string) {
        let at = 0;
        const now = () => ANSWERS[at]!;
        // The reads end one after the other, so the page shows some of them older than the others.
        const later = async <T,>(ms: number, answer: () => T | Promise<T>) => {
          const value = await answer();
          await new Promise((resolve) => setTimeout(resolve, ms));

          return value;
        };

        await renderAt(
          `/specs/${SPEC}${page}`,
          'waiting',
          () => later(400, () => scenarioReads.workspace(now().scenario)),
          undefined,
          {
            taskApi: {
              getTask: () => new Promise(() => undefined),
              getTaskList: (_specId, query) =>
                later(200, () => scenarioReads.taskList(now().scenario, query)),
            },
            automationApi: {
              state: () => automationApiOf(now().scenario, now().automation).state(SPEC),
              options: () => automationApiOf(now().scenario, now().automation).options(SPEC),
              set: vi.fn(),
            },
          },
        );

        return {
          goTo: (index: number) => {
            at = index;
          },
          pass: async (ms: number, each: () => void = () => undefined) => {
            for (let left = ms; left > 0; left -= 100) {
              await act(() => vi.advanceTimersByTimeAsync(100));
              each();
            }
          },
        };
      }

      const rowsOf = (group: string) => [
        ...document.querySelectorAll<HTMLElement>(`[data-now-group="${group}"] li`),
      ];
      const naming = (rows: readonly HTMLElement[], title: string) =>
        rows.filter((row) => row.textContent.includes(title));

      it('on the Overview, and never offers a start of a chosen Task', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          const page = await open('');
          await page.pass(700);
          const never = () => {
            for (const title of [first, second]) {
              const next = naming(rowsOf('next'), title);
              expect(next.flatMap((row) => within(row).queryAllByRole('button'))).toEqual([]);
              expect(next.length + naming(rowsOf('in-progress'), title).length).toBeLessThan(2);
            }
          };

          for (const [index, { next, working }] of ANSWERS.entries()) {
            page.goTo(index);
            await page.pass(index === 0 ? 100 : 4600, never);
            for (const title of [first, second]) {
              expect(
                naming(rowsOf('next'), title).map((row) =>
                  row.textContent.includes('Queued for automation'),
                ),
              ).toEqual(next.includes(title) ? [true] : []);
            }

            expect(rowsOf('in-progress')).toHaveLength(working ? 1 : 0);
            for (const part of working ?? []) {
              expect(rowsOf('in-progress')[0]!.textContent).toContain(part);
            }
          }
        } finally {
          vi.useRealTimers();
        }
      });

      it('on the Tasks page, where only what can start is queued', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          const page = await open('/tasks');
          await page.pass(700);
          for (const [index, { next }] of ANSWERS.entries()) {
            page.goTo(index);
            await page.pass(index === 0 ? 100 : 4600);
            const queued = [...document.querySelectorAll<HTMLElement>('[data-row-task]')].filter(
              (row) => row.textContent.includes('Queued for automation'),
            );
            expect(queued.map((row) => row.dataset.rowTask).sort()).toEqual(
              next.map((title) => (title === first ? 'T-03' : 'T-05')),
            );
          }
        } finally {
          vi.useRealTimers();
        }
      });

      it.each([
        ['this Task, which has its row', {}, {}, false],
        ['another attempt of the Task', { sessionId: OTHER_SESSION }, {}, true],
        ['another Specification', { specId: 'spec-9' }, {}, true],
        ['a Task without a record here', {}, { unrecorded: true }, true],
      ] as const)(
        'notes an unknown hold only when no row shows it: %s',
        async (_, hold, work, noted) => {
          const read = await scenarioReads.workspace('automationAgentUnknown');
          const tasksOf = read.sections.tasks;
          if (tasksOf.state !== 'available') {
            throw new Error('the scenario has its Tasks');
          }

          const [unknown] = tasksOf.data.activeWorks;
          const { specId = SPEC, sessionId = unknown!.sessionId! } = hold as Record<string, string>;
          const projection = {
            ...controlCenterProjection('waiting'),
            checkoutHold: {
              kind: 'agent-outcome-unknown' as const,
              subject: { specId, taskId: 'T-03', title: first },
              sessionId,
            },
          };
          await renderAt(
            `/specs/${SPEC}`,
            'waiting',
            () =>
              Promise.resolve({
                ...read,
                sections: {
                  ...read.sections,
                  tasks: {
                    ...tasksOf,
                    data: { ...tasksOf.data, activeWorks: [{ ...unknown!, ...work }] },
                  },
                },
              }),
            undefined,
            {
              taskAuthoringApi: fakeTaskAuthoringApi({
                specificationActions: () => Promise.resolve(projection),
              }),
            },
          );

          await waitFor(() => expect(naming(rowsOf('needs-you'), first)).toHaveLength(1));
          expect(document.querySelector('[data-checkout-hold]') !== null).toBe(noted);
          expect(document.querySelector('[data-now-next-held]')?.textContent ?? '').not.toContain(
            'execution finishes',
          );
          if (!noted) {
            // What the note linked to is in the row.
            const row = within(rowsOf('needs-you')[0]!);
            expect(row.getByText('Check whether the agent has finished.')).toBeTruthy();
            expect(row.getByRole('button', { name: /Check outcome/ })).toBeTruthy();
            const menu = row.getByRole('button', { name: /more|actions/i });
            fireEvent.keyDown(menu, { key: 'Enter' });
            fireEvent.click(menu);
            expect(await screen.findByRole('menuitem', { name: /Open session/ })).toBeTruthy();
          }
        },
      );

      it('shows a Task left to the owner under Needs you, with its start', async () => {
        await renderAt(
          `/specs/${SPEC}`,
          'waiting',
          () => scenarioReads.workspace('automationBetween'),
          undefined,
          {
            taskApi: {
              getTask: () => new Promise(() => undefined),
              getTaskList: (_specId, query) =>
                Promise.resolve(scenarioReads.taskList('automationBetween', query)),
            },
            automationApi: automationApiOf('automationBetween', {
              tasks,
              standing: { kind: 'waiting', cause: 'tasks-need-you' },
              needsYou: [{ taskId: 'T-03', cause: 'owner-action' }],
            }),
          },
        );

        await waitFor(() => expect(naming(rowsOf('needs-you'), first)).toHaveLength(1));
        expect(within(rowsOf('needs-you')[0]!).getAllByRole('button')).not.toEqual([]);
        expect(naming(rowsOf('next'), first)).toEqual([]);
        expect(rowsOf('needs-you')[0]!.textContent).toContain(
          'Automation leaves this start to you',
        );
        expect(screen.getByText('waits for you to do one step')).toBeTruthy();
      });
    });

    it('holds the starts in Next while a paused automation still ends its start', async () => {
      const pausing: Automation = { ...on, state: 'paused', pausedBy: 'owner', starting: true };
      await renderAt(`/specs/${SPEC}`, 'waiting', undefined, undefined, {
        automationApi: {
          state: () => Promise.resolve(pausing),
          options: () => new Promise(() => undefined),
          set: () => new Promise(() => undefined),
        },
      });
      await screen.findByText('Pausing automation');

      expect(
        await screen.findByText('Start available after the current execution finishes.'),
      ).toBeTruthy();
    });

    it('offers no start in Next between Continue and the first look', async () => {
      const stopped: Automation = {
        ...on,
        standing: {
          kind: 'stopped',
          cause: 'agent-unavailable',
          number: 3,
          since: '2026-12-15T12:00:00Z',
        },
      };
      let current = stopped;
      await renderAt(`/specs/${SPEC}`, 'waiting', undefined, undefined, {
        automationApi: {
          state: () => Promise.resolve(current),
          options: () => new Promise(() => undefined),
          set: () => {
            const { standing: _, ...unlooked } = on;
            current = { ...unlooked, revision: 2 };

            return Promise.resolve(current);
          },
        },
      });
      const starts = () =>
        within(screen.getByRole('group', { name: 'Next' })).queryAllByRole('button', {
          name: 'Run with agent…',
        });
      const resume = await screen.findByRole('button', { name: 'Check now' });
      await waitFor(() => expect(starts()).not.toHaveLength(0));
      fireEvent.click(resume);

      await waitFor(() => expect(starts()).toHaveLength(0));
      expect(screen.getByText('Automation is on')).toBeTruthy();
    });
  });

  it('starts the Tasks page of another Specification without an open New task', async () => {
    const { router } = await renderAt(`/specs/other/tasks`, 'waiting');
    await screen.findByRole('button', { name: 'New task' });
    const go = (specId: string) =>
      act(() =>
        router.navigate({
          to: '/specs/$specId/tasks',
          params: { specId },
          search: { collection: 'current' },
        }),
      );
    // Both are read by now, so no loading state comes between them.
    await go(SPEC);
    fireEvent.click(await screen.findByRole('button', { name: 'New task' }));
    await screen.findByRole('dialog');
    await go('other');

    await waitFor(() => expect(router.state.location.pathname).toBe('/specs/other/tasks'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers New task on the Tasks page while the Specification runs', async () => {
    await renderAt(`/specs/${SPEC}/tasks`, 'waiting');

    expect(await screen.findByRole('button', { name: 'New task' })).toBeTruthy();
  });

  it.each([
    ['completed', { kind: 'terminal', outcome: 'completed' }],
    ['abandoned', { kind: 'terminal', outcome: 'abandoned' }],
  ] as const)(
    'offers no New task once the Specification is %s (specification-ended)',
    async (scenario, position) => {
      const { projection, specificationActions } = await renderAt(`/specs/${SPEC}/tasks`, scenario);
      // The fixture is what the Engine projects for an ended Specification.
      expect(projection.position).toMatchObject(position);
      expect(projection.specification?.createTask).toEqual({
        kind: 'unavailable',
        reason: 'specification-ended',
      });

      // The page has its Tasks and has read the projection before New task is judged absent.
      expect(await screen.findByRole('button', { name: 'Expand Done section' })).toBeTruthy();
      await waitFor(() =>
        expect(specificationActions).toHaveBeenCalledWith(SPEC, expect.anything()),
      );
      await act(async () => {
        await specificationActions.mock.results[0]?.value;
      });

      expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
    },
  );
});
