import { useMemo } from 'react';
import { HttpClientError } from '@nevo/http-client';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type {
  ActiveWork,
  RecentResult,
  SpecificationWorkspaceResponse,
  WorkspaceAttention,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
import type {
  TaskListEntry,
  TaskListQuery,
  TaskListResponse,
  WorkspaceTask,
} from '@nevo/specflow-contracts/tasks';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { AppLocale } from '../../../../i18n';
import {
  RoutedSpecificationApp,
  type ControlCenterPage,
  type ControlCenterSource,
} from '../../overview/ControlCenterApp.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../overview/controlCenter.stories-support';
import { agentOptions } from '../agent/agentStart.stories-support';
import { limitStop, resumeRefusedStop } from '../agent/agentAttempt.stories-support';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { SPEC } from '../projections.stories-support';

/*
 * The Specification Overview's NOW (the real routed screen over the control-center fixture): the
 * Runtime's `activeWorks`, attention items and recent results in its workspace read, Next from the
 * Tasks list. Everything is derived from the scenario's Tasks and open attempts as the Runtime
 * derives it, so one story never tells two stories:
 * - a Task with an open attempt is In progress with an active position (never startable, so never
 *   in Next) and its dependencies done (a Task starts only then); its Session and attention items
 *   follow from the attempt;
 * - the progress counts are the Tasks list's (done, cancelled and on hold counted apart), and the
 *   Specification's wait step counts the same open Tasks;
 * - every agent result has its Session in Sessions, and the recent results agree with the Tasks'
 *   marks and the Specification's hand-off.
 * The scenarios over the fixture's Tasks (Single sign-on with a draft, a Task on hold, one that
 * cannot start) show the exceptional states; the ordinary-day ones bring their own Tasks without
 * any of those. Run with agent reads the Task's projection and the agent check when pressed: a
 * ready step whose agent has no model assigned, so the dialog asks for one and the start then stays
 * in flight ("Creating session…").
 */

const sessionIdOf = (index: number) => `0193a5f2-6a1b-7c3d-8e4f-${String(index).padStart(12, '0')}`;

/** When a Session was last active, for the Runtime's activity order. */
const activityOf = (session: WorkspaceSession) =>
  Date.parse(session.lastActivityAt ?? session.updatedAt ?? '') || 0;

/** Activity `minutes` before the story renders (the list shows relative times). */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

type StepRef = RecentResult['step'];

/** The Task workflow's steps ("Build and review"), named as its definition names them. */
const STEP = {
  design: { id: 'design', title: 'Design' },
  implement: { id: 'implement', title: 'Implementation' },
  review: { id: 'review', title: 'Review' },
} as const satisfies Record<string, StepRef>;

const STEP_TITLES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(STEP).map((step) => [step.id, step.title]),
);

