import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import type { TaskListResponse } from '@nevo/specflow-contracts/tasks';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { ActivityEvent, SpecificationWorkspaceData } from '../read-model/model';
import { SpecificationWorkspace } from './SpecificationWorkspace';

/** The Tasks list of a Specification without Tasks. */
const emptyTaskList = (specId: string) =>
  ({
    specId,
    groups: [],
    progress: { completed: 0, total: 0, cancelled: 0, ended: 0 },
    attention: [],
  }) as unknown as TaskListResponse;

type ProjectState = 'no-session' | 'with-session' | 'sessions-disabled' | 'tasks-unreadable';

const created: ActivityEvent = {
  id: 'specification-created',
  event: 'specification_created',
  kind: 'info',
  time: '2026-11-08',
  title: 'Specification created',
  description: '',
};

/**
 * A freshly created Specification as a project-mode Runtime reads it: the overview's description,
 * the registered documents, Tasks available and empty, partial activity, no Repository/Changes.
 */
function projectMode(state: ProjectState): SpecificationWorkspaceData {
  const base = createSpecificationWorkspaceFixture('empty', 'created-spec');
  const working = createSpecificationWorkspaceFixture('working', 'created-spec');
  const session = working.resumeSession!;
  const disabled = state === 'sessions-disabled';
  // The Runtime could not read the Tasks now (busy or recovering from a stop, dogfood 4).
  const tasksUnreadable = state === 'tasks-unreadable';

  return {
    ...base,
    documents: working.documents.slice(0, 2),
    // The fixture's overview document is `spec`; the expand target follows the overview id, never position.
    overviewDocumentId: 'spec',
    sectionAvailability: {
      tasks: tasksUnreadable ? 'unavailable' : 'available',
      documents: 'available',
      sessions: disabled ? 'unavailable' : 'available',
      activity: 'available',
      repository: 'unavailable',
      changes: 'unavailable',
    },
    sectionUnavailableReason: {
      ...(disabled ? { sessions: 'source_unavailable' as const } : {}),
      ...(tasksUnreadable ? { tasks: 'source_unavailable' as const } : {}),
      repository: 'not_implemented',
      changes: 'not_implemented',
    },
    startSession: disabled
      ? { available: false, reason: 'sessions_disabled' }
      : { available: true },
    ...(tasksUnreadable
      ? {
          featureAttention: {
            tasks: { state: 'unavailable' as const, reason: 'source_unavailable' as const },
            sessions: { state: 'available' as const, items: [] },
            git: { state: 'unavailable' as const, reason: 'not_implemented' as const },
          },
        }
      : {}),
    ...(state === 'with-session' || tasksUnreadable
      ? {
          resumeSession: session,
          sessions: [session],
          activityEvents: [
            {
              id: 'session-started.' + session.id,
              event: 'session_started',
              kind: 'session',
              targetId: session.id,
              time: new Date(Date.now() - 2 * 3_600_000).toISOString(),
              title: session.title,
              description: 'Session started',
            },
            created,
          ],
        }
      : { activityEvents: [created] }),
  };
}

