import { useMemo } from 'react';
import { HttpClientError } from '@nevo/http-client';
import type {
  ActiveWork,
  RecentResult,
  SpecificationWorkspaceResponse,
  WorkspaceAttention,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
import type {
  TaskListEntry,
  TaskListResponse,
  WorkspaceTask,
} from '@nevo/specflow-contracts/tasks';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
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
import { agentOptions } from '../agent/agentStart.stories-support';
import { SPEC } from '../projections.stories-support';

/*
 * The Specification Overview's NOW (the real routed screen over the control-center fixture): the
 * Runtime's `activeWorks`, attention items and recent results in its workspace read, Next from the
 * Tasks list. Everything is derived from the scenario's open attempts as the Runtime derives it: a
 * Task with an open attempt is In progress with an active position (never startable, so never in
 * Next), its Session and attention items follow from the attempt, and the recent results agree with
 * the Tasks' marks and the Specification's hand-off. Run with agent reads the Task's projection and
 * the agent check when pressed: a ready step whose agent has no model assigned, so the dialog asks
 * for one and the start then stays in flight ("Creating session…").
 */

const sessionIdOf = (index: number) => `0193a5f2-6a1b-7c3d-8e4f-${String(index).padStart(12, '0')}`;

/** When a Session was last active, for the Runtime's activity order. */
const activityOf = (session: WorkspaceSession) =>
  Date.parse(session.lastActivityAt ?? session.updatedAt ?? '') || 0;

/** Activity `minutes` before the story renders (the list shows relative times). */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const STEP_TITLES: Readonly<Record<string, string>> = {
  implement: 'Implementation',
  review: 'Review',
  design: 'Design',
};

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
  // Attempt 2: the review asked for changes (its result is in the recent results).
  token: () =>
    work('T-02', 'Token exchange endpoint and session cookie', 'Implement', 'working', 6, 2),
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
const PERSON = { actorId: 'runtime:trusted-local' } as const;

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
  target: { kind: 'step', step: { id: 'review', title: 'Review' } },
  actor: AGENT,
  sessionId: sessionIdOf(90 + fields.sequence),
  hasFeedback: false,
  ...fields,
});

/**
 * The results every scenario shares, newest first: the review that sent T-02 back to
 * Implementation (its Tasks-list mark says so), T-01's approval, and the approved breakdown that is
 * the Specification's hand-off to its wait step.
 */
const SHARED_RESULTS = (): RecentResult[] => [
  result('T-02', 'Token exchange endpoint and session cookie', {
    minutes: 60 * 3,
    sequence: 4,
    step: { id: 'review', title: 'Review' },
    transition: { id: 'changes', label: 'Changes requested', result: 'fail' },
    target: { kind: 'step', step: { id: 'implement', title: 'Implementation' } },
    hasFeedback: true,
  }),
  result('T-01', 'Evaluate identity provider SDKs', {
    minutes: 60 * 20,
    sequence: 3,
    step: { id: 'review', title: 'Review' },
    transition: { id: 'approve', label: 'Approved', result: 'pass' },
    target: { kind: 'terminal', outcome: 'completed' },
  }),
  {
    subject: { kind: 'specification' },
    step: { id: 'review-breakdown', title: 'Review the breakdown' },
    attempt: 1,
    sequence: 5,
    at: minutesAgo(60 * 26),
    transition: { id: 'approved', label: 'Breakdown approved', result: 'pass' },
    target: { kind: 'step', step: { id: 'wait-for-tasks', title: 'Waiting for tasks' } },
    actor: AGENT,
    sessionId: sessionIdOf(80),
    hasFeedback: true,
  },
];

