import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type { SessionListItem, SessionListPage } from '@nevo/specflow-contracts/sessions';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { createAuthStore } from '../../../auth/store';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import {
  createFixtureAgentNotesApi,
  openEntryOf,
  openNote,
  taskCreatedNote,
} from '../../notes/page/noteEntries.stories-support';
import {
  SPEC,
  TASK,
  authoringApi,
  taskAgentSessions,
  taskHistory,
  taskDocumentApi,
  taskResponse,
  taskScopeApis,
  workspaceResponse,
  TASK_SCOPE_FIXTURES,
  type AuthoringScenario,
  type TaskScopeFixture,
} from './ProjectTaskAuthoring.stories-support';

/** The Task's Sessions the list read answers (`GET /api/sessions?taskId=`). */
type TaskSessions = 'some' | 'more' | 'none' | 'unreadable';

interface FixtureProps {
  readonly screen: 'task' | 'overview';
  readonly scenario: AuthoringScenario;
  readonly locale?: 'en' | 'pl';
  readonly sessions?: TaskSessions;
  /** Agent notes about the Task (the Task screen's Notes); none hides the section. */
  readonly notes?: boolean;
  /** How `task.md` stands: written, or its initial content only and the Use as scope states. */
  readonly scope?: TaskScopeFixture;
  /** A long title, summary and Session titles. */
  readonly longNames?: boolean;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/*
 * The person works on Implementation themselves (the fixture's open attempt), so the Task's Sessions
 * are the owner's own conversations about it, not agent attempts, and none of them is busy: no agent
 * works on the Task. On the ordinary day the agent's Session of the step leads, then one of them.
 */
const SESSION_TITLES = [
  'Restore the scroll position after the callback',
  'Where to keep the return route',
  'Check the redirect against the provider docs',
  'Keep the open document tab',
  'Handle a document deleted while signing in',
] as const;

function session(index: number, longNames: boolean): SessionListItem {
  const title = SESSION_TITLES[(index - 1) % SESSION_TITLES.length]!;

  return {
    sessionId: `task-session-${index}`,
    title: longNames
      ? `${title}, the open document tab and any unsaved draft notice when the identity provider sends the user back (${index})`
      : index > SESSION_TITLES.length
        ? `${title} (${index})`
        : title,
    providerId: 'claude',
    providerTitle: 'Claude',
    modelId: 'claude-opus-5-5',
    modelTitle: 'Opus 5.5',
    readiness: 'ready',
    createdAt: minutesAgo(90 * index),
    updatedAt: minutesAgo(12 * index),
    lastActivityAt: minutesAgo(12 * index),
    association: { kind: 'specification', specId: SPEC, taskIds: [TASK] },
  };
}

function sessionPage(
  scenario: AuthoringScenario,
  sessions: TaskSessions,
  longNames: boolean,
): Promise<SessionListPage> {
  if (sessions === 'unreadable') {
    return Promise.reject(new Error('The Runtime did not answer'));
  }

  const agentSessions = taskAgentSessions(scenario);
  if (agentSessions.length > 0 && sessions === 'some') {
    // The agent's Session of its step, then the owner's question about the return route.
    const question = session(2, false);
    const at = new Date(Date.now() - 3 * 60 * 60_000).toISOString();

    return Promise.resolve({
      items: [...agentSessions, { ...question, updatedAt: at, lastActivityAt: at }],
    });
  }

  const count = sessions === 'none' ? 0 : sessions === 'more' ? 10 : 3;

  return Promise.resolve({
    items: Array.from({ length: count }, (_, index) => session(index + 1, longNames)),
    ...(sessions === 'more' ? { nextCursor: 'c1' } : {}),
  });
}

/** A note about this Task, as the notes read answers it. */
const aboutTask = (entry: typeof openNote) => ({
  ...entry,
  note: { ...entry.note, target: { ...entry.note.target, taskId: TASK } },
  state: { ...entry.state, target: { ...entry.state.target, taskId: TASK } },
});

/**
 * Task authoring of a project Runtime in the routed application (shell, navigation, Specification
 * Overview and Full Task routes); only the Runtime ports are fakes.
 */
export function TaskAuthoringFixture({
  screen,
  scenario,
  locale = 'en',
  sessions = 'some',
  notes = false,
  scope = 'prepared',
  longNames = false,
}: FixtureProps) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const defaults = createSpecFlowAppServices();
    const scoped = taskScopeApis(authoringApi(scenario), taskDocumentApi, scope);
    const authoring = scoped.authoring;
    const task = taskResponse(scenario);
    const services = createSpecFlowAppServices({
      authStore: createAuthStore(defaults.authApi, {
        authenticationRequired: false,
        authenticated: false,
        user: { id: 'story', name: 'Demo' },
        loginMethods: { password: { enabled: false }, oidc: [] },
      }),
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      specsOverviewApi: createFixtureSpecsOverviewApi(),
      specificationApi: { getSpecificationWorkspace: () => workspaceResponse(scenario) },
      taskApi: {
        getTaskList: () => new Promise(() => undefined),
        getTask: () =>
          Promise.resolve(
            longNames
              ? {
                  ...task,
                  task: {
                    ...task.task,
                    title:
                      'Return users to the project, document and scroll position they had open before signing in',
                  },
                  ...(task.snapshot
                    ? {
                        snapshot: {
                          ...task.snapshot,
                          summary: `${task.snapshot.summary} Keep the open document tab, the scroll position and any unsaved draft notice, and say plainly when the previous place no longer exists.`,
                        },
                      }
                    : {}),
                }
              : task,
          ),
        // A Task that has not started has an empty history (no attempts yet).
        getHistory: (_spec, _task, token) =>
          Promise.resolve({ token, items: [], nextCursor: null, coverage: 'complete' }),
      },
      taskAuthoringApi: authoring,
      documentApi: scoped.documents,
      // The Workflow inspector's path so far: the started Task's Design, then its Implementation.
      workflowExecutionApi: {
        ...defaults.workflowExecutionApi,
        history: () => Promise.resolve(taskHistory(scenario)),
      },
      sessionAssociationsApi: {
        ...defaults.sessionAssociationsApi,
        list: () => sessionPage(scenario, sessions, longNames),
      },
      agentNotesApi: createFixtureAgentNotesApi(
        notes ? [aboutTask(openNote), aboutTask(openEntryOf(taskCreatedNote.note))] : [],
      ),
    });
    const path = screen === 'task' ? `/specs/${SPEC}/tasks/${TASK}` : `/specs/${SPEC}`;
    const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: [path] }), services);

    return { query, router };
  }, [screen, scenario, sessions, notes, scope, longNames]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={setup.router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Task authoring',
  component: TaskAuthoringFixture,
  excludeStories: ['TaskAuthoringFixture'],
  parameters: { layout: 'fullscreen' },
  args: { screen: 'task', scenario: 'draft-problems' },
  argTypes: {
    screen: { control: 'inline-radio', options: ['task', 'overview'] },
    scenario: {
      control: 'select',
      options: [
        'draft-problems',
        'started',
        'not-started',
        'agent-working',
        'continuation',
        'empty-specification',
      ],
    },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    sessions: { control: 'inline-radio', options: ['some', 'more', 'none', 'unreadable'] },
    scope: { control: 'select', options: TASK_SCOPE_FIXTURES },
  },
} satisfies Meta<typeof TaskAuthoringFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** Started: Depends on has no standing "fixed" line; its unavailable `+` says why when pressed. */
export const StartedTask: Story = {
  tags: ['capture'],
  args: { scenario: 'started' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const add = await canvas.findByRole('button', { name: 'Add dependency' }, { timeout: 5000 });
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await expect(add).toHaveAccessibleDescription(
      'Dependencies are fixed once the task has started.',
    );
    const shown = () =>
      within(canvasElement.ownerDocument.body)
        .queryAllByText('Dependencies are fixed once the task has started.')
        .filter((element) => element.checkVisibility());
    await expect(shown()).toHaveLength(0);
    add.click();
    await waitFor(() => expect(shown()).toHaveLength(1));
  },
};
export const OverviewTasks: Story = { tags: ['capture'], args: { screen: 'overview' } };
export const OverviewEmpty: Story = {
  tags: ['capture'],
  args: { screen: 'overview', scenario: 'empty-specification' },
};