function Workspace({
  state,
  specificationKey,
  onNewSession,
  locale = 'en',
}: {
  readonly state: ProjectState;
  readonly locale?: 'en' | 'pl';
  /** The Specification's key; without one the line under the title names only the type. */
  readonly specificationKey?: string;
  readonly onNewSession?: () => void;
}) {
  const setup = useMemo(
    () => ({
      query: createSpecFlowQueryClient(),
      services: createSpecFlowAppServices({
        // The Overview's Tasks read the Tasks page's list (T5): an empty Specification's here.
        taskApi: {
          getTaskList: (specId) => Promise.resolve(emptyTaskList(specId)),
          getTask: () => new Promise(() => undefined),
          getHistory: () => new Promise(() => undefined),
        },
      }),
    }),
    [],
  );
  const data = useMemo(
    () => ({ ...projectMode(state), ...(specificationKey ? { key: specificationKey } : {}) }),
    [state, specificationKey],
  );

  return (
    <QueryClientProvider client={setup.query}>
      <TestServicesRouterContext services={setup.services}>
        <StoryLocalization locale={locale}>
          <AppWorkspaceProvider>
            <UiModulesProvider modules={builtInUiModuleRegistry}>
              <div className="h-dvh">
                <AppShell navigation={<div>Specification navigation</div>}>
                  <SpecificationWorkspace
                    specId="created-spec"
                    data={data}
                    onNewSession={onNewSession}
                  />
                </AppShell>
              </div>
            </UiModulesProvider>
          </AppWorkspaceProvider>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

const viewports = {
  w1440: { name: '1440', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
  w375: { name: '375', styles: { width: '375px', height: '812px' }, type: 'mobile' },
} as const;

const meta = {
  title: 'SpecFlow/Screens/Specification Workspace',
  component: Workspace,
  parameters: { layout: 'fullscreen', viewport: { options: viewports } },
  globals: { viewport: { value: 'w1440', isRotated: false } },
  tags: ['contract'],
} satisfies Meta<typeof Workspace>;
export default meta;
type Story = StoryObj<typeof meta>;

function historyPanel(canvasElement: HTMLElement) {
  return [...canvasElement.querySelectorAll('h2')].find((heading) =>
    heading.textContent?.includes('Activity history'),
  );
}

async function expectNothingUnavailable(canvasElement: HTMLElement) {
  await expect(canvasElement.textContent).not.toContain('Not available on this server');
}

/**
 * Project mode, no Session yet: description, preparation block opening New Session, then Tasks and
 * Sessions in their places with their empty states, and Documents. The created event alone keeps
 * the history closed.
 */
export const ProjectModeNoSession: Story = {
  args: { state: 'no-session', onNewSession: fn() },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('button', { name: 'Start session' });
    await expect(canvasElement.querySelector('#tasks-summary-heading')).not.toBeNull();
    await expect(canvas.getByText('No tasks yet')).toBeVisible();
    await expect(canvas.getByText('This specification has no sessions yet.')).toBeVisible();
    // One start only: the preparation block's, never a second New session under Sessions.
    await expect(canvas.queryByRole('button', { name: 'New session' })).toBeNull();
    await expect(canvas.getByText(/Utrzymać kontekst pracy/u)).toBeVisible();
    await expect(canvas.getByRole('heading', { name: /Specification documents/u })).toBeVisible();
    await expectNothingUnavailable(canvasElement);
    await expect(historyPanel(canvasElement)).toBeUndefined();

    await userEvent.click(canvas.getByRole('button', { name: 'Start session' }));
    await expect(args.onNewSession).toHaveBeenCalledTimes(1);

    // On demand the history shows the localized created event under its calendar day.
    await userEvent.click(canvas.getByRole('button', { name: 'Activity history' }));
    await expect(await canvas.findByText('Specification created')).toBeVisible();
    await expect(canvas.getByText(/^Nov 8(, 2026)?$/)).toBeVisible();
  },
};

/** Project mode with a Session: the Sessions instead of the block; the history opens. */
export const ProjectModeWithSession: Story = {
  args: { state: 'with-session' },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Sessions' });
    await expect(canvas.getByText('No tasks yet')).toBeVisible();
    await expect(canvasElement.querySelector('#resume-heading')).not.toBeNull();
    await expect(canvasElement.querySelector('#preparation-heading')).toBeNull();
    await expect(historyPanel(canvasElement)).toBeDefined();
    await expect(canvas.getByText('Session started')).toBeVisible();
    await expectNothingUnavailable(canvasElement);
  },
};

/** Project mode with Sessions turned off: the preparation path is explained, without a button. */
export const ProjectModeSessionsDisabled: Story = {
  args: { state: 'sessions-disabled' },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByText(/Sessions are turned off in this project\./u);
    await expect(canvas.getByText('No tasks yet')).toBeVisible();
    await expect(canvas.getByText(/Sessions are turned off in this project\./u)).toBeVisible();
    await expect(canvas.getByText(/sessions\.enabled: true/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Start session' })).toBeNull();
    await expect(canvasElement.querySelector('#resume-heading')).toBeNull();
    await expectNothingUnavailable(canvasElement);
  },
};

const pageKind = (canvasElement: HTMLElement) =>
  canvasElement.querySelector('[data-page-kind]')?.textContent;

/** Page identity: the line under the title names the type and the Specification's key. */
export const ProjectModeWithKey: Story = {
  args: { state: 'no-session', specificationKey: 'nevo-2' },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { level: 1 });
    await expect(pageKind(canvasElement)).toBe('Specification · nevo-2');
  },
};

/** A Specification without a key (created before keys, or a manifest without one): only its type. */
export const ProjectModeWithoutKey: Story = {
  args: { state: 'no-session' },
  globals: { viewport: { value: 'w375', isRotated: false } },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { level: 1 });
    await expect(pageKind(canvasElement)).toBe('Specification');
  },
};

/**
 * The Tasks could not be read now: SpecFlow is busy or recovering from a stop (a held control lock,
 * dogfood 4). The section says so in plain words, never "not supported", and offers Retry.
 */