const RESULTS = {
  shared: SHARED_RESULTS,
  /** A person approved T-01 by hand, the newest result: named as the hand-off names them. */
  manual: () => {
    const [changes, approval, breakdown] = SHARED_RESULTS();

    return [
      { ...approval!, at: minutesAgo(35), actor: PERSON, sessionId: undefined },
      changes!,
      breakdown!,
    ].map(({ sessionId, ...rest }) => (sessionId ? { ...rest, sessionId } : rest));
  },
  /** T-14's implementation handed to review, newest: its Next row reads "Ready for review". */
  continuations: () => [
    result('T-14', 'Session expiry warning banner', { minutes: 40, sequence: 6 }),
    ...SHARED_RESULTS(),
  ],
  /** No Tasks yet: the Specification's own solution, ready for the breakdown (accepted shot 17-no-tasks). */
  noTasks: (): RecentResult[] => [
    {
      subject: { kind: 'specification' },
      step: { id: 'solution', title: 'Solution' },
      attempt: 1,
      sequence: 3,
      at: minutesAgo(60 * 5),
      transition: { id: 'done', label: 'Solution ready for the breakdown', result: 'pass' },
      target: { kind: 'step', step: { id: 'breakdown', title: 'Break the solution down' } },
      actor: AGENT,
      sessionId: sessionIdOf(70),
      hasFeedback: true,
    },
  ],
} as const;

/** A Task the scenario adds to the fixture's (both reads): its group, status and run position. */
interface ExtraTask {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly group: 'in-progress' | 'ready';
  readonly position:
    { readonly state: 'ready'; readonly step: string } | { readonly state: 'not-started' };
  /** Its next step has no agent executor (`human-step`). */
  readonly humanOnly?: boolean;
}

const EXTRA = {
  /** A continuation: its implementation went to review. */
  banner: {
    id: 'T-14',
    title: 'Session expiry warning banner',
    type: 'UI',
    group: 'in-progress',
    position: { state: 'ready', step: 'review' },
  },
  /** A fresh Task an agent may start. */
  signOut: {
    id: 'T-15',
    title: 'Sign out everywhere from account settings',
    type: 'Backend',
    group: 'ready',
    position: { state: 'not-started' },
  },
  /** A fresh Task whose first step only a person may do (no agent executor). */
  signOff: {
    id: 'T-16',
    title: 'Security sign-off of the token flow',
    type: 'Review',
    group: 'ready',
    position: { state: 'not-started' },
    humanOnly: true,
  },
} as const satisfies Record<string, ExtraTask>;

/** Those that need the owner first, then the most recent activity: the Runtime's order. */
const ordered = (works: ActiveWork[]) =>
  [...works].sort(
    (a, b) =>
      Number(b.needsOwner) - Number(a.needsOwner) ||
      Date.parse(b.activityAt) - Date.parse(a.activityAt),
  );

interface ScenarioFacts {
  readonly works: () => ActiveWork[];
  readonly completed: number;
  readonly total: number;
  readonly results?: keyof typeof RESULTS;
  /** Tasks the scenario adds to the fixture's (continuations, fresh starts). */
  readonly extra?: readonly ExtraTask[];
  /** No Tasks at all: the Specification at an ordinary step before its breakdown (accepted shot 17-no-tasks). */
  readonly noTasks?: boolean;
  /** Every workspace read after the first fails (Refresh then says the data is stale). */
  readonly failsAfterFirst?: boolean;
  /** Workspace sections the Runtime could not read (or the viewer may not), the rest as usual. */
  readonly sections?: Partial<Record<'tasks' | 'sessions', UnreadSection>>;
}

/** A workspace section that is not `available`, as the Runtime answers it. */
type UnreadSection =
  { state: 'forbidden' } | { state: 'unavailable'; reason: 'source_unavailable' };
const UNREADABLE: UnreadSection = { state: 'unavailable', reason: 'source_unavailable' };
const FORBIDDEN: UnreadSection = { state: 'forbidden' };

