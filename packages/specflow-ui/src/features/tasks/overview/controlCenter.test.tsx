// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type {
  ActiveWork,
  SpecificationWorkspaceResponse,
} from '@nevo/specflow-contracts/specs/workspace';
import { createAuthStore } from '../../../auth/store';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { appI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import { SPEC } from '../execution/projections.stories-support';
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
        retryAttemptCommit: vi.fn(),
        confirmResult: vi.fn(),
        takeOverAgentExecution: vi.fn(),
        history: vi.fn(),
        rejectResult: vi.fn(),
        closePreview: vi.fn(),
        closeOccupancy: vi.fn(),
        close: vi.fn(),
      },
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <RouterProvider router={router} />
      </UiModulesProvider>
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  return { router, start, projection, specificationActions };
}

describe('Specification control center', () => {
  it('explains why it is stuck in Now and opens the blocking Tasks from Review tasks', async () => {
    const { router } = await renderAt(`/specs/${SPEC}`, 'stuck');
    const now = await screen.findByRole('region', { name: 'Now' });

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

  it('refreshes Requires attention and the Tasks summary after a Task command', async () => {
    let started = false;
    const workspace = async () => {
      const response = await controlCenterWorkspace('waiting');
      if (!started || response.sections.tasks.state !== 'available') {
        return response;
      }

      // After the start the Runtime no longer reports T-02's attention item.
      const tasks = response.sections.tasks.data;

      return {
        ...response,
        sections: {
          ...response.sections,
          tasks: {
            state: 'available' as const,
            data: {
              ...tasks,
              attention: tasks.attention.filter((item) => item.targetId !== 'T-02'),
              overview: {
                ...tasks.overview,
                rows: tasks.overview.rows.map((row) =>
                  row.groupId === 'in-progress'
                    ? {
                        ...row,
                        tasks: controlCenterTaskList('waiting')
                          .groups.flatMap((group) => group.tasks)
                          .filter((task) => task.id === 'T-02')
                          .map(({ attention: _started, ...task }) => task),
                      }
                    : row,
                ),
              },
            },
          },
        },
      };
    };

    const start = vi.fn(() => {
      started = true;

      return Promise.resolve({}) as never;
    });
    await renderAt(`/specs/${SPEC}`, 'waiting', workspace, start);
    // The Overview flows mount once the Runtime mode is known (project): Now shows it. A click
    // before that opens the Task instead (the fallback), which is not this test's subject.
    await screen.findByRole('region', { name: 'Now' });

    fireEvent.click(await screen.findByRole('button', { name: 'Start Implementation' }));
    await waitFor(() => expect(start).toHaveBeenCalledWith({ specId: SPEC, taskId: 'T-02' }, {}));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Start Implementation' })).toBeNull(),
    );
    // The Overview's row shows the refreshed preview: no attention overlay any more.
    const row = document.querySelector<HTMLElement>(
      '[data-summary-group="in-progress"] [data-row-task="T-02"]',
    );
    // Under its group's heading the row names neither its state nor its key.
    expect(row?.textContent).toBe('Token exchange endpoint and session cookieBackend');
    expect(row?.dataset.taskAttention).toBeUndefined();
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
          needsOwner: server === 'interrupted',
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
                  ...(server === 'interrupted'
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

      // Requires attention's reason of an interrupted attempt (`attempt-interrupted`).
      const STOPPED = /continue it, take it over or return the step/;
      const { specificationActions } = await renderAt(`/specs/${SPEC}`, 'waiting', workspace);
      await screen.findByRole('region', { name: 'Now' });
      expect(screen.queryByRole('region', { name: 'Active in Tasks' })).toBeNull();
      const reads = specificationActions.mock.calls.length;
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });

      // Run with agent on another device, then the agent stops without a result there.
      server = 'interrupted';
      await tick();
      const active = await screen.findByRole('region', { name: 'Active in Tasks' });
      expect(
        active.querySelector('[data-now-active-work]')?.getAttribute('data-now-active-work'),
      ).toBe('interrupted');
      expect(await screen.findByText(STOPPED)).toBeTruthy();
      // The Specification's own Now is read again too (a step change shows without a reload).
      expect(specificationActions.mock.calls.length).toBeGreaterThan(reads);

      // Continue on another device: nothing here works by itself, and the page still follows it.
      server = 'working';
      await tick();
      await waitFor(() =>
        expect(
          document.querySelector('[data-now-active-work]')?.getAttribute('data-now-active-work'),
        ).toBe('working'),
      );
      expect(screen.queryByText(STOPPED)).toBeNull();

      // Finished there: the list is gone.
      server = 'nothing';
      await tick();
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Active in Tasks' })).toBeNull(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a Task taken over from the agent active, as the owner's work, until it is finished", async () => {
    // #252: after Take over the owner's attempt dropped out of Active in Tasks.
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

      const row = () => document.querySelector<HTMLElement>('[data-now-active-work]');
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });

      await renderAt(`/specs/${SPEC}`, 'waiting', workspace);
      const active = await screen.findByRole('region', { name: 'Active in Tasks' });
      expect(row()?.dataset.nowActiveWork).toBe('working');
      expect(within(active).getByRole('link').getAttribute('href')).toMatch(/^\/sessions\//);

      // Take over: still active, now the owner's own work, which needs no one.
      server = 'owner';
      await tick();
      await waitFor(() => expect(row()?.dataset.nowActiveWork).toBe('owner-working'));
      const owned = within(screen.getByRole('region', { name: 'Active in Tasks' })).getByRole(
        'link',
      );
      expect(owned).toHaveProperty(
        'textContent',
        expect.stringMatching(/Implementation · attempt 2 · You’re working on it · started /),
      );
      expect(owned.getAttribute('href')).not.toMatch(/\/sessions\//);
      expect(owned.getAttribute('aria-label') ?? owned.textContent).not.toMatch(/Claude/);
      expect(row()?.querySelector('[data-now-active-work-state]')?.className).toMatch(
        /text-status-info/,
      );
      expect(screen.queryByText(/need you|needs you/)).toBeNull();

      server = 'person';
      await tick();
      await waitFor(() => expect(row()?.textContent).toMatch(/ann is working on it/));

      // The owner finished the step: nothing is active any more.
      server = 'finished';
      await tick();
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Active in Tasks' })).toBeNull(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-reads quietly in the background and says only a persistent failure', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      let next: 'ok' | 'pending' | 'fail' = 'ok';
      let release: () => void = () => undefined;
      const workspace = () => {
        if (next === 'fail') {
          return Promise.reject(new Error('429'));
        }

        const read = controlCenterWorkspace('waiting');

        return next === 'pending'
          ? new Promise<SpecificationWorkspaceResponse>((resolve) => {
              release = () => resolve(read);
            })
          : read;
      };

      await renderAt(`/specs/${SPEC}`, 'waiting', workspace);
      await screen.findByRole('region', { name: 'Now' });
      const tick = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
        });
      const stale = () => screen.queryByText('Showing previously loaded data');

      // A background re-read in flight is not the owner's Refresh: nothing says "Refreshing".
      next = 'pending';
      await tick();
      expect(screen.queryByText('Refreshing…')).toBeNull();
      await act(async () => {
        release();
        await Promise.resolve();
      });

      // One failed tick (a blip, a 429) shows nothing; a second in a row says the data may be stale.
      next = 'fail';
      await tick();
      expect(stale()).toBeNull();
      await tick();
      expect(await screen.findByText('Showing previously loaded data')).toBeTruthy();

      // The next good read clears it.
      next = 'ok';
      await tick();
      await waitFor(() => expect(stale()).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends one start for repeated clicks on a Requires attention action while it runs', async () => {
    let finish = () => undefined as void;
    const start = vi.fn(
      () =>
        new Promise<never>((resolve) => {
          finish = () => resolve(undefined as never);
        }) as never,
    );
    await renderAt(`/specs/${SPEC}`, 'waiting', undefined, start);
    await screen.findByRole('region', { name: 'Now' });
    const action = await screen.findByRole('button', { name: 'Start Implementation' });

    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    // The clicked button is busy while its command runs.
    await waitFor(() => expect(action.getAttribute('aria-busy')).toBe('true'));
    expect((action as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(start).toHaveBeenCalledTimes(1);
    // Settled and re-read: the action is free again.
    await act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(action.getAttribute('aria-busy')).toBeNull());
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
      expect(await screen.findByText('T-01')).toBeTruthy();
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