export const ProjectModeTasksUnreadable: Story = {
  args: { state: 'tasks-unreadable', specificationKey: 'nevo-2' },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByText("Tasks can't be read right now");
    await expect(canvas.getByText(/SpecFlow is busy or recovering from a stop/u)).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(canvasElement.textContent).not.toMatch(/not supported/iu);
    await expectNothingUnavailable(canvasElement);
  },
};
export const ProjectModeTasksUnreadableMobilePolish: Story = {
  args: { state: 'tasks-unreadable', specificationKey: 'nevo-2', locale: 'pl' },
  globals: { viewport: { value: 'w375', isRotated: false } },
  play: async ({ canvas }) => {
    await canvas.findByText('Nie można teraz odczytać zadań');
    await expect(canvas.getByRole('button', { name: 'Spróbuj ponownie' })).toBeVisible();
  },
};

function FullOverviewWithActivityHarness() {
  const working = useMemo(() => createSpecificationWorkspaceFixture('working', 'sso-spec'), []);
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const historyFixture: WorkflowHistory = useMemo(
    () => ({
      subject: { kind: 'specification', specId: 'sso-spec' },
      items: [
        {
          kind: 'attempt',
          sequence: 3,
          step: 'review-breakdown',
          stepTitle: 'Review the breakdown and verify task dependency graph',
          attempt: 2,
          actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
          startedAt: hoursAgo(2),
          endedAt: hoursAgo(1.5),
          transitionLabel: 'Approved · 12 tasks created',
          outcome: { kind: 'transition', transition: 'approve', result: 'pass', artifacts: [] },
          confirmation: {
            state: 'confirmed',
            at: hoursAgo(1.4),
            actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
          },
        },
        {
          kind: 'attempt',
          sequence: 2,
          step: 'review-token',
          stepTitle: 'Review · Token exchange endpoint and session cookie security policy',
          attempt: 1,
          actor: {
            class: 'agent',
            details: { provider: 'claude', model: 'Opus 5.5', sessionId: 'sess-review-token' },
          },
          startedAt: hoursAgo(4),
          endedAt: hoursAgo(3.2),
          transitionLabel: 'Changes requested',
          transitionVerdict: 'returns',
          outcome: {
            kind: 'transition',
            transition: 'changes-requested',
            result: 'fail',
            artifacts: [],
          },
          agent: {
            provider: 'claude',
            model: 'Opus 5.5',
            attemptId: 'att-2',
            turns: 1,
            sessionId: 'sess-review-token',
            ended: 'finished',
            events: [{ kind: 'turn-ended', at: hoursAgo(3.2) }],
            proposal: {
              transition: 'changes-requested',
              state: 'finalized',
              submittedAt: hoursAgo(3.2),
            },
            work: {
              commit: { state: 'committed', sha: 'a1b2c3d4' },
              changes: { documents: ['specification.md'], tasks: [], files: [], state: [] },
              documents: ['specification.md'],
              tasks: [],
              mixed: [],
              declared: [],
            },
          },
        },
      ],
    }),
    [],
  );

  const setup = useMemo(
    () => ({
      query: createSpecFlowQueryClient(),
      services: createSpecFlowAppServices({
        taskApi: {
          getTaskList: (specId) => Promise.resolve(emptyTaskList(specId)),
          getTask: () => new Promise(() => undefined),
          getHistory: () => new Promise(() => undefined),
        },
        workflowExecutionApi: {
          history: () => Promise.resolve(historyFixture),
        } as never,
      }),
    }),
    [working.taskGroups, historyFixture],
  );

  const data: SpecificationWorkspaceData = useMemo(
    () => ({
      ...working,
      key: 'SPEC-14',
      title: 'Single sign-on & OIDC session lifecycle',
    }),
    [working],
  );

  return (
    <QueryClientProvider client={setup.query}>
      <TestServicesRouterContext services={setup.services}>
        <StoryLocalization locale="en">
          <AppWorkspaceProvider scopeKey="full-overview-290">
            <UiModulesProvider modules={builtInUiModuleRegistry}>
              <div className="h-dvh">
                <AppShell navigation={<div>Specification navigation</div>}>
                  <SpecificationWorkspace
                    specId="sso-spec"
                    data={data}
                    onNewSession={() => undefined}
                    onOpenDocuments={() => undefined}
                    onOpenNotes={() => undefined}
                    onOpenSessions={() => undefined}
                    onOpenRepository={() => undefined}
                    onOpenTasks={() => undefined}
                  />
                </AppShell>
              </div>
            </UiModulesProvider>
          </AppWorkspaceProvider>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/** Complete working Overview with Tasks, Specification documents, Repository, and workflow outcomes in Activity history (#290). */
export const FullOverviewWithActivity: Story = {
  tags: ['!autodocs'],
  args: { state: 'with-session' },
  render: () => <FullOverviewWithActivityHarness />,
};