export const SCENARIOS = {
  none: {
    works: () => [],
    completed: 1,
    total: 8,
    extra: [EXTRA.signOff],
  },
  manual: { works: () => [W.token()], completed: 1, total: 7, results: 'manual' },
  continuations: {
    works: () => [],
    completed: 1,
    total: 9,
    results: 'continuations',
    extra: [EXTRA.banner, EXTRA.signOut],
  },
  stale: {
    works: () => [W.token(), W.button()],
    completed: 1,
    total: 7,
    failsAfterFirst: true,
  },
  noTasks: { works: () => [], completed: 0, total: 0, noTasks: true, results: 'noTasks' },
  // Partial reads: the Sessions could not be read, the Tasks may not be read by this viewer.
  sessionsUnreadable: {
    works: () => [W.token(), W.button()],
    completed: 1,
    total: 7,
    sections: { sessions: UNREADABLE },
  },
  tasksForbidden: { works: () => [], completed: 1, total: 7, sections: { tasks: FORBIDDEN } },
  tasksUnreadable: { works: () => [], completed: 1, total: 7, sections: { tasks: UNREADABLE } },
  one: { works: () => [W.token()], completed: 1, total: 7 },
  parallel: { works: () => [W.token(), W.button(), W.returnTo()], completed: 1, total: 7 },
  // Seven open attempts, six of them in progress: In progress overflows its four rows.
  overflow: {
    works: () => [
      W.token(),
      W.button(),
      work('T-04', 'Return users to where they were', 'Review', 'working', 11),
      W.takenOver(),
      W.refresh(),
      W.logout(),
      W.claims(),
    ],
    completed: 1,
    total: 9,
  },
  owner: {
    works: () => [W.takenOver(), W.button(), W.token(), W.started()],
    completed: 1,
    total: 7,
  },
  interrupted: { works: () => [W.audit(), W.unknown(), W.token()], completed: 1, total: 8 },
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
    completed: 1,
    total: 10,
  },
} satisfies Record<string, ScenarioFacts>;

export type Scenario = keyof typeof SCENARIOS;
const facts = (scenario: Scenario): ScenarioFacts => SCENARIOS[scenario];

