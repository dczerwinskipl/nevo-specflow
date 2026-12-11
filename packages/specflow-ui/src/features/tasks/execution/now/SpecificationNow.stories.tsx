import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type {
  ActiveWork,
  RecentResult,
  SpecificationWorkspaceResponse,
  WorkspaceAttention,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
import type { TaskListResponse } from '@nevo/specflow-contracts/tasks';
import type { AppLocale } from '../../../../i18n';
import {
  RoutedSpecificationApp,
  type ControlCenterSource,
} from '../../overview/ControlCenterApp.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../overview/controlCenter.stories-support';

/*
 * The Specification Overview's NOW at its wait step (the real routed screen over the control-center
 * fixture): the Runtime's `activeWorks`, attention items and recent results in its workspace read,
 * and Next from the Tasks list. The attempts' Sessions and attention items are derived from the
 * same works, as the Runtime derives them.
 */

const sessionIdOf = (index: number) => `0193a5f2-6a1b-7c3d-8e4f-${String(index).padStart(12, '0')}`;

/** Activity `minutes` before the story renders (the list shows relative times). */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

let next = 0;
const work = (
  taskId: string,
  taskTitle: string,
  stepTitle: string,
  state: ActiveWork['state'],
  minutes: number,
  attempt = 1,
): ActiveWork => ({
  taskId,
  taskTitle,
  step: { id: stepTitle.toLowerCase().replace(/\W+/g, '-'), title: stepTitle },
  attempt,
  state,
  needsOwner:
    state === 'waiting-for-owner' ||
    state === 'awaiting-confirmation' ||
    state === 'interrupted' ||
    state === 'outcome-unknown',
  actor: {
    provider: 'claude',
    providerTitle: 'Claude Code',
    model: 'claude-opus-5-5',
    modelTitle: 'Opus 5.5',
    effort: 'high',
  },
  activityAt: minutesAgo(minutes),
  sessionId: sessionIdOf((next += 1)),
});

/** An attempt a person works on themself: no agent, no Session (`owner-working`). */
const ownerWork = (
  taskId: string,
  taskTitle: string,
  stepTitle: string,
  minutes: number,
  attempt = 1,
): ActiveWork => ({
  taskId,
  taskTitle,
  step: { id: stepTitle.toLowerCase().replace(/\W+/g, '-'), title: stepTitle },
  attempt,
  state: 'owner-working',
  needsOwner: false,
  // The trusted local person: "you" for whoever looks.
  actor: { actorId: 'runtime:trusted-local' },
  activityAt: minutesAgo(minutes),
});

const W = {
  token: () =>
    work('T-02', 'Token exchange endpoint and session cookie', 'Implement', 'working', 6),
  button: () =>
    work('T-03', 'Sign-in button and provider redirect', 'Implement', 'waiting-for-owner', 3),
  returnTo: () =>
    work('T-04', 'Return users to where they were', 'Review', 'awaiting-confirmation', 18),
  audit: () => work('T-05', 'Audit log of sign-in events', 'Implement', 'interrupted', 52, 2),
  refresh: () => work('T-07', 'Rate-limit session refresh', 'Implement', 'working', 14),
  unknown: () =>
    work('T-06', 'Remember the last tenant per browser', 'Implement', 'outcome-unknown', 40),
  logout: () => work('T-08', 'Single logout across tabs', 'Design', 'stopping', 31),
  claims: () =>
    work('T-09', 'Map identity provider groups to project roles', 'Implement', 'working', 2),
  // Taken over from the agent (attempt 2), and one the owner started in person.
  takenOver: () => ownerWork('T-05', 'Audit log of sign-in events', 'Implement', 8, 2),
  started: () => ownerWork('T-07', 'Rate-limit session refresh', 'Implement', 25),
};

const AGENT = {
  provider: 'claude',
  providerTitle: 'Claude Code',
  model: 'claude-opus-5-5',
  modelTitle: 'Opus 5.5',
  effort: 'high',
} as const;

/** A completed result of a Task (Last completed, and a Next row's step name). */
const result = (
  taskId: string,
  taskTitle: string,
  {
    minutes,
    ...fields
  }: Partial<RecentResult> & { readonly minutes: number; readonly sequence: number },
): RecentResult => ({
  subject: { kind: 'task', taskId, taskTitle },
  step: { id: 'implement', title: 'Implementation' },
  attempt: 1,
  at: minutesAgo(minutes),
  transition: { id: 'done', label: 'Ready for review', result: 'pass' },
  target: { kind: 'step', step: { id: 'review', title: 'review' } },
  actor: AGENT,
  sessionId: sessionIdOf(90 + fields.sequence),
  hasFeedback: false,
  ...fields,
});

const RESULTS = {
  /** An agent's hand-off to review, and an earlier one. */
  agent: () => [
    result('T-02', 'Token exchange endpoint and session cookie', {
      minutes: 60 * 20,
      sequence: 3,
      hasFeedback: true,
    }),
    result('T-01', 'Identity provider configuration', {
      minutes: 60 * 26,
      sequence: 2,
      transition: { id: 'approve', label: 'Approved', result: 'pass' },
      target: { kind: 'terminal', outcome: 'completed' },
      step: { id: 'review', title: 'Review' },
    }),
  ],
  /** A person finished another Task's step by hand: they are named as the hand-off names them. */
  manual: () => [
    result('T-03', 'Sign-in button and provider redirect', {
      minutes: 35,
      sequence: 4,
      actor: { actorId: 'runtime:trusted-local' },
      transition: { id: 'done', label: 'Ready for review', result: 'pass' },
    }),
    ...RESULTS.agent(),
  ],
  /** Continuations: one handed to review, one sent back with changes requested. */
  continuations: () => [
    result('T-02', 'Token exchange endpoint and session cookie', {
      minutes: 12,
      sequence: 5,
      step: { id: 'review', title: 'Review' },
      transition: { id: 'changes', label: 'Changes requested', result: 'fail' },
      target: { kind: 'step', step: { id: 'implement', title: 'implementation' } },
      hasFeedback: true,
    }),
    result('T-03', 'Sign-in button and provider redirect', {
      minutes: 40,
      sequence: 4,
    }),
    ...RESULTS.agent().slice(1),
  ],
  none: () => [],
} as const;

/** The Tasks list with these Tasks' next step ready (continuations) and every other one as read. */
function withContinuations(list: TaskListResponse, ready: readonly string[]): TaskListResponse {
  return {
    ...list,
    groups: list.groups.map((group) => ({
      ...group,
      tasks: group.tasks.map((task) =>
        'facts' in task && ready.includes(task.id)
          ? {
              ...task,
              facts: {
                ...task.facts,
                position: { state: 'ready' as const, step: 'review' },
                startable: true,
              },
            }
          : task,
      ),
    })),
  };
}

/** Those that need the owner first, then the most recent activity: the Runtime's order. */
const ordered = (works: ActiveWork[]) =>
  [...works].sort(
    (a, b) =>
      Number(b.needsOwner) - Number(a.needsOwner) ||
      Date.parse(b.activityAt) - Date.parse(a.activityAt),
  );

interface ScenarioFacts {
  readonly works: () => ActiveWork[];
  readonly inProgress: number;
  readonly completed: number;
  readonly total: number;
  readonly results?: keyof typeof RESULTS;
  /** Tasks of the list whose next step is ready (continuations in Next). */
  readonly continuations?: readonly string[];
  /** No Tasks at all (a Specification at its wait step before any Task exists). */
  readonly noTasks?: boolean;
  /** Every workspace read after the first fails (Refresh then says the data is stale). */
  readonly failsAfterFirst?: boolean;
}

const SCENARIOS = {
  none: { works: () => [], inProgress: 1, completed: 1, total: 7, results: 'agent' },
  manual: { works: () => [W.token()], inProgress: 1, completed: 2, total: 7, results: 'manual' },
  continuations: {
    works: () => [],
    inProgress: 2,
    completed: 1,
    total: 7,
    results: 'continuations',
    continuations: ['T-02', 'T-03'],
  },
  stale: {
    works: () => [W.token(), W.button()],
    inProgress: 2,
    completed: 1,
    total: 7,
    results: 'agent',
    failsAfterFirst: true,
  },
  noTasks: { works: () => [], inProgress: 0, completed: 0, total: 0, noTasks: true },
  one: { works: () => [W.token()], inProgress: 1, completed: 1, total: 7 },
  parallel: {
    works: () => [W.token(), W.button(), W.returnTo()],
    inProgress: 3,
    completed: 1,
    total: 7,
  },
  overflow: {
    works: () => [
      W.token(),
      W.button(),
      W.returnTo(),
      W.audit(),
      W.refresh(),
      W.logout(),
      W.claims(),
    ],
    inProgress: 7,
    completed: 3,
    total: 12,
  },
  owner: {
    works: () => [W.takenOver(), W.button(), W.token(), W.started()],
    inProgress: 4,
    completed: 1,
    total: 7,
  },
  interrupted: {
    works: () => [W.audit(), W.unknown(), W.token()],
    inProgress: 3,
    completed: 1,
    total: 7,
  },
  long: {
    works: () => [
      work(
        'T-11',
        'Keep the identity provider session, the SpecFlow session cookie and the refresh token rotation consistent when a tenant administrator revokes access mid-request',
        'Implement',
        'waiting-for-owner',
        1,
      ),
      work(
        'T-12',
        'Migrate legacy tenants from SAML assertions with custom attribute mappings to OIDC claims without forcing every user to sign in again',
        'Review the implementation against the security checklist',
        'awaiting-confirmation',
        9,
        3,
      ),
      work(
        'T-13',
        'Support_identity_providers_that_return_extremely_long_unbroken_subject_identifiers_in_tokens',
        'Implement',
        'working',
        22,
      ),
    ],
    inProgress: 3,
    completed: 1,
    total: 7,
  },
} satisfies Record<string, ScenarioFacts>;

type Scenario = keyof typeof SCENARIOS;
const facts = (scenario: Scenario): ScenarioFacts => SCENARIOS[scenario];

/** The fixture's workspace with this scenario's works and the items the Runtime derives with them. */
async function workspaceOf(scenario: Scenario): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace('waiting');
  const counts = facts(scenario);
  const tasks = base.sections.tasks;
  if (tasks.state !== 'available') {
    return base;
  }

  const works = ordered(counts.works());
  const active = new Set(works.map((entry) => entry.taskId));
  const taskAttention = works.flatMap((entry): WorkspaceAttention[] => {
    const common = {
      kind: 'task' as const,
      id: `task-attention.${entry.taskId}`,
      title: entry.taskTitle,
      targetId: entry.taskId,
      stepTitle: entry.step.title,
      priority: 'normal' as const,
      actor: 'owner' as const,
    };
    switch (entry.state) {
      case 'awaiting-confirmation':
        return [
          {
            ...common,
            code: 'awaiting-confirmation',
            action: 'confirm-result',
            secondaryAction: 'reject-result',
            reason: 'The agent’s result waits for your confirmation.',
          },
        ];
      case 'outcome-unknown':
        return [
          {
            ...common,
            code: 'attempt-outcome-unknown',
            reason: 'SpecFlow cannot tell whether the agent is still working.',
          },
        ];
      case 'interrupted':
        return [
          {
            ...common,
            code: 'attempt-interrupted',
            reason: 'The agent stopped without a result.',
          },
        ];
      default:
        return [];
    }
  });
  const sessions = base.sections.sessions;
  const attemptSessions: WorkspaceSession[] = works
    .filter((entry) => entry.sessionId)
    .map((entry) => ({
      id: entry.sessionId!,
      title: `${entry.taskTitle} · ${entry.step.title}`,
      taskIds: [entry.taskId],
      status:
        entry.state === 'working'
          ? 'active'
          : entry.state === 'waiting-for-owner'
            ? 'attention'
            : 'quiet',
      providerId: 'claude',
      providerTitle: 'Claude Code',
      modelId: 'claude-opus-5-5',
      modelTitle: 'Opus 5.5',
      updatedAt: entry.activityAt,
      lastActivityAt: entry.activityAt,
      agentStep: {
        stepId: entry.step.id,
        stepTitle: entry.step.title,
        attempt: entry.attempt,
        taskId: entry.taskId,
        taskTitle: entry.taskTitle,
      },
    }));
  const sessionAttention = works
    .filter((entry) => entry.state === 'waiting-for-owner')
    .map((entry): WorkspaceAttention => ({
      id: `session-attention.${entry.sessionId!}`,
      kind: 'session',
      title: `${entry.taskTitle} · ${entry.step.title}`,
      reason: 'The session waits for your input.',
      targetId: entry.sessionId!,
      priority: 'high',
      code: 'session-input',
      actor: 'owner',
      action: 'answer-session',
    }));

  return {
    ...base,
    sections: {
      ...base.sections,
      ...(sessions.state === 'available'
        ? {
            sessions: {
              ...sessions,
              data: {
                ...sessions.data,
                items: [...attemptSessions, ...sessions.data.items],
                attention: [...sessionAttention, ...sessions.data.attention],
              },
            },
          }
        : {}),
      tasks: {
        ...tasks,
        data: {
          ...tasks.data,
          activeWorks: works,
          recentResults: { items: RESULTS[counts.results ?? 'none'](), hasMore: false },
          ...(counts.noTasks ? { groups: [] } : {}),
          attention: counts.noTasks
            ? []
            : [
                ...taskAttention,
                ...tasks.data.attention.filter(
                  (entry) => !(entry.targetId && active.has(entry.targetId)),
                ),
              ],
          completed: counts.completed,
          total: counts.total,
          overview: {
            ...tasks.data.overview,
            rows: tasks.data.overview.rows.map((row) =>
              row.groupId === 'in-progress' ? { ...row, count: counts.inProgress } : row,
            ),
          },
        },
      },
    },
  };
}

