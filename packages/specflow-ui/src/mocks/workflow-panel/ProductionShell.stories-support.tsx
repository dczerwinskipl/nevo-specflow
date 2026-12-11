import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type {
  ActiveWork,
  SpecificationWorkspaceResponse,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
import type { SessionListPage } from '@nevo/specflow-contracts/sessions';
import { createFixtureSpecsOverviewApi } from '../../../test-support/specs/overview/api';
import { createAuthStore } from '../../auth/store';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import { createSpecFlowRouter } from '../../app/router';
import { builtInUiModuleRegistry } from '../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../app/ui-modules/UiModulesProvider';
import type { AppLocale } from '../../i18n';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../services';
import { createFixtureAgentNotesApi } from '../../features/notes/page/noteEntries.stories-support';
import {
  authoringApi,
  taskDocumentApi,
  taskProjection,
  taskResponse,
} from '../../features/tasks/pages/ProjectTaskAuthoring.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../features/tasks/overview/controlCenter.stories-support';
import {
  FOCUS,
  allSessions,
  dayTasks,
  seconds,
  type Day,
  type DaySession,
} from './dayData.stories-support';

/*
 * PRESENTATION MOCK ONLY: the production application (shell, navigation, breadcrumbs, header
 * actions, the Overview's real Secondary sections) with only the parts the mock proposes swapped
 * in. The routed app runs over faked Runtime ports fed from the mock's one day; the mock's
 * content is portalled over the production content it replaces (which stays mounted, hidden), so
 * before and after differ only where a change is proposed.
 */

export type ShellPage = 'overview' | 'task' | 'sessions' | 'tasks';

const SPEC_ID = 'sso';
const never = () => new Promise<never>(() => undefined);
const NOW = Date.parse('2026-12-11T10:00:00Z');
const at = (ago: readonly [number, Intl.RelativeTimeFormatUnit]) =>
  new Date(NOW - seconds(ago) * 1000).toISOString();

function workspaceSessions(list: readonly DaySession[]): WorkspaceSession[] {
  return list.map((session) => ({
    id: session.id,
    title: session.title,
    taskIds: session.taskKey ? [session.taskKey] : [],
    status: session.attention ? 'attention' : session.active ? 'active' : 'quiet',
    providerId: session.provider,
    providerTitle: session.provider === 'claude' ? 'Claude Code' : 'Codex',
    updatedAt: at(session.ago),
    lastActivityAt: at(session.ago),
  }));
}

function activeWorks(day: Day, list: readonly DaySession[]): ActiveWork[] {
  const sessionOf = (key: string) =>
    list.find((session) => session.taskKey === key && session.active)?.id;

  return dayTasks(day).flatMap((task): ActiveWork[] => {
    const state =
      task.state === 'agent-working'
        ? 'working'
        : task.state === 'waiting-answer'
          ? 'waiting-for-owner'
          : task.state === 'awaiting-confirmation'
            ? 'awaiting-confirmation'
            : undefined;
    // Running work only where its Session runs (the nav and the screen tell one story).
    if (!state || (state === 'working' && !sessionOf(task.key))) {
      return [];
    }

    return [
      {
        taskId: task.key,
        taskTitle: task.title,
        step: { id: task.step.toLowerCase(), title: task.step },
        attempt: task.attempt ?? 1,
        state,
        needsOwner: state !== 'working',
        actor: {
          provider: task.provider ?? 'claude',
          providerTitle: task.provider === 'codex' ? 'Codex' : 'Claude Code',
        },
        activityAt: at(task.ago ?? [1, 'minute']),
        ...(sessionOf(task.key) ? { sessionId: sessionOf(task.key)! } : {}),
      },
    ];
  });
}

async function workspace(
  day: Day,
  list: readonly DaySession[],
  works: boolean,
): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace('waiting');
  const sessions = workspaceSessions(list);

  return {
    ...base,
    recommendedSessionId: sessions[0]?.id,
    sections: {
      ...base.sections,
      documents: {
        state: 'available',
        data: {
          overviewDocumentId: 'specification',
          items: [
            {
              id: 'specification',
              title: 'Specification',
              filename: 'specification.md',
              kind: 'overview',
            },
            {
              id: 'requirements',
              title: 'Requirements',
              filename: 'requirements.md',
              kind: 'requirements',
            },
            { id: 'solution', title: 'Solution', filename: 'solution.md', kind: 'solution' },
          ],
        },
      },
      sessions: {
        state: 'available',
        data: {
          items: sessions,
          attention: sessions
            .filter((session) => session.status === 'attention')
            .map((session) => ({
              id: `session-attention.${session.id}`,
              kind: 'session' as const,
              title: session.title ?? session.id,
              reason: 'Asks: which providers does the button list?',
              targetId: session.id,
              priority: 'high' as const,
              code: 'session-input',
              actor: 'owner' as const,
              action: 'answer-session' as const,
            })),
        },
      },
      tasks:
        base.sections.tasks.state === 'available'
          ? {
              ...base.sections.tasks,
              data: {
                ...base.sections.tasks.data,
                activeWorks: works ? activeWorks(day, list) : [],
              },
            }
          : base.sections.tasks,
    },
  };
}