const IN_PROGRESS = { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' } as const;
const READY = { id: 'ready', label: 'Ready', lifecycle: 'pending' } as const;

interface Group<T> {
  readonly id: string;
  readonly name: string;
  readonly summary: 'row' | 'compact';
  readonly collapsed: boolean;
  readonly tasks: readonly T[];
}

/**
 * The groups with the Tasks that have an open attempt moved to In progress (patched as the Runtime
 * reads them then) and the scenario's added Tasks in their groups; empty groups dropped.
 */
function regroup<T extends { readonly id: string }>(
  groups: readonly Group<T>[],
  active: ReadonlySet<string>,
  patch: (task: T) => T,
  added: readonly { readonly group: string; readonly task: T }[],
): Group<T>[] {
  const moved = groups.flatMap((group) => group.tasks.filter((task) => active.has(task.id)));
  const kept = groups.map((group) => ({
    ...group,
    tasks: group.tasks.filter((task) => !active.has(task.id)),
  }));
  const withGroup = (id: string, name: string) =>
    kept.some((group) => group.id === id)
      ? kept
      : [...kept, { id, name, summary: 'row' as const, collapsed: false, tasks: [] }];
  let result = moved.length > 0 ? withGroup('in-progress', 'In progress') : kept;
  result = result.map((group) =>
    group.id === 'in-progress' ? { ...group, tasks: [...moved.map(patch), ...group.tasks] } : group,
  );
  for (const { group: id, task } of added) {
    result = (
      result.some((group) => group.id === id)
        ? result
        : [
            ...result,
            {
              id,
              name: id === 'ready' ? 'Ready to start' : 'In progress',
              summary: 'row' as const,
              collapsed: false,
              tasks: [],
            },
          ]
    ).map((group) => (group.id === id ? { ...group, tasks: [...group.tasks, task] } : group));
  }

  return result.filter((group) => group.tasks.length > 0);
}

const activeOf = (works: readonly ActiveWork[]) => new Set(works.map((entry) => entry.taskId));

/** The Tasks list read: open attempts active (not startable), the scenario's Tasks added. */
function taskListOf(scenario: Scenario, list: TaskListResponse): TaskListResponse {
  const counts = facts(scenario);
  if (counts.noTasks) {
    return { ...list, groups: [], attention: [] };
  }

  const works = counts.works();
  const byTask = new Map(works.map((entry) => [entry.taskId, entry]));
  const patch = (task: TaskListEntry): TaskListEntry => {
    const open = byTask.get(task.id);
    if (!open || !('facts' in task)) {
      return task;
    }

    const { attention: _attention, ...entry } = task;
    const { dependencyWait: _wait, attention: _own, ...rest } = task.facts;

    return {
      ...entry,
      status: IN_PROGRESS,
      facts: {
        ...rest,
        position: { state: 'active', step: open.step.id, attempt: open.attempt },
        startable: false,
      },
    };
  };

  const added = (counts.extra ?? []).map((extra) => {
    const task: TaskListEntry = {
      id: extra.id,
      title: extra.title,
      type: { id: extra.type.toLowerCase(), title: extra.type },
      dependsOn: [],
      status: extra.group === 'ready' ? READY : IN_PROGRESS,
      facts: {
        preparation: 'ready',
        escalated: false,
        position: extra.position,
        startable: true,
        startBlockers: [],
        definitionChanged: false,
        ...(extra.humanOnly
          ? {
              attention: {
                subject: { kind: 'task', specId: SPEC, taskId: extra.id },
                actor: 'owner',
                reason: 'human-step',
                action: 'start-step',
                step: 'review',
                stepTitle: 'Review',
                message: 'Only a person can do Review',
              },
            }
          : {}),
      },
    };

    return { group: extra.group, task };
  });

  return {
    ...list,
    groups: regroup(
      list.groups as readonly Group<TaskListEntry>[],
      activeOf(works),
      patch,
      added,
    ) as unknown as TaskListResponse['groups'],
  };
}

/** The scenario's workspace, with the sections it could not read answered as the Runtime does. */
async function workspaceOf(scenario: Scenario): Promise<SpecificationWorkspaceResponse> {
  const workspace = await composedWorkspaceOf(scenario);
  const sections = facts(scenario).sections;

  return sections ? { ...workspace, sections: { ...workspace.sections, ...sections } } : workspace;
}

/** The Tasks list read fails as the workspace's Tasks section does (403 when forbidden). */
function failedTaskListRead(section: UnreadSection): never {
  throw section.state === 'forbidden'
    ? new HttpClientError('forbidden', { kind: 'http', status: 403, data: {} })
    : new Error('The Runtime did not answer');
}

/** The fixture's workspace with this scenario's works and the items the Runtime derives with them. */
async function composedWorkspaceOf(scenario: Scenario): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace('waiting');
  const counts = facts(scenario);
  const tasks = base.sections.tasks;
  if (tasks.state !== 'available') {
    return base;
  }

  const works = ordered(counts.works());
  const active = activeOf(works);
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
  const patch = (task: WorkspaceTask): WorkspaceTask => {
    const { attention: _attention, ...rest } = task;

    return { ...rest, status: IN_PROGRESS };
  };

  const added = (counts.extra ?? []).map((extra) => ({
    group: extra.group,
    task: {
      id: extra.id,
      title: extra.title,
      status: extra.group === 'ready' ? READY : IN_PROGRESS,
      type: { id: extra.type.toLowerCase(), title: extra.type },
      dependsOn: [],
    } satisfies WorkspaceTask,
  }));
  const groups = counts.noTasks
    ? []
    : regroup(tasks.data.groups as readonly Group<WorkspaceTask>[], active, patch, added);
  const countOf = (id: string) => groups.find((group) => group.id === id)?.tasks.length ?? 0;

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
                // The Runtime's order: the most recent activity first.
                items: [...attemptSessions, ...sessions.data.items].sort(
                  (a, b) => activityOf(b) - activityOf(a),
                ),
                // No Tasks yet (accepted shot 17-no-tasks): nothing waits for the owner either.
                attention: counts.noTasks ? [] : [...sessionAttention, ...sessions.data.attention],
              },
            },
          }
        : {}),
      tasks: {
        ...tasks,
        data: {
          ...tasks.data,
          activeWorks: works,
          recentResults: { items: RESULTS[counts.results ?? 'shared'](), hasMore: false },
          groups: groups as typeof tasks.data.groups,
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
          overview: counts.noTasks
            ? { rows: [], compact: [] }
            : {
                ...tasks.data.overview,
                rows: tasks.data.overview.rows.map((row) =>
                  row.groupId === 'in-progress' || row.groupId === 'ready'
                    ? { ...row, count: countOf(row.groupId) }
                    : row,
                ),
              },
        },
      },
    },
  };
}