let next = 0;
const work = (
  taskId: string,
  taskTitle: string,
  step: StepRef,
  state: ActiveWork['state'],
  minutes: number,
  attempt = 1,
): ActiveWork => ({
  taskId,
  taskTitle,
  step,
  attempt,
  state,
  needsOwner:
    state === 'waiting-for-owner' ||
    state === 'awaiting-confirmation' ||
    state === 'stopped' ||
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
  step: StepRef,
  minutes: number,
  attempt = 1,
): ActiveWork => ({
  taskId,
  taskTitle,
  step,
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
    work('T-02', 'Token exchange endpoint and session cookie', STEP.implement, 'working', 6, 2),
  button: () =>
    work('T-03', 'Sign-in button and provider redirect', STEP.implement, 'waiting-for-owner', 3),
  returnTo: () =>
    work('T-04', 'Return users to where they were', STEP.review, 'awaiting-confirmation', 18),
  audit: () => work('T-05', 'Audit log of sign-in events', STEP.implement, 'stopped', 52, 2),
  refresh: () => work('T-07', 'Rate-limit session refresh', STEP.implement, 'working', 14),
  unknown: () =>
    work('T-10', 'Remember the last tenant per browser', STEP.implement, 'outcome-unknown', 40),
  logout: () => work('T-08', 'Single logout across tabs', STEP.design, 'stopping', 31),
  claims: () =>
    work('T-09', 'Map identity provider groups to project roles', STEP.implement, 'working', 2),
  // Taken over from the agent (attempt 2), and one the owner started in person.
  takenOver: () => ownerWork('T-05', 'Audit log of sign-in events', STEP.implement, 8, 2),
  started: () => ownerWork('T-07', 'Rate-limit session refresh', STEP.implement, 25),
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
  step: STEP.implement,
  attempt: 1,
  at: minutesAgo(minutes),
  transition: { id: 'done', label: 'Ready for review', result: 'pass' },
  target: { kind: 'step', step: STEP.review },
  actor: AGENT,
  sessionId: sessionIdOf(90 + fields.sequence),
  hasFeedback: false,
  ...fields,
});

/** A Review that approved its Task: the run completed. */
const approval = (
  taskId: string,
  taskTitle: string,
  fields: Partial<RecentResult> & { readonly minutes: number; readonly sequence: number },
) =>
  result(taskId, taskTitle, {
    step: STEP.review,
    transition: { id: 'approve', label: 'Approved', result: 'pass' },
    target: { kind: 'terminal', outcome: 'completed' },
    ...fields,
  });

/** The approved breakdown: the Specification's hand-off to its wait step. */
const breakdownApproved = (): RecentResult => ({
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
});

/**
 * The results every scenario over the fixture's Tasks shares, newest first: the review that sent
 * T-02 back to Implementation (its Tasks-list mark says so), T-01's approval, and the approved
 * breakdown that is the Specification's hand-off to its wait step.
 */
const SHARED_RESULTS = (): RecentResult[] => [
  result('T-02', 'Token exchange endpoint and session cookie', {
    minutes: 60 * 3,
    sequence: 4,
    step: STEP.review,
    transition: { id: 'changes', label: 'Changes requested', result: 'fail', verdict: 'returns' },
    target: { kind: 'step', step: STEP.implement },
    hasFeedback: true,
  }),
  approval('T-01', 'Evaluate identity provider SDKs', { minutes: 60 * 20, sequence: 3 }),
  breakdownApproved(),
];

const RESULTS = {
  shared: SHARED_RESULTS,
  /** A person approved T-01 by hand, the newest result: named as the hand-off names them. */
  manual: () => {
    const [changes, approved, breakdown] = SHARED_RESULTS();

    return [
      { ...approved!, at: minutesAgo(35), actor: PERSON, sessionId: undefined },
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
  /**
   * An ordinary day of the ordinary-day Tasks, newest first: T-04's implementation went to review
   * (its Next row), T-03's design agreed by a person before its agent started, T-07's
   * implementation before its review, and the Tasks done since the breakdown.
   */
  ordinary: (): RecentResult[] =>
    [
      result(ORDINARY.returnTo.id, ORDINARY.returnTo.title, { minutes: 40, sequence: 4 }),
      result(ORDINARY.signIn.id, ORDINARY.signIn.title, {
        minutes: 70,
        sequence: 2,
        step: STEP.design,
        transition: { id: 'approved', label: 'Design approved', result: 'pass' },
        target: { kind: 'step', step: STEP.implement },
        actor: PERSON,
        sessionId: undefined,
      }),
      result(ORDINARY.limits.id, ORDINARY.limits.title, { minutes: 60 * 2, sequence: 7 }),
      approval(ORDINARY.token.id, ORDINARY.token.title, { minutes: 60 * 3, sequence: 8 }),
      approval(ORDINARY.sdks.id, ORDINARY.sdks.title, { minutes: 60 * 20, sequence: 9 }),
      breakdownApproved(),
    ].map(({ sessionId, ...rest }) => (sessionId ? { ...rest, sessionId } : rest)),
  automation: (): RecentResult[] => automationResults(),
  /** The review's return is the newest result: its row opens it when no finding was recorded. */
  automationBare: (): RecentResult[] => {
    const [first, returned, ...rest] = RESULTS.automationSentBack();

    return [{ ...returned!, at: minutesAgo(4) }, first!, ...rest];
  },
  automationSentBack: (): RecentResult[] => {
    const [first, ...rest] = automationResults();

    return [
      first!,
      result('T-05', 'Audit log of sign-in events', {
        minutes: 19,
        sequence: 15,
        attempt: 3,
        step: STEP.review,
        transition: {
          id: 'changes',
          label: 'Changes requested',
          result: 'fail',
          verdict: 'returns',
        },
        target: { kind: 'step', step: STEP.implement },
        hasFeedback: true,
      }),
      ...rest,
    ];
  },
  automationDone: (): RecentResult[] => [
    approval('T-09', 'Map identity provider groups to project roles', {
      minutes: 4,
      sequence: 18,
    }),
    ...automationResults().map((item, index) =>
      index === 0 ? { ...item, at: minutesAgo(60 * 2) } : item,
    ),
  ],
  automationStuck: (): RecentResult[] => [
    approval('T-08', 'Remember the last tenant per browser', { minutes: 4, sequence: 17 }),
    ...automationResults().map((item, index) =>
      index === 0 ? { ...item, at: minutesAgo(60 * 2) } : item,
    ),
  ],
  automationStart: (): RecentResult[] => [
    result('T-04', 'Return users to where they were', { minutes: 25, sequence: 4 }),
    result('T-07', 'Rate-limit session refresh', { minutes: 60 * 2, sequence: 7 }),
    ...automationResults().slice(2),
  ],
  /** The calm day's: T-07 has not started, so it has no result yet. */
  calm: (): RecentResult[] =>
    RESULTS.ordinary().filter(
      (item) => !(item.subject.kind === 'task' && item.subject.taskId === ORDINARY.limits.id),
    ),
} as const;

type GroupId =
  | 'needs-approval'
  | 'in-progress'
  | 'ready'
  | 'cannot-start'
  | 'waiting'
  | 'on-hold'
  | 'done'
  | 'cancelled';

/** The Runtime's default grouping, in its display order (as the control-center fixture's). */
const GROUPS: Readonly<
  Record<
    GroupId,
    {
      readonly name: string;
      readonly summary: 'row' | 'compact';
      readonly collapsed: boolean;
      readonly status: WorkspaceTask['status'];
    }
  >
> = {
  'needs-approval': {
    name: 'Needs approval',
    summary: 'row',
    collapsed: false,
    status: { id: 'draft', label: 'Draft', lifecycle: 'pending' },
  },
  'in-progress': {
    name: 'In progress',
    summary: 'row',
    collapsed: false,
    status: { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' },
  },
  ready: {
    name: 'Ready to start',
    summary: 'row',
    collapsed: false,
    status: { id: 'ready', label: 'Ready', lifecycle: 'pending' },
  },
  'cannot-start': {
    name: 'Cannot start',
    summary: 'row',
    collapsed: false,
    status: { id: 'blocked', label: 'Cannot start', lifecycle: 'blocked' },
  },
  waiting: {
    name: 'Waiting',
    summary: 'row',
    collapsed: false,
    status: { id: 'waiting', label: 'Waiting', lifecycle: 'pending' },
  },
  'on-hold': {
    name: 'On hold',
    summary: 'row',
    collapsed: false,
    status: { id: 'on-hold', label: 'On hold', lifecycle: 'blocked' },
  },
  done: {
    name: 'Done',
    summary: 'compact',
    collapsed: true,
    status: { id: 'completed', label: 'Completed', lifecycle: 'completed' },
  },
  cancelled: {
    name: 'Cancelled',
    summary: 'compact',
    collapsed: true,
    status: { id: 'cancelled', label: 'Cancelled', lifecycle: 'blocked' },
  },
};
const GROUP_ORDER = Object.keys(GROUPS) as GroupId[];

/**
 * A Task of a scenario's own (both reads): its group and, for a started Task between steps, the
 * step that is ready now (a continuation). A Task with an open attempt takes the attempt's step.
 */
interface ScenarioTask {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly group: GroupId;
  /** A started Task's ready step (In progress, startable: a continuation). */
  readonly readyStep?: string;
  readonly dependsOn?: readonly string[];
  /** Its review asked for changes. */
  readonly changesRequested?: boolean;
  /** Its next step has no agent executor (`human-step`). */
  readonly humanOnly?: boolean;
  /** What the Engine says about it, on its row. */
  readonly attention?: NonNullable<TaskListEntry['attention']>;
}

const EXTRA = {
  /** A continuation: its implementation went to review. */
  banner: {
    id: 'T-14',
    title: 'Session expiry warning banner',
    type: 'UI',
    group: 'in-progress',
    readyStep: 'review',
  },
  /** A fresh Task an agent may start. */
  signOut: {
    id: 'T-15',
    title: 'Sign out everywhere from account settings',
    type: 'Backend',
    group: 'ready',
  },
  /** A fresh Task whose first step only a person may do (no agent executor). */
  signOff: {
    id: 'T-16',
    title: 'Security sign-off of the token flow',
    type: 'Review',
    group: 'ready',
    humanOnly: true,
  },
} as const satisfies Record<string, ScenarioTask>;

/**
 * The ordinary-day Tasks of Single sign-on: two done, one an agent implements, one whose
 * implementation went to review (a continuation), one whose review result waits for confirmation,
 * one ready to start and one waiting for the Task being implemented. No draft, hold or blocker.
 */
const ORDINARY = {
  sdks: { id: 'T-01', title: 'Evaluate identity provider SDKs', type: 'Spike', group: 'done' },
  token: {
    id: 'T-02',
    title: 'Token exchange endpoint and session cookie',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-01'],
  },
  signIn: {
    id: 'T-03',
    title: 'Sign-in button and provider redirect',
    type: 'UI',
    group: 'in-progress',
    dependsOn: ['T-02'],
  },
  returnTo: {
    id: 'T-04',
    title: 'Return users to where they were',
    type: 'UI',
    group: 'in-progress',
    readyStep: 'review',
    dependsOn: ['T-02'],
  },
  audit: { id: 'T-05', title: 'Audit log of sign-in events', type: 'Backend', group: 'ready' },
  logout: {
    id: 'T-06',
    title: 'Single logout across tabs',
    type: 'Backend',
    group: 'waiting',
    dependsOn: ['T-03'],
  },
  limits: {
    id: 'T-07',
    title: 'Rate-limit session refresh',
    type: 'Backend',
    group: 'in-progress',
    dependsOn: ['T-02'],
  },
} as const satisfies Record<string, ScenarioTask>;

/** The calm day: no result waits for the owner (T-07 not started yet). */
const CALM_TASKS: readonly ScenarioTask[] = [
  ORDINARY.sdks,
  ORDINARY.token,
  ORDINARY.signIn,
  ORDINARY.returnTo,
  ORDINARY.audit,
  { ...ORDINARY.limits, group: 'ready' },
  ORDINARY.logout,
];
const ORDINARY_TASKS: readonly ScenarioTask[] = [
  ORDINARY.sdks,
  ORDINARY.token,
  ORDINARY.signIn,
  ORDINARY.returnTo,
  ORDINARY.audit,
  ORDINARY.logout,
  ORDINARY.limits,
];
/** Twelve Tasks across five groups: the ordinary day further into the Specification. */
const MANY_TASKS: readonly ScenarioTask[] = [
  ...ORDINARY_TASKS,
  {
    id: 'T-08',
    title: 'Remember the last tenant per browser',
    type: 'UI',
    group: 'ready',
    dependsOn: ['T-02'],
  },
  {
    id: 'T-09',
    title: 'Map identity provider groups to project roles',
    type: 'Backend',
    group: 'waiting',
    dependsOn: ['T-05'],
  },
  {
    id: 'T-10',
    title: 'Session expiry warning banner',
    type: 'UI',
    group: 'waiting',
    dependsOn: ['T-03', 'T-07'],
  },
  {
    id: 'T-11',
    title: 'Sign out everywhere from account settings',
    type: 'Backend',
    group: 'needs-approval',
    dependsOn: ['T-06'],
  },
  {
    id: 'T-12',
    title: 'Document the sign-in flow for support',
    type: 'Docs',
    group: 'done',
    dependsOn: ['T-01'],
  },
];

/** The ordinary day's open attempts: an agent implements T-03; T-07's review result waits. */
const ORDINARY_WORK = {
  signIn: () => work(ORDINARY.signIn.id, ORDINARY.signIn.title, STEP.implement, 'working', 6),
  limits: () =>
    work(ORDINARY.limits.id, ORDINARY.limits.title, STEP.review, 'awaiting-confirmation', 12),
};

/** Those that need the owner first, then the most recent activity: the Runtime's order. */
const ordered = (works: ActiveWork[]) =>
  [...works].sort(
    (a, b) =>
      Number(b.needsOwner) - Number(a.needsOwner) ||
      Date.parse(b.activityAt) - Date.parse(a.activityAt),
  );

interface ScenarioFacts {
  readonly works: () => ActiveWork[];
  readonly results?: keyof typeof RESULTS;
  /** Tasks the scenario adds to the fixture's (continuations, fresh starts). */
  readonly extra?: readonly ScenarioTask[];
  /**
   * The scenario's own Tasks instead of the fixture's, without its attention items and Sessions
   * (the ordinary-day scenarios).
   */
  readonly tasks?: readonly ScenarioTask[];
  /** No Tasks at all: the Specification at an ordinary step before its breakdown (accepted shot 17-no-tasks). */
  readonly noTasks?: boolean;
  /** Every workspace read after the first fails with it (Refresh then says the data is stale). */
  readonly failsAfterFirst?: Error;
  /** Workspace sections the Runtime could not read (or the viewer may not), the rest as usual. */
  readonly sections?: Partial<Record<'tasks' | 'sessions', UnreadSection>>;
  /**
   * The working agent holds the checkout (`checkoutHold: agent-working`), so no other agent can
   * start in it: Next's Run with agent waits.
   */
  readonly startHeld?: boolean;
  /** The agent of T-03 may still work: it holds the checkout. */
  readonly unknownHeld?: boolean;
  /** Attention items of the scenario's own. */
  readonly attention?: readonly WorkspaceAttention[];
}

/** A workspace section that is not `available`, as the Runtime answers it. */
type UnreadSection =
  { state: 'forbidden' } | { state: 'unavailable'; reason: 'source_unavailable' };
const UNREADABLE: UnreadSection = { state: 'unavailable', reason: 'source_unavailable' };
const FORBIDDEN: UnreadSection = { state: 'forbidden' };

/*
 * Automation (#381): twelve Tasks; six of them chosen (T-03, T-04, T-05, T-07, T-08, T-09).
 */
const AUTOMATION_BLOCKED: ScenarioTask = {
  id: 'T-13',
  title: 'Rotate the client secret without signing anyone out',
  type: 'Backend',
  group: 'cannot-start',
};
const automationTasks = (
  groups: Readonly<Record<string, Partial<ScenarioTask> & { readonly group: GroupId }>>,
  extra: readonly ScenarioTask[] = [],
): readonly ScenarioTask[] =>
  [...MANY_TASKS, ...extra].map((task) => {
    const { readyStep: _step, ...rest } = task;

    return groups[task.id] ? { ...rest, ...groups[task.id] } : task;
  });
const DONE = { group: 'done' } as const;
const READY = { group: 'ready' } as const;
const AUTOMATION_RUNNING = automationTasks({ 'T-04': DONE, 'T-07': DONE });
const automationResults = (): RecentResult[] => [
  approval('T-04', 'Return users to where they were', { minutes: 7, sequence: 14 }),
  approval('T-07', 'Rate-limit session refresh', { minutes: 48, sequence: 13 }),
  approval('T-02', 'Token exchange endpoint and session cookie', { minutes: 60 * 5, sequence: 8 }),
  approval('T-01', 'Evaluate identity provider SDKs', { minutes: 60 * 20, sequence: 9 }),
  breakdownApproved(),
];
/** The Session of the attempt that holds the checkout. */
const HOLDING_SESSION = sessionIdOf(60);
const T03 = (state: ActiveWork['state'], minutes = 6) =>
  work('T-03', 'Sign-in button and provider redirect', STEP.implement, state, minutes);
const DECISION_ATTENTION: WorkspaceAttention = {
  id: 'decision-required',
  kind: 'specification',
  title: 'Where should users land when their saved page was deleted?',
  reason: 'Waits for your decision',
  code: 'decision-required',
  priority: 'high',
  actor: 'owner',
  action: 'open-decision',
  notes: [
    {
      noteId: 'd1000000-0000-4000-8000-000000000001',
      title: 'Where should users land when their saved page was deleted?',
    },
  ],
} as unknown as WorkspaceAttention;
const CONTEXT_ATTENTION: WorkspaceAttention = {
  id: 'task-attention.T-13',
  kind: 'task',
  title: 'Rotate the client secret without signing anyone out',
  targetId: 'T-13',
  priority: 'normal',
  reason: 'Cannot start: its context entry requirements.md › Rate limits no longer exists',
  code: 'context-unresolved',
  actor: 'owner',
  action: 'edit-context',
};
/** Sent back 3 times; `findings`: those still open after a reported fix, none when the reviews recorded none. */
const returnedAttention = (findings: readonly string[]): WorkspaceAttention => ({
  id: 'task-findings.T-05',
  kind: 'task',
  title: 'Audit log of sign-in events',
  targetId: 'T-05',
  priority: 'normal',
  reason: 'The work was sent back 3 times.',
  findingSignals: [
    { kind: 'returned-repeatedly', step: 'review', findings: [...findings], rounds: 3 },
  ],
  code: 'findings-repeat',
  // Where the Task stands, as its row on the Tasks page says.
  stepTitle: 'Implementation',
  actor: 'owner',
  action: findings.length > 0 ? 'review-findings' : 'view-result',
  secondaryAction: 'return-to-step',
});
const returnedTasks = (findings: readonly string[]) => {
  const { reason, findingSignals, stepTitle, action, secondaryAction } =
    returnedAttention(findings);

  return automationTasks({
    'T-04': DONE,
    'T-07': DONE,
    'T-05': {
      group: 'in-progress',
      readyStep: 'implement',
      changesRequested: true,
      attention: {
        subject: { kind: 'task', specId: SPEC, taskId: 'T-05' },
        reason: 'findings-repeat',
        actor: 'owner',
        message: reason,
        findingSignals,
        stepTitle,
        action,
        secondaryAction,
      } as NonNullable<TaskListEntry['attention']>,
    },
  });
};

const AUTOMATION_SCENARIOS = {
  automationOff: {
    works: () => [T03('working')],
    tasks: automationTasks({ 'T-07': { group: 'in-progress', readyStep: 'review' } }, [
      AUTOMATION_BLOCKED,
    ]),
    results: 'automationStart',
    attention: [CONTEXT_ATTENTION],
  },
  automationOffIdle: {
    works: () => [],
    tasks: automationTasks({
      'T-07': { group: 'in-progress', readyStep: 'review' },
      'T-03': READY,
    }),
    results: 'automationStart',
  },
  automationOffDecision: {
    works: () => [],
    tasks: automationTasks(
      { 'T-07': { group: 'in-progress', readyStep: 'review' }, 'T-03': READY },
      [AUTOMATION_BLOCKED],
    ),
    results: 'automationStart',
    attention: [DECISION_ATTENTION, CONTEXT_ATTENTION],
  },
  automationOn: {
    works: () => [T03('working')],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  /** The agent of T-03 ended its step and the next one is not started yet. */
  automationBetween: {
    works: () => [],
    tasks: automationTasks({
      'T-04': DONE,
      'T-07': DONE,
      'T-03': { group: 'in-progress', readyStep: 'review' },
    }),
    results: 'automation',
  },
  automationReview: {
    works: () => [work('T-03', 'Sign-in button and provider redirect', STEP.review, 'working', 0)],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  automationSecond: {
    works: () => [work('T-05', 'Audit log of sign-in events', STEP.implement, 'working', 0)],
    tasks: automationTasks({ 'T-03': DONE, 'T-04': DONE, 'T-07': DONE }),
    results: 'automation',
  },
  automationQuestion: {
    works: () => [T03('waiting-for-owner', 3)],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  automationDecision: {
    works: () => [T03('working')],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
    attention: [DECISION_ATTENTION],
  },
  automationReturned: {
    works: () => [T03('working')],
    tasks: returnedTasks(['F1', 'F2']),
    results: 'automationSentBack',
    attention: [returnedAttention(['F1', 'F2'])],
  },
  automationBare: {
    works: () => [T03('working')],
    tasks: returnedTasks([]),
    results: 'automationBare',
    attention: [returnedAttention([])],
  },
  automationFullest: {
    works: () => [
      work(
        'T-03',
        'Keep the identity provider session, the SpecFlow session cookie and the refresh token rotation consistent when a tenant administrator revokes access mid-request',
        STEP.implement,
        'working',
        6,
      ),
    ],
    tasks: [
      ...returnedTasks(['F1', 'F2']).map((task) =>
        task.id === 'T-03'
          ? {
              ...task,
              title:
                'Keep the identity provider session, the SpecFlow session cookie and the refresh token rotation consistent when a tenant administrator revokes access mid-request',
            }
          : task,
      ),
      AUTOMATION_BLOCKED,
    ],
    results: 'automationSentBack',
    attention: [DECISION_ATTENTION, returnedAttention(['F1', 'F2']), CONTEXT_ATTENTION],
  },
  automationLimit: {
    works: () => [{ ...T03('stopped', 12), stop: limitStop() }],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  automationAgentUnknown: {
    works: () => [{ ...T03('outcome-unknown', 12), sessionId: HOLDING_SESSION }],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
    unknownHeld: true,
  },
  automationUnrecorded: {
    works: () => [{ ...T03('outcome-unknown', 12), unrecorded: true }],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  automationLimitUnknown: {
    works: () => [
      { ...T03('stopped', 12), stop: { cause: 'provider-limit', limit: { kind: 'usage' } } },
    ],
    tasks: AUTOMATION_RUNNING,
    results: 'automation',
  },
  automationStuckSeveral: {
    works: () => [],
    tasks: automationTasks({
      'T-03': READY,
      'T-04': DONE,
      'T-05': READY,
      'T-07': DONE,
      'T-08': DONE,
    }),
    results: 'automationStuck',
  },
  automationIdle: {
    works: () => [],
    tasks: automationTasks({ 'T-04': DONE, 'T-07': DONE, 'T-03': READY }),
    results: 'automation',
  },
  automationDone: {
    works: () => [],
    tasks: automationTasks({
      'T-03': DONE,
      'T-04': DONE,
      'T-05': DONE,
      'T-07': DONE,
      'T-08': DONE,
      'T-09': DONE,
      'T-06': READY,
      'T-10': READY,
    }),
    results: 'automationDone',
  },
  automationStuck: {
    works: () => [],
    tasks: automationTasks({
      'T-03': READY,
      'T-04': DONE,
      'T-05': DONE,
      'T-07': DONE,
      'T-08': DONE,
      'T-09': READY,
    }),
    results: 'automationStuck',
  },
} satisfies Record<string, ScenarioFacts>;

export const SCENARIOS = {
  ...AUTOMATION_SCENARIOS,
  none: { works: () => [], extra: [EXTRA.signOff] },
  manual: { works: () => [W.token()], results: 'manual' },
  continuations: {
    works: () => [],
    results: 'continuations',
    extra: [EXTRA.banner, EXTRA.signOut],
  },
  stale: {
    works: () => [W.token(), W.button()],
    failsAfterFirst: new Error('The Runtime did not answer'),
  },
  worktreeGone: {
    works: () => [W.token(), W.button()],
    failsAfterFirst: new HttpClientError('unavailable', {
      kind: 'http',
      status: 503,
      data: { error: 'specification_source_unavailable', code: 'SPEC_WORKSPACE_UNAVAILABLE' },
    }),
  },
  noTasks: { works: () => [], noTasks: true, results: 'noTasks' },
  // Partial reads: the Sessions could not be read, the Tasks may not be read by this viewer.
  sessionsUnreadable: {
    works: () => [W.token(), W.button()],
    sections: { sessions: UNREADABLE },
  },
  tasksForbidden: { works: () => [], sections: { tasks: FORBIDDEN } },
  tasksUnreadable: { works: () => [], sections: { tasks: UNREADABLE } },
  one: { works: () => [W.token()] },
  parallel: { works: () => [W.token(), W.button(), W.returnTo()] },
  // Seven open attempts, six of them in progress: In progress overflows its four rows.
  overflow: {
    works: () => [
      W.token(),
      W.button(),
      work('T-04', 'Return users to where they were', STEP.review, 'working', 11),
      W.takenOver(),
      W.refresh(),
      W.logout(),
      W.claims(),
    ],
  },
  owner: { works: () => [W.takenOver(), W.button(), W.token(), W.started()] },
  interrupted: { works: () => [W.audit(), W.unknown(), W.token()] },
  // Why each interrupted agent stopped (#249): a usage limit with its reset, the owner's own Stop.
  stopCauses: {
    works: () => [
      { ...W.audit(), stop: limitStop() },
      {
        ...work('T-06', 'Session timeout warning', STEP.implement, 'stopped', 20),
        stop: { cause: 'owner-stopped' as const },
      },
      W.token(),
    ],
  },
  // An agent that ended its answer waits for the owner's reply, beside one the owner stopped.
  waitsForAnswer: {
    works: () => [
      { ...W.audit(), stop: { cause: 'no-result' as const } },
      {
        ...work('T-06', 'Session timeout warning', STEP.implement, 'stopped', 20),
        stop: { cause: 'owner-stopped' as const },
      },
      W.token(),
    ],
  },
  // Switch agent… (owner round 4): two Tasks Claude's usage limit stopped, which the Runtime holds
  // every start of Claude for, so also the one the owner stopped; Resume agent leads Codex's.
  stoppedSwitch: {
    works: () => [
      { ...W.audit(), stop: limitStop() },
      {
        ...work('T-06', 'Session timeout warning', STEP.implement, 'stopped', 20),
        stop: limitStop(),
      },
      {
        ...work('T-07', 'Remember me on trusted devices', STEP.implement, 'stopped', 35),
        actor: {
          provider: 'codex',
          providerTitle: 'Codex',
          model: 'gpt-6.3-astra',
          modelTitle: 'GPT-6.3-Astra',
        },
        stop: { cause: 'owner-stopped' as const },
      },
      {
        ...work('T-08', 'Audit log for sign-ins', STEP.implement, 'stopped', 50),
        stop: { cause: 'owner-stopped' as const },
      },
    ],
  },
  // A refused resume (ADR 0036, C1 PR 2) beside a stop at the usage limit and one the owner
  // stopped: the refused and the limited rows lead with Switch agent…, the owner's with Resume agent.
  stoppedRefused: {
    works: () => [
      {
        ...work('T-08', 'Audit log for sign-ins', STEP.implement, 'stopped', 8),
        actor: {
          provider: 'antigravity',
          providerTitle: 'Antigravity',
          model: 'agy-1',
          modelTitle: 'Gemini 1 Pro',
        },
        stop: resumeRefusedStop(),
      },
      { ...W.audit(), stop: limitStop() },
      {
        ...work('T-07', 'Remember me on trusted devices', STEP.implement, 'stopped', 35),
        actor: {
          provider: 'codex',
          providerTitle: 'Codex',
          model: 'gpt-6.3-astra',
          modelTitle: 'GPT-6.3-Astra',
        },
        stop: { cause: 'owner-stopped' as const },
      },
    ],
  },
  long: {
    works: () => [
      work(
        'T-11',
        'Keep the identity provider session, the SpecFlow session cookie and the refresh token rotation consistent when a tenant administrator revokes access mid-request',
        STEP.implement,
        'waiting-for-owner',
        1,
      ),
      work(
        'T-12',
        'Migrate legacy tenants from SAML assertions with custom attribute mappings to OIDC claims without forcing every user to sign in again',
        {
          id: 'security-review',
          title: 'Review the implementation against the security checklist',
        },
        'awaiting-confirmation',
        9,
        3,
      ),
      work(
        'T-13',
        'Support_identity_providers_that_return_extremely_long_unbroken_subject_identifiers_in_tokens',
        STEP.implement,
        'working',
        22,
      ),
    ],
  },
  /**
   * An ordinary day: an agent implements one Task, one result waits for confirmation, a
   * continuation and a fresh Task lead Next; nothing is blocked.
   */
  ordinaryDay: {
    works: () => [ORDINARY_WORK.signIn(), ORDINARY_WORK.limits()],
    tasks: ORDINARY_TASKS,
    results: 'ordinary',
  },
  /** A calm day: one agent works, Next offers a continuation and fresh Tasks, nothing needs you. */
  ordinaryDayCalm: {
    works: () => [ORDINARY_WORK.signIn()],
    tasks: CALM_TASKS,
    results: 'calm',
  },
  /** The calm day while the working agent holds the checkout: Next's agent starts wait. */
  ordinaryDayHeld: {
    works: () => [ORDINARY_WORK.signIn()],
    tasks: CALM_TASKS,
    results: 'calm',
    startHeld: true,
  },
  /** The ordinary day further on: twelve Tasks across five groups. */
  manyTasks: {
    works: () => [ORDINARY_WORK.signIn(), ORDINARY_WORK.limits()],
    tasks: MANY_TASKS,
    results: 'ordinary',
  },
  /**
   * Reported dogfood case (#286): 0/12 done, two Tasks waiting for Start and two waiting for
   * owner review, with zero agents running and no spinners.
   */
  reportedZeroDone: {
    works: () => [
      work('T-01', 'Install the provider SDKs', STEP.review, 'awaiting-confirmation', 12, 1),
      work('T-02', 'Token exchange endpoint', STEP.review, 'awaiting-confirmation', 6, 1),
    ],
    tasks: [
      { id: 'T-01', title: 'Install the provider SDKs', type: 'Backend', group: 'in-progress' },
      { id: 'T-02', title: 'Token exchange endpoint', type: 'Backend', group: 'in-progress' },
      {
        id: 'T-03',
        title: 'Sign-in route and callback',
        type: 'Backend',
        group: 'in-progress',
        readyStep: STEP.implement.id,
      },
      {
        id: 'T-04',
        title: 'Return users to where they were',
        type: 'UI',
        group: 'in-progress',
        readyStep: STEP.implement.id,
      },
      {
        id: 'T-05',
        title: 'Audit log for sign-ins',
        type: 'Backend',
        group: 'waiting',
        dependsOn: ['T-01'],
      },
      {
        id: 'T-06',
        title: 'Sign-out route',
        type: 'Backend',
        group: 'waiting',
        dependsOn: ['T-02'],
      },
      {
        id: 'T-07',
        title: 'Rate limits on token exchange',
        type: 'Backend',
        group: 'waiting',
        dependsOn: ['T-02'],
      },
      {
        id: 'T-08',
        title: 'Remember the last tenant per browser',
        type: 'UI',
        group: 'waiting',
        dependsOn: ['T-03'],
      },
      {
        id: 'T-09',
        title: 'Map identity provider groups to project roles',
        type: 'Backend',
        group: 'waiting',
        dependsOn: ['T-03'],
      },
      {
        id: 'T-10',
        title: 'Session expiry warning banner',
        type: 'UI',
        group: 'waiting',
        dependsOn: ['T-04'],
      },
      {
        id: 'T-11',
        title: 'Sign out everywhere from account settings',
        type: 'UI',
        group: 'waiting',
        dependsOn: ['T-06'],
      },
      {
        id: 'T-12',
        title: 'Provider discovery metadata cache',
        type: 'Backend',
        group: 'waiting',
        dependsOn: ['T-07'],
      },
    ],
  },
} satisfies Record<string, ScenarioFacts>;

export type Scenario = keyof typeof SCENARIOS;
const facts = (scenario: Scenario): ScenarioFacts => SCENARIOS[scenario];

interface Group<T> {
  readonly id: string;
  readonly name: string;
  readonly summary: 'row' | 'compact';
  readonly collapsed: boolean;
  readonly tasks: readonly T[];
}

type ListGroup = Group<TaskListEntry>;
type WorkspaceGroup = Group<WorkspaceTask>;

const orderOf = (id: string) => {
  const index = GROUP_ORDER.indexOf(id as GroupId);

  return index < 0 ? GROUP_ORDER.length : index;
};

/**
 * The groups with the Tasks that have an open attempt moved to In progress (patched as the Runtime
 * reads them then) and the scenario's added Tasks in their groups, in the grouping's order; empty
 * groups dropped.
 */
function regroup<T extends { readonly id: string }>(
  groups: readonly Group<T>[],
  active: ReadonlySet<string>,
  patch: (task: T) => T,
  added: readonly { readonly group: GroupId; readonly task: T }[],
): Group<T>[] {
  const moved = groups.flatMap((group) => group.tasks.filter((task) => active.has(task.id)));
  let result: Group<T>[] = groups.map((group) => ({
    ...group,
    tasks: group.tasks.filter((task) => !active.has(task.id)).map(patch),
  }));
  const withGroup = (id: GroupId) =>
    result.some((group) => group.id === id)
      ? result
      : [
          ...result,
          {
            id,
            name: GROUPS[id].name,
            summary: GROUPS[id].summary,
            collapsed: GROUPS[id].collapsed,
            tasks: [],
          },
        ];
  if (moved.length > 0) {
    result = withGroup('in-progress').map((group) =>
      group.id === 'in-progress'
        ? { ...group, tasks: [...moved.map(patch), ...group.tasks] }
        : group,
    );
  }

  for (const { group: id, task } of added) {
    result = withGroup(id).map((group) =>
      group.id === id ? { ...group, tasks: [...group.tasks, task] } : group,
    );
  }

  return result
    .filter((group) => group.tasks.length > 0)
    .sort((a, b) => orderOf(a.id) - orderOf(b.id));
}

const activeOf = (works: readonly ActiveWork[]) => new Set(works.map((entry) => entry.taskId));

/**
 * A scenario Task as the Tasks list reads it: a Task waits for its dependencies that are not done
 * yet; a started one between steps is a ready continuation.
 */
function defaultNextExecutionOf(
  stepId: string,
  stepTitle: string,
  reuseImplement: boolean,
  humanOnly: boolean,
): NonNullable<Extract<TaskListEntry, { facts: unknown }>['nextExecution']> {
  return {
    step: { id: stepId, title: stepTitle, kind: 'work', purpose: 'Story step' },
    human: true,
    agent: humanOnly
      ? { kind: 'unavailable', reason: 'not-an-executor' }
      : {
          kind: 'available',
          launch: {
            archetype: stepId === 'review' ? 'reviewer' : 'implementer',
            provider: 'claude',
            model: 'claude-sonnet',
            effort: 'high',
          },
          session: reuseImplement
            ? {
                preferred: { kind: 'reuse', sessionId: sessionIdOf(70) },
                canStartFresh: true,
                canReuseCurrent: false,
                reuse: [
                  {
                    sessionId: sessionIdOf(70),
                    source: 'earlier',
                    origin: {
                      step: 'design',
                      stepTitle: 'Design',
                      attempt: 1,
                      at: '2026-12-23T10:00:00.000Z',
                    },
                    available: true,
                    launch: {
                      archetype: 'implementer',
                      provider: 'claude',
                      model: 'claude-sonnet',
                      effort: 'high',
                    },
                  },
                ],
              }
            : {
                preferred: { kind: 'fresh' },
                canStartFresh: true,
                canReuseCurrent: false,
                reuse: [],
              },
        },
  };
}

function listEntryOf(task: ScenarioTask, done: ReadonlySet<string>): TaskListEntry {
  const waitingFor = (task.dependsOn ?? []).filter((id) => !done.has(id));
  const waiting = task.group === 'waiting' && waitingFor.length > 0;

  const startable = task.group === 'ready' || (task.group === 'in-progress' && !!task.readyStep);
  const nextStepId = task.readyStep ?? 'implement';
  const nextStepTitle =
    nextStepId === 'review' ? 'Review' : nextStepId === 'design' ? 'Design' : 'Implementation';
  const reuseImplement = startable && task.readyStep === 'implement' && !task.humanOnly;
  const nextExecution = startable
    ? defaultNextExecutionOf(nextStepId, nextStepTitle, reuseImplement, task.humanOnly === true)
    : undefined;

  return {
    id: task.id,
    title: task.title,
    type: { id: task.type.toLowerCase(), title: task.type },
    dependsOn: [...(task.dependsOn ?? [])],
    status: GROUPS[task.group].status,
    ...(task.attention ? { attention: task.attention } : {}),
    facts: {
      preparation: task.group === 'needs-approval' ? 'draft' : 'ready',
      escalated: false,
      position:
        task.group === 'done'
          ? { state: 'terminal', outcome: 'completed' }
          : task.readyStep
            ? { state: 'ready', step: task.readyStep }
            : { state: 'not-started' },
      startable,
      startBlockers:
        task.group === 'needs-approval'
          ? [{ kind: 'status', status: 'draft' }]
          : waiting
            ? [{ kind: 'dependencies', waitingFor, unsatisfiable: [] }]
            : [],
      ...(waiting ? { dependencyWait: { waitingFor, unsatisfiable: [] } } : {}),
      definitionChanged: false,
      ...(task.humanOnly
        ? {
            attention: {
              subject: { kind: 'task', specId: SPEC, taskId: task.id },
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
    ...(nextExecution ? { nextExecution } : {}),
    ...(task.changesRequested ? { changesRequested: true } : {}),
  };
}

function workspaceTaskOf(task: ScenarioTask): WorkspaceTask {
  return {
    id: task.id,
    title: task.title,
    status: GROUPS[task.group].status,
    type: { id: task.type.toLowerCase(), title: task.type },
    dependsOn: [...(task.dependsOn ?? [])],
  };
}

const doneOf = (tasks: readonly ScenarioTask[]) =>
  new Set(tasks.filter((task) => task.group === 'done').map((task) => task.id));

/** The scenario's own Tasks in their groups, as one of the reads renders a Task. */
function groupsOf<T>(tasks: readonly ScenarioTask[], render: (task: ScenarioTask) => T) {
  return GROUP_ORDER.flatMap((id): Group<T>[] => {
    const members = tasks.filter((task) => task.group === id);

    return members.length > 0
      ? [
          {
            id,
            name: GROUPS[id].name,
            summary: GROUPS[id].summary,
            collapsed: GROUPS[id].collapsed,
            tasks: members.map(render),
          },
        ]
      : [];
  });
}

/**
 * The Tasks an open attempt names that neither the fixture nor the scenario has: added to In
 * progress under the attempt's title, so every NOW row has its Task in the list.
 */
function workTasksOf(scenario: Scenario, known: ReadonlySet<string>): ScenarioTask[] {
  return facts(scenario)
    .works()
    .filter((entry) => !known.has(entry.taskId))
    .map((entry) => ({
      id: entry.taskId,
      title: entry.taskTitle,
      type: 'Backend',
      group: 'in-progress',
    }));
}

/** The fixture's Tasks list read, or the scenario's own Tasks as that read. */
function baseListOf(scenario: Scenario): TaskListResponse {
  const own = facts(scenario).tasks;
  const list = controlCenterTaskList('waiting');
  if (!own) {
    return list;
  }

  const done = doneOf(own);

  return {
    ...list,
    groups: groupsOf(own, (task) => listEntryOf(task, done)) as TaskListResponse['groups'],
    attention: [],
  };
}

/** The Tasks the scenario adds to the base read: its extra ones and those its attempts name. */
function addedOf(scenario: Scenario, base: TaskListResponse): readonly ScenarioTask[] {
  const extra = facts(scenario).extra ?? [];
  const known = new Set([
    ...base.groups.flatMap((group) => group.tasks.map((task) => task.id)),
    ...extra.map((task) => task.id),
  ]);

  return [...extra, ...workTasksOf(scenario, known)];
}

/** The progress over the Tasks list's groups, as the Engine counts it (`TaskProgress`). */
function progressOf(
  groups: readonly { readonly id: string; readonly tasks: readonly unknown[] }[],
) {
  const count = (id: GroupId) => groups.find((group) => group.id === id)?.tasks.length ?? 0;
  const all = groups.reduce((sum, group) => sum + group.tasks.length, 0);

  return {
    completed: count('done'),
    total: all - count('cancelled'),
    cancelled: count('cancelled'),
    ended: 0,
    onHold: count('on-hold'),
  };
}

/** The whole Tasks list read: open attempts active (not startable), the scenario's Tasks added. */
function composedTaskList(scenario: Scenario): TaskListResponse {
  const counts = facts(scenario);
  const base = baseListOf(scenario);
  if (counts.noTasks) {
    return { ...base, groups: [], attention: [], progress: progressOf([]) };
  }

  const works = counts.works();
  const byTask = new Map(works.map((entry) => [entry.taskId, entry]));
  const patch = (task: TaskListEntry): TaskListEntry => {
    const open = byTask.get(task.id);
    if (!open || !('facts' in task)) {
      if ('facts' in task && task.facts.startable && !task.nextExecution) {
        const stepId =
          task.facts.position.state === 'ready' ? task.facts.position.step : 'implement';
        const stepTitle =
          stepId === 'review' ? 'Review' : stepId === 'design' ? 'Design' : 'Implementation';

        return {
          ...task,
          nextExecution: defaultNextExecutionOf(
            stepId,
            stepTitle,
            task.facts.position.state === 'ready' && stepId === 'implement',
            task.facts.attention?.reason === 'human-step',
          ),
        };
      }

      return task;
    }

    // A started Task's dependencies were done when it started; its open attempt is its position.
    const { attention: _attention, dependsOn: _dependsOn, ...entry } = task;
    const { dependencyWait: _wait, attention: _own, ...rest } = task.facts;

    return {
      ...entry,
      dependsOn: [],
      status: GROUPS['in-progress'].status,
      facts: {
        ...rest,
        preparation: 'ready',
        position: { state: 'active', step: open.step.id, attempt: open.attempt },
        startable: false,
        startBlockers: [],
      },
    };
  };

  const done = doneOf(counts.tasks ?? []);
  const added = addedOf(scenario, base).map((task) => ({
    group: task.group,
    task: patch(listEntryOf(task, done)),
  }));
  const groups = regroup(base.groups as readonly ListGroup[], activeOf(works), patch, added);

  return {
    ...base,
    groups: groups as unknown as TaskListResponse['groups'],
    // The fixture's attention items about the Tasks now active are gone with their old state.
    attention: base.attention.filter(
      (entry) => !(entry.subject.kind === 'task' && byTask.has(entry.subject.taskId)),
    ),
    progress: progressOf(groups),
  };
}

/** The Tasks page read of a query: one group (`?group=`) of the whole list, or all of it. */
function taskListOf(scenario: Scenario, query: TaskListQuery = {}): TaskListResponse {
  const list = composedTaskList(scenario);
  if (!query.group) {
    return list;
  }

  const groups = list.groups.filter((group) => group.id === query.group);
  const size = (of: typeof groups) => of.reduce((sum, group) => sum + group.tasks.length, 0);

  return {
    ...list,
    groups,
    filter: { group: query.group, matched: size(groups), total: size(list.groups) },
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

const sessionOf = (
  id: string,
  title: string,
  at: string,
  status: WorkspaceSession['status'],
  agentStep: NonNullable<WorkspaceSession['agentStep']>,
): WorkspaceSession => ({
  id,
  title,
  taskIds: agentStep.taskId ? [agentStep.taskId] : [],
  status,
  providerId: 'claude',
  providerTitle: 'Claude Code',
  modelId: 'claude-opus-5-5',
  modelTitle: 'Opus 5.5',
  updatedAt: at,
  lastActivityAt: at,
  agentStep,
});

/** The Session of each open agent attempt, in the state its attempt is in. */
function attemptSessionsOf(works: readonly ActiveWork[]): WorkspaceSession[] {
  return works
    .filter((entry) => entry.sessionId)
    .map((entry) =>
      sessionOf(
        entry.sessionId!,
        `${entry.taskTitle} · ${entry.step.title}`,
        entry.activityAt,
        entry.state === 'working'
          ? 'active'
          : entry.state === 'waiting-for-owner'
            ? 'attention'
            : 'quiet',
        {
          stepId: entry.step.id,
          stepTitle: entry.step.title,
          attempt: entry.attempt,
          taskId: entry.taskId,
          taskTitle: entry.taskTitle,
        },
      ),
    );
}

/** The Session of each agent result (Open session leads to it): quiet since the result. */
function resultSessionsOf(results: readonly RecentResult[]): WorkspaceSession[] {
  return results
    .filter((item) => item.sessionId)
    .map((item) =>
      sessionOf(
        item.sessionId!,
        item.subject.kind === 'task'
          ? `${item.subject.taskTitle} · ${item.step.title}`
          : item.step.title,
        item.at,
        'quiet',
        {
          stepId: item.step.id,
          stepTitle: item.step.title,
          attempt: item.attempt,
          ...(item.subject.kind === 'task'
            ? { taskId: item.subject.taskId, taskTitle: item.subject.taskTitle }
            : {}),
        },
      ),
    );
}

/**
 * The fixture's own Sessions a scenario keeps: all but its breakdown review (the results name that
 * one); before the breakdown only the Specification's draft; the ordinary days keep the draft.
 */
function keptSessions(counts: ScenarioFacts, items: readonly WorkspaceSession[]) {
  return items.filter((session) =>
    counts.noTasks || counts.tasks
      ? session.id === 'session-spec'
      : session.agentStep?.stepId !== 'review-breakdown',
  );
}

/** The open Tasks the Specification's wait step counts, of all its Tasks (the Engine's counts). */
function waitingProjection(list: TaskListResponse): WorkflowActionProjection {
  const projection = controlCenterProjection('waiting');
  if (projection.position.kind !== 'waiting') {
    return projection;
  }

  const tasks = list.groups.flatMap((group) =>
    group.tasks.map((task) => ({ id: task.id, group: group.id })),
  );
  const open = tasks.filter((task) => task.group !== 'done' && task.group !== 'cancelled');

  // The Task types the list's Tasks have, each on "Build and review": rows name a step by its title.
  const types = [
    ...new Map(
      list.groups
        .flatMap((group) => group.tasks)
        .flatMap((task) => ('type' in task ? [[task.type.id, task.type] as const] : [])),
    ).values(),
  ];

  return {
    ...projection,
    position: {
      ...projection.position,
      blockingTasks: { count: open.length, ids: open.map((task) => task.id) },
      totalTasks: tasks.length,
    },
    ...(projection.specification
      ? {
          specification: {
            ...projection.specification,
            taskTypes: types.map((type) => ({
              id: type.id,
              title: type.title,
              description: '',
              useWhen: '',
              workflow: { id: 'build', title: 'Build and review', steps: Object.values(STEP) },
            })),
          },
        }
      : {}),
  };
}

/** The fixture's workspace with this scenario's Tasks, works and the items the Runtime derives. */
async function composedWorkspaceOf(scenario: Scenario): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace('waiting');
  const counts = facts(scenario);
  const tasks = base.sections.tasks;
  if (tasks.state !== 'available') {
    return base;
  }

  const works = ordered(counts.works());
  const active = activeOf(works);
  const results = RESULTS[counts.results ?? 'shared']();
  const list = composedTaskList(scenario);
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
      case 'stopped':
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
  const kept = sessions.state === 'available' ? keptSessions(counts, sessions.data.items) : [];
  const keptIds = new Set(kept.map((session) => session.id));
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

    return { ...rest, dependsOn: [], status: GROUPS['in-progress'].status };
  };

  const own = counts.tasks;
  const baseGroups: readonly WorkspaceGroup[] = own
    ? groupsOf(own, workspaceTaskOf)
    : tasks.data.groups;
  const added = addedOf(scenario, baseListOf(scenario)).map((task) => ({
    group: task.group,
    task: active.has(task.id) ? patch(workspaceTaskOf(task)) : workspaceTaskOf(task),
  }));
  const groups = counts.noTasks ? [] : regroup(baseGroups, active, patch, added);
  const listGroups = list.groups as readonly ListGroup[];
  const baseAttention = own ? [] : tasks.data.attention;

  // The fixture's recommended Session is its breakdown review's, which the results name instead.
  const { recommendedSessionId: _recommended, ...workspace } = base;

  return {
    ...workspace,
    specification: {
      ...base.specification,
      preparationState: counts.noTasks
        ? 'empty'
        : groups.some((group) => group.id === 'needs-approval')
          ? 'preparing'
          : 'prepared',
    },
    sections: {
      ...base.sections,
      ...(sessions.state === 'available'
        ? {
            sessions: {
              ...sessions,
              data: {
                ...sessions.data,
                // The Runtime's order: the most recent activity first.
                items: [...attemptSessionsOf(works), ...resultSessionsOf(results), ...kept].sort(
                  (a, b) => activityOf(b) - activityOf(a),
                ),
                attention: [
                  ...sessionAttention,
                  ...sessions.data.attention.filter((entry) => keptIds.has(entry.targetId ?? '')),
                ],
              },
            },
          }
        : {}),
      tasks: {
        ...tasks,
        data: {
          ...tasks.data,
          activeWorks: works,
          recentResults: { items: results, hasMore: false },
          groups: groups as typeof tasks.data.groups,
          attention: counts.noTasks
            ? []
            : [
                ...taskAttention,
                ...baseAttention.filter((entry) => !(entry.targetId && active.has(entry.targetId))),
                ...(counts.attention ?? []),
              ],
          ...progressOf(listGroups),
          // As the Runtime builds it: a `row` group previews its first two Tasks, a `compact` one
          // is its count.
          overview: {
            rows: listGroups
              .filter((group) => group.summary === 'row')
              .map((group) => ({
                groupId: group.id,
                name: group.name,
                count: group.tasks.length,
                tasks: group.tasks.slice(0, 2),
                more: Math.max(0, group.tasks.length - 2),
              })),
            compact: listGroups
              .filter((group) => group.summary === 'compact')
              .map((group) => ({
                groupId: group.id,
                name: group.name,
                count: group.tasks.length,
              })),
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
              purpose: `Do the ${(STEP_TITLES[stepId] ?? stepId).toLowerCase()} work and record its result for the next step.`,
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

/**
 * The path before the breakdown, newest first: Requirements and Specification by the owner, the
 * Solution by the agent whose result Last completed shows.
 */
function noTasksHistory(): WorkflowHistory {
  const owner = {
    class: 'human' as const,
    details: { actorId: 'runtime:trusted-local', trust: 'local' as const },
  };
  const step = (
    sequence: number,
    id: string,
    title: string,
    hoursAgo: number,
    transitionLabel: string,
    next: { readonly id: string; readonly title: string },
  ) => ({
    kind: 'attempt' as const,
    sequence,
    step: id,
    stepTitle: title,
    attempt: 1,
    startedAt: minutesAgo(60 * (hoursAgo + 3)),
    endedAt: minutesAgo(60 * hoursAgo),
    actor: owner,
    outcome: { kind: 'transition' as const, transition: 'done', artifacts: [] },
    transitionLabel,
    transitionTarget: { kind: 'step' as const, step: next.id, stepTitle: next.title },
  });

  return {
    subject: { kind: 'specification', specId: SPEC },
    items: [
      {
        ...step(3, 'solution', 'Solution', 5, 'Solution ready for the breakdown', {
          id: 'breakdown',
          title: 'Break the solution down',
        }),
        actor: {
          class: 'agent',
          details: { provider: 'claude', model: 'Opus 5.5', archetype: 'architect' },
        },
      },
      step(2, 'specification', 'Specification', 24 * 2, 'Specified', {
        id: 'solution',
        title: 'Solution',
      }),
      step(1, 'requirements', 'Requirements', 24 * 27, 'Requirements agreed', {
        id: 'specification',
        title: 'Specification',
      }),
    ],
  };
}

/** The catalogue while the Runtime holds every start of Claude, whose limit stopped a Turn. */
function claudeStopped(): ProviderDescriptor[] {
  const until = limitStop().limit?.resetsAt;

  return managedProviders.map((provider) =>
    provider.providerId === 'claude'
      ? {
          ...provider,
          startHeld: { cause: 'provider-limit' as const, ...(until ? { until } : {}) },
        }
      : provider,
  );
}

/** The provider named no reset time. */
const withoutReset = (provider: ProviderDescriptor): ProviderDescriptor =>
  provider.startHeld ? { ...provider, startHeld: { cause: 'provider-limit' } } : provider;

/** The routed Overview of a scenario, its Runtime faked from the scenario's facts. */
export function SpecificationNowScreen({
  scenario,
  locale = 'en',
  projectionPending = false,
  projectionDelayMs,
  page = 'overview',
  path,
  extend,
}: {
  readonly scenario: Scenario;
  readonly locale?: AppLocale;
  readonly projectionPending?: boolean;
  readonly projectionDelayMs?: number;
  readonly page?: ControlCenterPage;
  readonly path?: string;
  /** Reads replaced on top of the scenario's. */
  readonly extend?: Partial<ControlCenterSource>;
}) {
  const source = useMemo<ControlCenterSource>(() => {
    const counts = facts(scenario);
    const list = taskListOf(scenario);
    let reads = 0;

    return {
      workspace: () => {
        reads += 1;

        return counts.failsAfterFirst && reads > 1
          ? Promise.reject(counts.failsAfterFirst)
          : workspaceOf(scenario);
      },
      projection: () => {
        if (projectionPending) {
          return new Promise(() => undefined);
        }

        const resolved = counts.noTasks
          ? noTasksProjection()
          : {
              ...waitingProjection(list),
              ...(counts.unknownHeld
                ? {
                    checkoutHold: {
                      kind: 'agent-outcome-unknown' as const,
                      subject: {
                        specId: SPEC,
                        taskId: 'T-03',
                        title: 'Sign-in button and provider redirect',
                      },
                      sessionId: HOLDING_SESSION,
                    },
                  }
                : {}),
              ...(counts.startHeld
                ? {
                    checkoutHold: {
                      kind: 'agent-working' as const,
                      subject: {
                        specId: SPEC,
                        taskId: ORDINARY.signIn.id,
                        title: ORDINARY.signIn.title,
                      },
                      sessionId: ORDINARY_WORK.signIn().sessionId ?? '',
                    },
                  }
                : {}),
            };

        return projectionDelayMs !== undefined
          ? new Promise<WorkflowActionProjection>((resolve) =>
              setTimeout(() => resolve(resolved), projectionDelayMs),
            )
          : resolved;
      },
      taskList: (query) =>
        counts.sections?.tasks
          ? failedTaskListRead(counts.sections.tasks)
          : taskListOf(scenario, query),
      history: () => (counts.noTasks ? noTasksHistory() : controlCenterHistory('waiting')),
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
      ...(scenario === 'stoppedSwitch' ||
      scenario === 'stoppedRefused' ||
      scenario === 'automationLimit'
        ? {
            providerLimits: () => Promise.resolve(providerLimitsScenario('claudeAtLimit')),
            providers: claudeStopped(),
          }
        : {}),
      ...(scenario === 'automationLimitUnknown'
        ? { providers: claudeStopped().map(withoutReset) }
        : {}),
      ...extend,
    };
  }, [scenario, projectionPending, projectionDelayMs, extend]);

  return <RoutedSpecificationApp source={source} page={page} path={path} locale={locale} />;
}

/** The reads the pages make of a scenario, for a test that goes from one to the next. */
export const scenarioReads = {
  workspace: workspaceOf,
  taskList: taskListOf,
  projection: (scenario: Scenario) => waitingProjection(taskListOf(scenario)),
};

/** The Tasks of a scenario with Tasks of its own, as automation's options need them. */
export function scenarioTasksOf(scenario: Scenario): readonly ScenarioTask[] {
  return facts(scenario).tasks ?? [];
}