function SpecificationNowScreen({
  scenario,
  locale = 'en',
}: {
  readonly scenario: Scenario;
  readonly locale?: AppLocale;
}) {
  const source = useMemo<ControlCenterSource>(() => {
    const counts = facts(scenario);
    let reads = 0;

    return {
      workspace: () => {
        reads += 1;

        return counts.failsAfterFirst && reads > 1
          ? Promise.reject(new Error('The Runtime did not answer'))
          : workspaceOf(scenario);
      },
      projection: () => controlCenterProjection('waiting'),
      taskList: (query) =>
        counts.noTasks
          ? { ...controlCenterTaskList('waiting', query), groups: [] }
          : withContinuations(controlCenterTaskList('waiting', query), counts.continuations ?? []),
      history: () => controlCenterHistory('waiting'),
    };
  }, [scenario]);

  return <RoutedSpecificationApp source={source} page="overview" locale={locale} />;
}

const meta = {
  title: 'SpecFlow/Screens/Specification NOW',
  component: SpecificationNowScreen,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'parallel' },
  argTypes: {
    scenario: { control: 'select', options: Object.keys(SCENARIOS) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof SpecificationNowScreen>;
export default meta;
type Story = StoryObj<typeof meta>;
const wait = { timeout: 5000 };

const findGroup = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).findByRole('region', { name }, wait);
const rowsOf = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>('li[data-now-row]')];
const filled = (canvasElement: HTMLElement) =>
  [...canvasElement.querySelectorAll<HTMLButtonElement>('[data-workflow-now] button')].filter(
    (button) => button.className.includes('bg-action-primary'),
  );