/** A Task's projection when Run with agent is pressed: its ready step, if the list says it can start. */
function taskProjectionOf(list: TaskListResponse, taskId: string): WorkflowActionProjection {
  const base = controlCenterProjection('changes-requested');
  const entry = list.groups
    .flatMap((group) => group.tasks)
    .find(
      (task): task is Extract<TaskListEntry, { facts: unknown }> =>
        task.id === taskId && 'facts' in task,
    );
  const position = entry?.facts.position;
  const stepId =
    entry?.facts.startable && position?.state === 'ready'
      ? position.step
      : entry?.facts.startable && position?.state === 'not-started'
        ? 'implement'
        : undefined;
  const { outline: _outline, handoff: _handoff, specification: _specification, ...rest } = base;

  return {
    ...rest,
    subject: { kind: 'task', specId: SPEC, taskId },
    position: stepId
      ? {
          kind: 'ready',
          next: {
            step: {
              id: stepId,
              title: STEP_TITLES[stepId] ?? stepId,
              kind: 'work',
              purpose: '',
              executors: ['agent', 'human'],
            },
            human: true,
            agent: agentOptions['model-not-offered'],
          },
        }
      : // An open attempt: nothing to start (the row's command says it moved on).
        { kind: 'terminal', outcome: 'completed' },
    actions: stepId ? { start: { step: stepId, firstStart: false } } : {},
  };
}

/** No Tasks yet (accepted shot 17-no-tasks): the Specification ready for its breakdown, which an agent may run. */
function noTasksProjection(): WorkflowActionProjection {
  const base = controlCenterProjection('changes-requested');
  const { handoff: _handoff, ...rest } = base;
  if (base.position.kind !== 'ready') {
    return base;
  }

  return {
    ...rest,
    position: {
      ...base.position,
      next: { ...base.position.next, agent: agentOptions['model-not-offered'] },
    },
  };
}

/** The routed Overview of a scenario, its Runtime faked from the scenario's facts. */
export function SpecificationNowScreen({
  scenario,
  locale = 'en',
}: {
  readonly scenario: Scenario;
  readonly locale?: AppLocale;
}) {
  const source = useMemo<ControlCenterSource>(() => {
    const counts = facts(scenario);
    const list = taskListOf(scenario, controlCenterTaskList('waiting'));
    let reads = 0;

    return {
      workspace: () => {
        reads += 1;

        return counts.failsAfterFirst && reads > 1
          ? Promise.reject(new Error('The Runtime did not answer'))
          : workspaceOf(scenario);
      },
      projection: () => (counts.noTasks ? noTasksProjection() : controlCenterProjection('waiting')),
      taskList: (query) =>
        counts.sections?.tasks
          ? failedTaskListRead(counts.sections.tasks)
          : taskListOf(scenario, controlCenterTaskList('waiting', query)),
      history: () => controlCenterHistory('waiting'),
      taskActions: (taskId) => taskProjectionOf(list, taskId),
      agentCheck: (subject) => ({
        position: {
          step: subject.taskId
            ? (() => {
                const projection = taskProjectionOf(list, subject.taskId);

                return projection.position.kind === 'ready'
                  ? projection.position.next.step.id
                  : 'implement';
              })()
            : 'breakdown',
        },
        agent: agentOptions['model-not-offered'],
      }),
    };
  }, [scenario]);

  return <RoutedSpecificationApp source={source} page="overview" locale={locale} />;
}