function sessionList(): SessionListPage {
  return {
    items: allSessions().map((session) => ({
      sessionId: session.id,
      title: session.title,
      providerId: session.provider,
      providerTitle: session.provider === 'claude' ? 'Claude Code' : 'Codex',
      readiness: 'ready',
      createdAt: at(session.ago),
      updatedAt: at(session.ago),
      lastActivityAt: at(session.ago),
      association: {
        kind: 'specification',
        specId: SPEC_ID,
        taskIds: session.taskKey ? [session.taskKey] : [],
      },
    })),
  };
}

function services(day: Day, list: readonly DaySession[], works: boolean) {
  const defaults = createSpecFlowAppServices();

  return createSpecFlowAppServices({
    authStore: createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Demo' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    }),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: createFixtureSpecsOverviewApi(),
    specificationApi: { getSpecificationWorkspace: () => workspace(day, list, works) },
    taskApi: {
      getTask: () => {
        const response = taskResponse('started', taskProjection('started'));

        return Promise.resolve({
          ...response,
          task: { ...response.task, id: FOCUS.key, title: FOCUS.title },
        });
      },
      getTaskList: (_specId, query) => Promise.resolve(controlCenterTaskList('waiting', query)),
    },
    taskAuthoringApi: {
      ...authoringApi('started'),
      specificationActions: () => Promise.resolve(controlCenterProjection('waiting')),
    },
    workflowExecutionApi: {
      start: never,
      finish: never,
      returnTo: never,
      reevaluateWait: never,
      abandon: never,
      checkAgentExecution: never,
      startAgentExecution: never,
      closePreview: never,
      stopAgentExecution: never,
      retryAttemptCommit: never,
      confirmResult: never,
      takeOverAgentExecution: never,
      history: () => Promise.resolve(controlCenterHistory('waiting')),
      rejectResult: never,
      closeOccupancy: never,
      close: never,
    },
    documentApi: taskDocumentApi,
    agentNotesApi: createFixtureAgentNotesApi([]),
    sessionAssociationsApi: {
      ...defaults.sessionAssociationsApi,
      list: () => Promise.resolve(sessionList()),
    },
  });
}

const paths: Record<ShellPage, string> = {
  overview: `/specs/${SPEC_ID}`,
  task: `/specs/${SPEC_ID}/tasks/${FOCUS.key}`,
  sessions: `/specs/${SPEC_ID}/sessions?taskId=${FOCUS.key}`,
  tasks: `/specs/${SPEC_ID}/tasks`,
};

/* ---------------------------------------------------------------------------------------------- */
/* Swapping the proposed parts in                                                                  */

const HIDDEN = 'data-mock-hidden';

function hide(element: Element | null | undefined) {
  if (element instanceof HTMLElement && !element.hasAttribute(HIDDEN)) {
    element.setAttribute(HIDDEN, '');
    element.style.display = 'none';
  }
}

/** A host element kept inside `parent` (re-attached when production re-renders it away). */
function useHost(find: () => HTMLElement | null, prepare?: (parent: HTMLElement) => void) {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.setAttribute('data-mock-host', '');
    element.className = 'min-w-0';

    return element;
  });
  const [attached, setAttached] = useState(false);
  useEffect(() => {
    const tick = () => {
      const parent = find();
      if (!parent) {
        return;
      }

      prepare?.(parent);
      if (host.parentElement !== parent) {
        parent.appendChild(host);
      }

      setAttached(true);
    };

    tick();
    const timer = window.setInterval(tick, 250);

    return () => window.clearInterval(timer);
  }, [find, prepare, host]);

  return attached ? host : null;
}

const primary = () => document.querySelector('[data-workspace-surface="primary"]');