const capture = (scenario: Scenario): Story => ({ tags: ['capture'], args: { scenario } });

/** Working, waiting for you and a result to confirm: the two that need you lead, in Needs you. */
export const ThreeParallel: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'parallel' },
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    await expect(rowsOf(needsYou).map((row) => row.dataset.nowRow)).toEqual([
      'waiting-for-owner',
      'awaiting-confirmation',
    ]);
    const inProgress = await findGroup(canvasElement, 'In progress');
    await expect(within(inProgress).getByRole('button', { name: 'Stop agent' })).toBeVisible();
    // One primary: the first Needs you row's first command.
    await waitFor(() =>
      expect(filled(canvasElement).map((button) => button.textContent)).toEqual([
        'Answer the question',
      ]),
    );
  },
};
export const OneWorking = capture('one');
/**
 * An interrupted attempt offers Resume agent and Take over…; one whose outcome is unknown is in the
 * danger tone, offers Check outcome, and the page has no primary.
 */
export const UnknownOutcome: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'interrupted' },
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    const unknown = needsYou.querySelector<HTMLElement>('li[data-now-row="outcome-unknown"]')!;
    await expect(unknown.querySelector('[data-now-row-state]')).toHaveClass('text-content-error');
    await expect(within(unknown).getByRole('button', { name: 'Check outcome' })).toBeVisible();
    const stopped = needsYou.querySelector<HTMLElement>('li[data-now-row="interrupted"]')!;
    await expect(within(stopped).getByRole('button', { name: 'Resume agent' })).toBeVisible();
    await expect(filled(canvasElement)).toEqual([]);
  },
};
/**
 * The owner's own work stays In progress: the person mark in the active tone, "You're working on
 * it", Finish ‹step›…, never counted as needing you.
 */