/**
 * `element` once the document it belongs to has appeared: the first read of a document the
 * disclosure opens fades it in from opacity 0 (`initial-content-appearance`, after the loading
 * placeholder), so its text is in the DOM before it can be seen.
 */
async function afterAppearance(element: HTMLElement): Promise<HTMLElement> {
  const appearing = element.closest<HTMLElement>('.initial-content-appearance');
  await Promise.all((appearing?.getAnimations() ?? []).map((animation) => animation.finished));

  return element;
}

/**
 * The Task screen (spec §5.2): the scope row expands `task.md` in place, NOW then the Task's
 * Sessions in Main, Notes in Secondary; All sessions only when the read has more.
 */
export const TaskScreen: Story = {
  tags: ['capture'],
  args: { scenario: 'started', notes: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const show = await canvas.findByRole('button', { name: 'Show task scope' }, { timeout: 10000 });
    await expect(show).toHaveAttribute('aria-expanded', 'false');
    show.click();
    await expect(
      await afterAppearance(await canvas.findByText(/restore the project, document and scroll/)),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Hide task scope' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const sessions = await canvas.findByRole('region', { name: /^Sessions/ });
    await waitFor(() => expect(sessions.querySelectorAll('[data-session-row]')).toHaveLength(3));
    // Three Sessions and no more: no "All sessions".
    await expect(within(sessions).queryByRole('button', { name: 'All sessions' })).toBeNull();
    await expect(await canvas.findByRole('heading', { name: 'Notes' })).toBeVisible();
    await expect(canvas.getByText('Context paths of this task, in order')).toBeInTheDocument();
  },
};
/** More Sessions than the section shows: All sessions opens the filtered Sessions page. */
export const TaskScreenManySessions: Story = {
  args: { scenario: 'started', sessions: 'more' },
  play: async ({ canvasElement }) => {
    const sessions = await within(canvasElement).findByRole(
      'region',
      { name: /^Sessions/ },
      { timeout: 10000 },
    );
    await waitFor(() => expect(sessions.querySelectorAll('[data-session-row]')).toHaveLength(10));
    await expect(within(sessions).getByRole('button', { name: 'All sessions' })).toBeVisible();
  },
};
/**
 * A Task not started yet (approved, its dependencies done, Design ready to start): no Session and no
 * note, the inline empty state; Notes hidden.
 */
export const TaskScreenEmpty: Story = {
  tags: ['capture'],
  args: { scenario: 'not-started', sessions: 'none' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('No sessions for this task yet', {}, { timeout: 10000 }),
    ).toBeVisible();
    await expect(canvas.queryByRole('heading', { name: 'Notes' })).toBeNull();
  },
};
/**
 * An ordinary day (owner visual review, 2026-12-11): an agent implements the Task after the owner's
 * Design; its Session is the busy one in Sessions.
 */
