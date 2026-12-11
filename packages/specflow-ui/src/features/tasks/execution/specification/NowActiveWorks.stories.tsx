import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type {
  ActiveWork,
  SpecificationWorkspaceResponse,
  WorkspaceAttention,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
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
 * The Specification Overview "Waiting for Tasks" (the real routed screen over the control-center
 * fixture) with the Runtime's `activeWorks` in its workspace read. Requires attention and the
 * attempts' Sessions are derived from the same works, as the Runtime derives them.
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

/** Those that need the owner first, then the most recent activity: the Runtime's order. */
const ordered = (works: ActiveWork[]) =>
  [...works].sort(
    (a, b) =>
      Number(b.needsOwner) - Number(a.needsOwner) ||
      Date.parse(b.activityAt) - Date.parse(a.activityAt),
  );

const SCENARIOS = {
  none: { works: () => [], inProgress: 1, completed: 1, total: 7 },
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
} as const;

type Scenario = keyof typeof SCENARIOS;

/** The fixture's workspace with this scenario's works and the items the Runtime derives with them. */
async function workspaceOf(scenario: Scenario): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace('waiting');
  const counts = SCENARIOS[scenario];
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
          attention: [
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

function NowActiveWorksScreen({ scenario }: { readonly scenario: Scenario }) {
  const source = useMemo<ControlCenterSource>(
    () => ({
      workspace: () => workspaceOf(scenario),
      projection: () => controlCenterProjection('waiting'),
      taskList: (query) => controlCenterTaskList('waiting', query),
      history: () => controlCenterHistory('waiting'),
    }),
    [scenario],
  );

  return <RoutedSpecificationApp source={source} page="overview" />;
}

const meta = {
  title: 'SpecFlow/Screens/Now active works',
  component: NowActiveWorksScreen,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'parallel' },
  argTypes: { scenario: { control: 'select', options: Object.keys(SCENARIOS) } },
} satisfies Meta<typeof NowActiveWorksScreen>;
export default meta;
type Story = StoryObj<typeof meta>;
const wait = { timeout: 5000 };

async function activeList(canvasElement: HTMLElement) {
  return within(canvasElement).findByRole('region', { name: 'Active in Tasks' }, wait);
}

const capture = (scenario: Scenario): Story => ({ tags: ['capture'], args: { scenario } });

/** Working, waiting for you and a result to confirm: the two that need you lead. */
export const ThreeParallel = capture('parallel');
export const OneWorking = capture('one');
/**
 * An interrupted attempt says when it stopped; one whose outcome is unknown is in the danger tone,
 * as the Now's executor line says it, and never says it stopped (its process may still run).
 */
export const Interrupted: Story = {
  tags: ['contract'],
  args: { scenario: 'interrupted' },
  play: async ({ canvasElement }) => {
    const list = await activeList(canvasElement);
    const unknown = list.querySelector<HTMLElement>('li[data-now-active-work="outcome-unknown"]')!;
    await expect(unknown.querySelector('[data-now-active-work-state]')).toHaveClass(
      'text-content-error',
    );
    await expect(within(unknown).getByText('The agent’s outcome is unknown')).toBeVisible();
    await expect(unknown.textContent).not.toMatch(/stopped/);
    const stopped = list.querySelector<HTMLElement>('li[data-now-active-work="interrupted"]')!;
    await expect(stopped.textContent).toMatch(/stopped/);
  },
};
/**
 * The owner's own work (taken over from the agent, or started in person) stays in the list as
 * active work: the person mark in the active tone, "You're working on it", never counted as needing
 * you, and the row opens the Task (there is no Session).
 */
export const OwnerWorking: Story = {
  tags: ['contract'],
  args: { scenario: 'owner' },
  play: async ({ canvasElement }) => {
    const list = await activeList(canvasElement);
    await expect(within(list).getByText('4 · 1 needs you')).toBeVisible();
    const owned = [
      ...list.querySelectorAll<HTMLElement>('li[data-now-active-work="owner-working"]'),
    ];
    await expect(owned).toHaveLength(2);
    for (const row of owned) {
      await expect(within(row).getByText('You’re working on it')).toHaveClass('text-status-info');
      const link = within(row).getByRole('link');
      await expect(link.getAttribute('href')).not.toMatch(/^\/sessions\//);
      await expect(link).toHaveAccessibleName(
        /You’re working on it\s*·\s*started .+\s*\. Open the task$/,
      );
    }

    await expect(within(owned[0]!).getByText('Implement · attempt 2')).toBeVisible();
  },
};
export const LongNames = capture('long');
/** Seven open attempts: four rows, then "Show 3 more". */
export const Overflow = capture('overflow');

/** Nothing active: no heading and no empty line; the Now goes on with what follows the progress. */
export const NoneActive: Story = {
  tags: ['contract'],
  args: { scenario: 'none' },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', { name: 'Last hand-off' }, wait);
    await expect(canvasElement.querySelector('[data-now-active-works]')).toBeNull();
  },
};

/**
 * The list under the Task progress: the count with how many need you, the needs-you rows first,
 * the working row in NowExecutor's active tone, the agent only in each row's accessible name, the
 * whole row a link to its Session, and "Show 3 more" expanding the list in place.
 */
export const ListAndOverflow: Story = {
  tags: ['contract'],
  args: { scenario: 'overflow' },
  play: async ({ canvasElement }) => {
    const list = await activeList(canvasElement);
    const progress = canvasElement.querySelector('[data-now-tasks-progress]');
    await expect(progress?.nextElementSibling).toBe(list);
    await expect(within(list).getByText('7 · 3 need you')).toBeVisible();

    const rows = () => within(list).getAllByRole('link');
    await expect(rows()).toHaveLength(4);
    await expect(
      rows()
        .slice(0, 3)
        .map((row) => row.closest('li')?.dataset.nowActiveWork),
    ).toEqual(['waiting-for-owner', 'awaiting-confirmation', 'interrupted']);
    const working = rows()[3]!;
    await expect(working.closest('li')?.dataset.nowActiveWork).toBe('working');
    await expect(working.querySelector('[data-now-active-work-state]')).toHaveClass(
      'text-status-info',
    );
    await expect(working).toHaveAccessibleName(
      /Agent working\s*·\s*\d+ min\s*\. Claude Code · Opus 5\.5 · high\. Open its session$/,
    );
    // The agent is named only for assistive technology, never on the row.
    for (const named of within(list).getAllByText(/Claude Code/)) {
      await expect(named).toHaveClass('sr-only');
    }

    await expect(working.getAttribute('href')).toMatch(/^\/sessions\//);

    await userEvent.click(within(list).getByRole('button', { name: 'Show 3 more' }));
    await waitFor(() => expect(rows()).toHaveLength(7));
    await expect(within(list).getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  },
};