/** The Overview: identity and the real Secondary stay; NOW, Sessions and Tasks are the mock's. */
const overviewMain = () => document.querySelector<HTMLElement>('[data-overview-main]');
function prepareOverview(oneColumn: boolean) {
  return (main: HTMLElement) => {
    const grid = main.parentElement!;
    for (const child of Array.from(grid.children)) {
      const keep =
        child === grid.firstElementChild ||
        child === main ||
        child.hasAttribute('data-overview-column');
      if (!keep) {
        hide(child);
      }
    }

    for (const child of Array.from(main.children)) {
      if (!child.hasAttribute('data-mock-host')) {
        hide(child);
      }
    }

    if (oneColumn) {
      grid.style.display = 'flex';
      grid.style.flexDirection = 'column';
      const secondary = grid.querySelector<HTMLElement>('[data-overview-column="secondary"]');
      if (secondary) {
        secondary.style.marginTop = '1rem';
        secondary.style.borderTop = '1px solid var(--color-divider-section, rgba(0,0,0,.12))';
      }
    }
  };
}

/** The Task screen: everything under the header is the mock's. */
const taskParent = () =>
  primary()?.querySelector<HTMLElement>('[data-task-columns]')?.parentElement ?? null;
function prepareTask(parent: HTMLElement) {
  hide(parent.querySelector(':scope > [data-task-columns]'));
}

/** A page under its header (Sessions, Tasks): the mock replaces the page body. */
const pageParent = () =>
  primary()?.querySelector<HTMLElement>('h1[data-page-title]')?.parentElement ?? null;
function preparePage(parent: HTMLElement) {
  for (const child of Array.from(parent.children)) {
    if (!child.hasAttribute('data-mock-host')) {
      hide(child);
    }
  }
}

/** The Secondary pane's body (the Workflow panel): the stepper replaces the inspector. */
const paneParent = () => {
  const pane = document.querySelector('[data-workspace-surface="secondary"]');
  const inspector = pane?.querySelector('[data-workflow-inspector]');

  return (inspector?.parentElement as HTMLElement | null) ?? null;
};

function preparePane(parent: HTMLElement) {
  for (const child of Array.from(parent.children)) {
    if (!child.hasAttribute('data-mock-host')) {
      hide(child);
    }
  }
}

/** Opens the production Workflow pane (its own entry, hidden under the mock). */
export function openProductionWorkflow() {
  const details = document.querySelector<HTMLElement>('[data-overview-details] button');
  if (details) {
    details.click();

    return;
  }

  const buttons = Array.from(
    document.querySelectorAll<HTMLElement>('[data-task-now] button, [data-workflow-now] button'),
  );
  buttons.find((button) => /workflow|proces/i.test(button.textContent ?? ''))?.click();
}

function Swap({
  page,
  oneColumn,
  content,
  panel,
  openPanel,
}: {
  readonly page: ShellPage;
  readonly oneColumn: boolean;
  readonly content: ReactNode;
  readonly panel?: ReactNode;
  readonly openPanel: boolean;
}) {
  const [find, prepare] = useMemo(
    () =>
      page === 'overview'
        ? ([overviewMain, prepareOverview(oneColumn)] as const)
        : page === 'task'
          ? ([taskParent, prepareTask] as const)
          : ([pageParent, preparePage] as const),
    [page, oneColumn],
  );
  const host = useHost(find, prepare);
  const paneHost = useHost(paneParent, preparePane);
  useEffect(() => {
    if (!openPanel || !host) {
      return;
    }

    const timer = window.setTimeout(openProductionWorkflow, 600);

    return () => window.clearTimeout(timer);
  }, [openPanel, host]);

  return (
    <>
      {host ? createPortal(content, host) : null}
      {paneHost && panel ? createPortal(panel, paneHost) : null}
    </>
  );
}

/** The production app on one page, with the mock's content swapped in. */
export function InProductionShell({
  page,
  day = 'ordinary',
  sessions,
  works = true,
  locale = 'en',
  oneColumn = false,
  openPanel = false,
  content,
  panel,
}: {
  readonly page: ShellPage;
  readonly day?: Day;
  /** The Sessions the workspace read lists (the navigation's active ones among them). */
  readonly sessions: readonly DaySession[];
  /** Tasks run (the Specification waits for its Tasks); false before them. */
  readonly works?: boolean;
  readonly locale?: AppLocale;
  /** Variant B: the Overview in one column (Secondary's sections after Main's). */
  readonly oneColumn?: boolean;
  readonly openPanel?: boolean;
  readonly content: ReactNode;
  readonly panel?: ReactNode;
}) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const router = createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [paths[page]] }),
      services(day, sessions, works),
    );

    return { query, router };
  }, [page, day, sessions, works]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={setup.router} />
          <Swap
            page={page}
            oneColumn={oneColumn}
            content={content}
            panel={panel}
            openPanel={openPanel}
          />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