export const OrdinaryDay: Story = { tags: ['capture'], args: { scenario: 'agent-working' } };
/** A continuation: the agent's Implementation went to review, Review is ready to start. */
export const OrdinaryDayContinuation: Story = {
  tags: ['capture'],
  args: { scenario: 'continuation' },
};
/** The Sessions read failed: said in place, with Retry; the rest of the screen stays. */
export const TaskScreenSessionsUnreadable: Story = {
  args: { scenario: 'started', sessions: 'unreadable' },
};
/**
 * `task.md` still holds only its initial content and no gate needs it (a quick manual Task): "Initial
 * content only", neutral; Use as scope is offered all the same, and the disclosure shows the text it
 * would accept (#361).
 */
export const TaskScreenBaselineScope: Story = {
  tags: ['contract'],
  args: { scenario: 'started', scope: 'initial' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit task scope' }, { timeout: 10000 });
    const scope = within(canvasElement.querySelector<HTMLElement>('[data-task-scope]')!);
    await expect(await scope.findByText('Initial content only')).toBeVisible();
    await expect(scope.getByRole('button', { name: 'Use as scope' })).toBeVisible();
    scope.getByRole('button', { name: 'Show task scope' }).click();
    await expect(
      await afterAppearance(await scope.findByText(/identity provider redirected them away/)),
    ).toBeVisible();
  },
};
/**
 * The breakdown's drafts gate needs this draft's `task.md`: the state names that step in the
 * attention tone. Use as scope accepts the initial content as it is; the row then reads like any
 * prepared scope, with no trace (#361).
 */