export const OwnerWorking: Story = {
  tags: ['contract'],
  args: { scenario: 'owner' },
  play: async ({ canvasElement }) => {
    const inProgress = await findGroup(canvasElement, 'In progress');
    const owned = rowsOf(inProgress).filter((row) => row.dataset.nowRow === 'owner-working');
    await expect(owned).toHaveLength(2);
    for (const row of owned) {
      await expect(within(row).getByText('You’re working on it')).toHaveClass('text-status-info');
      await expect(within(row).getByRole('button', { name: 'Finish Implement…' })).toBeVisible();
    }
  },
};
export const LongNames = capture('long');
/** Seven open attempts: In progress shows four rows, then "Show N more". */
export const Overflow: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'overflow' },
  play: async ({ canvasElement }) => {
    const inProgress = await findGroup(canvasElement, 'In progress');
    await expect(rowsOf(inProgress)).toHaveLength(4);
    await userEvent.click(within(inProgress).getByRole('button', { name: /^Show \d+ more/ }));
    await waitFor(() => expect(rowsOf(inProgress).length).toBeGreaterThan(4));
  },
};

/** Nothing open: no empty group; Next and Last completed carry the NOW. */
export const NoneActive: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'none' },
  play: async ({ canvasElement }) => {
    await findGroup(canvasElement, 'Next');
    await expect(within(canvasElement).queryByRole('region', { name: 'In progress' })).toBeNull();
    await expect(within(canvasElement).getByText('Last completed')).toBeVisible();
  },
};
/** Continuations lead Next: one ready for review, one with changes requested and View feedback. */
export const Continuations: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'continuations' },
  play: async ({ canvasElement }) => {
    const next = await findGroup(canvasElement, 'Next');
    await waitFor(() =>
      expect(rowsOf(next).map((row) => row.dataset.nowRow)).toEqual([
        'next:changes-requested',
        'next:continuation',
        'next:fresh',
      ]),
    );
    await expect(within(next).getByText('Ready for review')).toBeVisible();
    await expect(within(next).getByRole('button', { name: 'View feedback' })).toBeVisible();
  },
};
/** A person's own result is the newest completed one: named as the hand-off names them. */
export const ManualLastCompleted = capture('manual');
/** The owner's Refresh failed: one notice, state-changing commands disabled, navigation live. */
export const Stale: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'stale' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findGroup(canvasElement, 'Needs you');
    // Refresh lives in the header's menu, which renders in a portal.
    await userEvent.click(canvas.getByRole('button', { name: 'More actions' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Refresh' }, wait),
    );
    await canvas.findByText('Showing previously loaded data', undefined, wait);
    await waitFor(() =>
      expect(canvas.getAllByRole('button', { name: 'Stop agent' })[0]).toBeDisabled(),
    );
    await expect(filled(canvasElement)).toEqual([]);
  },
};
/** No Tasks yet at the wait step: no groups, no empty states. */
export const NoTasks = capture('noTasks');
/** The same groups in Polish (plural forms, long words). */
export const Polish: Story = { tags: ['capture'], args: { scenario: 'parallel', locale: 'pl' } };