export const TaskScreenScopeNeeded: Story = {
  tags: ['contract'],
  args: { scenario: 'draft-problems', scope: 'needed' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit task scope' }, { timeout: 10000 });
    const scope = within(canvasElement.querySelector<HTMLElement>('[data-task-scope]')!);
    await expect(
      await scope.findByText('Initial content only · needed for Break the solution down'),
    ).toBeVisible();
    scope.getByRole('button', { name: 'Use as scope' }).click();
    await expect(await scope.findByText('task.md', {}, { timeout: 10000 })).toBeVisible();
    await expect(scope.queryByRole('button', { name: 'Use as scope' })).toBeNull();
  },
};
/** Presses Use as scope on the Task scope row (fixture setup, no assertion). */
async function pressUseAsScope({ canvasElement }: { readonly canvasElement: HTMLElement }) {
  const button = await within(canvasElement).findByRole(
    'button',
    { name: 'Use as scope' },
    { timeout: 10000 },
  );
  button.click();
}

/** Use as scope pressed: "Saving…", disabled, until the answer (it never comes here). */
export const TaskScreenScopeAccepting: Story = {
  tags: ['capture'],
  args: { scenario: 'draft-problems', scope: 'accept-pending' },
  play: pressUseAsScope,
};
/** Refused after the press (another change won): said in place; Use as scope stays for a retry. */
export const TaskScreenScopeRefused: Story = {
  tags: ['capture'],
  args: { scenario: 'draft-problems', scope: 'accept-refused' },
  play: pressUseAsScope,
};
/** An agent's uncommitted work holds `task.md`: why Use as scope is not available, before any press. */
export const TaskScreenScopeAgentHeld: Story = {
  tags: ['capture'],
  args: { scenario: 'draft-problems', scope: 'agent-held' },
};
/** An archived Specification: the existing read-only note, no pencil, no Use as scope. */
export const TaskScreenScopeArchived: Story = {
  tags: ['capture'],
  args: { scenario: 'draft-problems', scope: 'archived' },
};
export const TaskScreenLongNames: Story = {
  args: { scenario: 'started', notes: true, sessions: 'more', longNames: true },
};
export const TaskScreenPolish: Story = {
  args: { scenario: 'started', notes: true, locale: 'pl' },
};
/**
 * NOW's "Workflow" entry on the Task screen opens the Task's Workflow inspector (spec §5.7): the
 * stepper titled "Build and review", Design done, Implementation the step it is at with its goal
 * and Return, Review to come; Execution history on demand.
 */
export const TaskScreenWorkflow: Story = {
  tags: ['capture'],
  args: { scenario: 'started' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const entry = await waitFor(
      () => {
        const button = canvasElement.querySelector<HTMLElement>('[data-now-workflow-entry]');
        if (!button) {
          throw new Error('NOW has no Workflow entry yet');
        }

        return button;
      },
      { timeout: 10000 },
    );
    entry.click();
    const steps = await canvas.findByRole('list', { name: 'Steps' }, { timeout: 5000 });
    await expect(canvas.getByRole('heading', { name: 'Build and review' })).toBeVisible();
    const current = steps.querySelector<HTMLElement>('[aria-current="step"]')!;
    await expect(within(current).getByText('Implementation')).toBeVisible();
    await expect(within(current).getByRole('button', { name: 'Return to Design…' })).toBeVisible();
    await waitFor(() =>
      expect(steps.querySelector('[data-step-state="done"]')).toHaveTextContent('Design'),
    );
    await expect(canvas.getByRole('button', { name: 'Execution history' })).toBeVisible();
  },
};
