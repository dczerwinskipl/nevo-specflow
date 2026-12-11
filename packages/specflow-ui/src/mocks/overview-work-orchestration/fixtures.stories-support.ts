import type {
  ActiveWork,
  SpecificationWorkspaceResponse,
  WorkspaceSession,
  WorkspaceTask,
} from '@nevo/specflow-contracts/specs/workspace';
import type { TaskListEntry } from '@nevo/specflow-contracts/tasks';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { AgentNote, AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { createWorkspaceIntegrationApi } from '../../../test-support/specs/workspace/api';
import { withExits } from '../../features/tasks/execution/projections.stories-support';
import { openEntryOf } from '../../features/notes/page/noteEntries.stories-support';

/*
 * PRESENTATION MOCK ONLY (docs/ideas/specflow-ui/overview-work-orchestration.md).
 * One fixture of the dogfooded Specification "Persistence Rework and Transactional Consistency"
 * (nevo-1). Design v2: every story derives from ONE table per scenario (`worksOf`): the state of
 * each started or ready Task. Sessions, the Tasks list, NOW on both screens, Last completed and
 * the notes are computed from it, so the same fact (actor, model, time, Session) reads the same
 * everywhere. Agents: Claude Code · Opus 5.5 · high, and Codex · GPT-5.5 — the launch dialog
 * offers Opus 5.5 too.
 *
 * Shapes that exist in `@nevo/specflow-contracts` are typed by the contract (workspace read, Task
 * list entries, active works, workflow projection, notes). What the redesign needs and no contract
 * has yet is typed by a local `Gap*` interface and listed in design.md ("Contract gaps").
 */

export const SPEC_ID = 'nevo-1';
export const SPEC_TITLE = 'Persistence Rework and Transactional Consistency';
export const SPEC_TITLE_LONG =
  'Persistence Rework and Transactional Consistency across Workflow State, Documents, Session Associations and Agent Attempt Commits';
export const FOCUS_TASK = 'T-07';

/** Minutes before the story renders (relative times stay natural on any day). */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const HOUR = 60;
const DAY = 24 * HOUR;

export type SpecScenario =
  /** Return after inactivity: Waiting for tasks, T-07 in Review (yours), three Tasks ready. */
  | 'default'
  /** Several continuations: T-07 and T-08 wait for their Review, three fresh Tasks are ready. */
  | 'continuations'
  /** Files changed outside SpecFlow: agents can't start until they are committed. */
  | 'git-blocker'
  /** T-07 back at Implementation (attempt 2) after your Changes requested. */
  | 'after-feedback'
  /** The agent started from the launch dialog works on T-07, Implementation attempt 2. */
  | 'running'
  /** Before the breakdown: the Specification is at Review the solution, no Tasks exist. */
  | 'no-tasks'
  /** 100 Tasks. */
  | 'many'
  /** Long titles everywhere. */
  | 'long-names'
  /** The whole page is the last successful read (the refresh failed). */
  | 'stale'
  /** Only the Sessions read failed; everything else was read now. */
  | 'sessions-failed'
  /** The agent finished T-07's Implementation attempt 2: its result waits for your confirmation. */
  | 'confirm'
  /** The agent working on T-07 asks a question and waits for the answer. */
  | 'question'
  /** T-07's agent attempt was interrupted (the Runtime stopped). */
  | 'interrupted'
  /** T-07's agent Session ended without a result: the outcome is unknown. */
  | 'unknown'
  /** You asked the agent to stop; it is stopping. */
  | 'stopping'
  /** The agent escalated T-07: the Task is on hold until you decide. */
  | 'on-hold'
  /** Two items need you (a confirmation and a question) while another agent works. */
  | 'several'
  /** T-07 approved: the Task is done (terminal). */
  | 'terminal'
  /** T-07's agent works; the latest completed work is yours, done by hand on another Task (T-13). */
  | 'manual-other'
  /** The latest completed work is the Specification's own step (you approved the added tasks). */
  | 'spec-latest';

type Group = 'in-progress' | 'ready' | 'waiting' | 'done';

export interface MockTask {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly group: Group;
  readonly dependsOn: readonly string[];
  /** Open direct dependencies (`dependencyWait.waitingFor`). */
  readonly waitingFor?: readonly string[];
  /** The step a started Task is at (`TaskRunPosition`). */
  readonly position?: TaskListEntryFacts['position'];
  readonly escalated?: boolean;
}

type TaskListEntryFacts = Extract<TaskListEntry, { facts: unknown }>['facts'];

const BASE_TASKS: readonly MockTask[] = [
  {
    id: 'T-01',
    title: 'Inventory every persistence write path',
    type: 'Spike',
    group: 'done',
    dependsOn: [],
  },
  {
    id: 'T-02',
    title: 'Transaction boundary in the persistence port',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-01'],
  },
  {
    id: 'T-03',
    title: 'SQLite store with write-ahead log',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-02'],
  },
  {
    id: 'T-04',
    title: 'Migrate workflow state to the transactional store',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-03'],
  },
  {
    id: 'T-05',
    title: 'Migrate document metadata writes',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-03'],
  },
  {
    id: 'T-06',
    title: 'Crash-recovery replay on startup',
    type: 'Backend',
    group: 'done',
    dependsOn: ['T-04', 'T-05'],
  },
  {
    id: 'T-07',
    title: 'Outbox for session events after commit',
    type: 'Backend',
    group: 'ready',
    dependsOn: ['T-04'],
  },
  {
    id: 'T-08',
    title: 'Idempotent retries for agent attempt commits',
    type: 'Backend',
    group: 'ready',
    dependsOn: ['T-06'],
  },
  {
    id: 'T-09',
    title: 'Migrate the session association registry',
    type: 'Backend',
    group: 'waiting',
    dependsOn: ['T-07'],
    waitingFor: ['T-07'],
  },
  {
    id: 'T-10',
    title: 'Remove the legacy JSON file writers',
    type: 'Backend',
    group: 'waiting',
    dependsOn: ['T-08', 'T-09'],
    waitingFor: ['T-08', 'T-09'],
  },
  {
    id: 'T-11',
    title: 'Consistency checker command',
    type: 'CLI',
    group: 'waiting',
    dependsOn: ['T-10'],
    waitingFor: ['T-10'],
  },
  {
    id: 'T-12',
    title: 'Backup and restore of the store',
    type: 'Backend',
    group: 'ready',
    dependsOn: ['T-03'],
  },
  {
    id: 'T-13',
    title: 'Performance budget for workspace reads',
    type: 'Backend',
    group: 'ready',
    dependsOn: ['T-06'],
  },
  {
    id: 'T-14',
    title: 'Concurrency tests for parallel writers',
    type: 'Test',
    group: 'ready',
    dependsOn: ['T-03'],
  },
  {
    id: 'T-15',
    title: 'Upgrade path for existing projects',
    type: 'Backend',
    group: 'waiting',
    dependsOn: ['T-11', 'T-12'],
    waitingFor: ['T-11', 'T-12'],
  },
  {
    id: 'T-16',
    title: 'Documentation and decision record update',
    type: 'Docs',
    group: 'waiting',
    dependsOn: ['T-15'],
    waitingFor: ['T-15'],
  },
];

const LONG_TITLES: Record<string, string> = {
  'T-07':
    'Transactional outbox for session lifecycle events published only after the store commit succeeds, including replay after a crash between commit and publish',
  'T-08':
    'Idempotent retries for agent attempt commits when the Git index lock is held by another process on Windows',
};

/* ---------------------------------------------------------------------------------------------- */
/* The one table: what each started or ready Task is doing (per scenario)                           */
/* ---------------------------------------------------------------------------------------------- */

export const CLAUDE = {
  provider: 'claude',
  providerTitle: 'Claude Code',
  model: 'claude-opus-5-5',
  modelTitle: 'Opus 5.5',
  effort: 'high',
} as const;
export const CODEX = {
  provider: 'codex',
  providerTitle: 'Codex',
  model: 'gpt-5.5',
  modelTitle: 'GPT-5.5',
} as const;
type Agent = typeof CLAUDE | typeof CODEX;
export const agentLabel = (agent: Agent) => `${agent.providerTitle} · ${agent.modelTitle}`;

export const SESSION = {
  t07Impl: 'b1f0c2d3-0007-4a00-8000-000000000071',
  t07Impl2: 'b1f0c2d3-0007-4a00-8000-000000000072',
  t08Impl: 'b1f0c2d3-0008-4a00-8000-000000000081',
  t13Impl: 'b1f0c2d3-0013-4a00-8000-000000000131',
  adhocJson: 'b1f0c2d3-0000-4a00-8000-0000000000a1',
  t06Impl: 'b1f0c2d3-0006-4a00-8000-000000000061',
  t06Review: 'b1f0c2d3-0006-4a00-8000-000000000062',
  adhocOrder: 'b1f0c2d3-0000-4a00-8000-0000000000a2',
  breakdown: 'b1f0c2d3-0000-4a00-8000-0000000000b1',
  solution: 'b1f0c2d3-0000-4a00-8000-0000000000c1',
  specification: 'b1f0c2d3-0000-4a00-8000-0000000000c0',
} as const;

/**
 * GAP (Engine/Runtime): one row of work per started or ready Task, with the state the redesign
 * groups by and the one command it offers. Today `activeWorks` carries the state of open attempts
 * (not ready Tasks, not command availability); readiness and the agent option live per Task.
 */
export type WorkState =
  | 'owner-working'
  | 'agent-working'
  | 'stopping'
  | 'confirm'
  | 'question'
  | 'interrupted'
  | 'unknown'
  | 'on-hold'
  | 'ready'
  | 'ready-after-feedback'
  | 'ready-for-review'
  | 'done';

export interface GapWork {
  readonly taskId: string;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly state: WorkState;
  /** When the state began (started, finished, asked, stopped…). */
  readonly at: string;
  readonly agent?: Agent;
  readonly sessionId?: string;
  /** One sentence the state needs (the question, the reason, the result). */
  readonly detail?: string;
}

export type WorkGroup = 'needs-you' | 'in-progress' | 'next' | 'done';

export const groupOfState = (state: WorkState): WorkGroup =>
  state === 'confirm' ||
  state === 'question' ||
  state === 'interrupted' ||
  state === 'unknown' ||
  state === 'on-hold'
    ? 'needs-you'
    : state === 'owner-working' || state === 'agent-working' || state === 'stopping'
      ? 'in-progress'
      : state === 'done'
        ? 'done'
        : 'next';

const IMPL = { id: 'implement', title: 'Implementation' } as const;
const REVIEW = { id: 'review', title: 'Review' } as const;

const fresh = (taskId: string): GapWork => ({
  taskId,
  step: IMPL,
  attempt: 1,
  state: 'ready',
  at: ago(5 * DAY),
});
const FRESH = [fresh('T-08'), fresh('T-12'), fresh('T-13'), fresh('T-14')];
const REVIEWING: GapWork = {
  taskId: 'T-07',
  step: REVIEW,
  attempt: 1,
  state: 'owner-working',
  at: ago(20 * HOUR),
};
const t07Attempt2 = (state: WorkState, minutes: number, extra: Partial<GapWork> = {}): GapWork => ({
  taskId: 'T-07',
  step: IMPL,
  attempt: 2,
  state,
  at: ago(minutes),
  agent: CLAUDE,
  sessionId: SESSION.t07Impl2,
  ...extra,
});

export const QUESTION =
  'Should the outbox keep the events of archived Sessions, or drop them at archive time?';

export function worksOf(scenario: SpecScenario): readonly GapWork[] {
  switch (scenario) {
    case 'no-tasks':
      return [];
    case 'continuations':
      return [
        { taskId: 'T-07', step: REVIEW, attempt: 1, state: 'ready-for-review', at: ago(22 * HOUR) },
        { taskId: 'T-08', step: REVIEW, attempt: 1, state: 'ready-for-review', at: ago(5 * HOUR) },
        fresh('T-12'),
        fresh('T-13'),
        fresh('T-14'),
      ];
    case 'after-feedback':
      return [
        { taskId: 'T-07', step: IMPL, attempt: 2, state: 'ready-after-feedback', at: ago(4) },
        ...FRESH,
      ];
    case 'running':
      return [t07Attempt2('agent-working', 3), ...FRESH];
    case 'stopping':
      return [t07Attempt2('stopping', 1), ...FRESH];
    case 'confirm':
      return [
        t07Attempt2('confirm', 25, {
          detail: 'Ready for review · Outbox written in the store transaction; crash test added.',
        }),
        ...FRESH,
      ];
    case 'question':
      return [t07Attempt2('question', 12, { detail: QUESTION }), ...FRESH];
    case 'interrupted':
      return [
        t07Attempt2('interrupted', 40, {
          detail:
            'The agent stopped without proposing a result. Resume agent lets it go on in the same session; Take over to finish the step yourself.',
        }),
        ...FRESH,
      ];
    case 'unknown':
      return [
        t07Attempt2('unknown', 35, {
          detail:
            'SpecFlow can’t tell whether the agent is still working, so nothing can be saved in this checkout until that is known. Check outcome asks again; if it still can’t tell, end the agent’s process on the machine running SpecFlow.',
        }),
        ...FRESH,
      ];
    case 'on-hold':
      return [
        t07Attempt2('on-hold', 50, {
          detail: 'On hold by its escalation: the outbox needs a column that T-09 owns.',
        }),
        ...FRESH,
      ];
    case 'several':
      return [
        t07Attempt2('confirm', 25, {
          detail: 'Ready for review · Outbox written in the store transaction; crash test added.',
        }),
        {
          taskId: 'T-08',
          step: IMPL,
          attempt: 1,
          state: 'question',
          at: ago(12),
          agent: CLAUDE,
          sessionId: SESSION.t08Impl,
          detail: 'Retry on a held index lock: back off up to 30 s, or fail at once?',
        },
        {
          taskId: 'T-13',
          step: IMPL,
          attempt: 1,
          state: 'agent-working',
          at: ago(6),
          agent: CODEX,
          sessionId: SESSION.t13Impl,
        },
        fresh('T-12'),
        fresh('T-14'),
      ];
    case 'terminal':
      return [{ taskId: 'T-07', step: REVIEW, attempt: 2, state: 'done', at: ago(2) }, ...FRESH];
    case 'manual-other':
      return [
        t07Attempt2('agent-working', 3),
        { taskId: 'T-13', step: REVIEW, attempt: 1, state: 'ready-for-review', at: ago(5) },
        fresh('T-08'),
        fresh('T-12'),
        fresh('T-14'),
      ];
    default:
      return [REVIEWING, ...FRESH];
  }
}

export function workOf(scenario: SpecScenario, taskId: string): GapWork | undefined {
  return worksOf(scenario).find((work) => work.taskId === taskId);
}

/* ---------------------------------------------------------------------------------------------- */
/* Tasks (derived)                                                                                  */
/* ---------------------------------------------------------------------------------------------- */

function positionOf(work: GapWork): TaskListEntryFacts['position'] {
  const group = groupOfState(work.state);
  if (group === 'next') {
    return work.state === 'ready'
      ? { state: 'not-started' }
      : { state: 'ready', step: work.step.id };
  }

  return { state: 'active', step: work.step.id, attempt: work.attempt };
}

function tasksOf(scenario: SpecScenario): readonly MockTask[] {
  if (scenario === 'no-tasks') {
    return [];
  }

  const works = worksOf(scenario);
  const base = BASE_TASKS.map((task) => {
    const title = scenario === 'long-names' ? (LONG_TITLES[task.id] ?? task.title) : task.title;
    const work = works.find((candidate) => candidate.taskId === task.id);
    if (!work) {
      return { ...task, title };
    }

    if (work.state === 'done') {
      return { ...task, title, group: 'done' as const };
    }

    const started = work.state !== 'ready';

    return {
      ...task,
      title,
      group: started ? ('in-progress' as const) : ('ready' as const),
      waitingFor: [],
      ...(started ? { position: positionOf(work) } : {}),
      ...(work.state === 'on-hold' ? { escalated: true } : {}),
    };
  });
  if (scenario !== 'many') {
    return base;
  }

  const extra: MockTask[] = Array.from({ length: 84 }, (_, index) => {
    const n = index + 17;
    const id = `T-${String(n).padStart(3, '0')}`;

    return {
      id,
      title: `Migrate repository adapter ${n - 16} of the persistence rework`,
      type: 'Backend',
      group: n % 9 === 0 ? 'done' : 'waiting',
      dependsOn: ['T-10'],
      ...(n % 9 === 0 ? {} : { waitingFor: ['T-10'] }),
    };
  });

  return [...base, ...extra];
}

const STATUS = {
  'in-progress': { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' },
  ready: { id: 'ready', label: 'Ready', lifecycle: 'pending' },
  waiting: { id: 'waiting', label: 'Waiting', lifecycle: 'pending' },
  done: { id: 'completed', label: 'Completed', lifecycle: 'completed' },
} as const satisfies Record<Group, WorkspaceTask['status']>;

export const GROUPS: Readonly<Record<Group, { name: string; summary: 'row' | 'compact' }>> = {
  'in-progress': { name: 'In progress', summary: 'row' },
  ready: { name: 'Ready to start', summary: 'row' },
  waiting: { name: 'Waiting', summary: 'row' },
  done: { name: 'Done', summary: 'compact' },
};
const GROUP_ORDER: readonly Group[] = ['in-progress', 'ready', 'waiting', 'done'];

/** A Task as the Runtime's Tasks page and Overview preview row (`TaskListEntry`). */
export function taskEntryOf(task: MockTask): TaskListEntry {
  return {
    id: task.id,
    title: task.title,
    type: { id: task.type.toLowerCase(), title: task.type },
    dependsOn: [...task.dependsOn],
    status: STATUS[task.group],
    facts: {
      preparation: 'ready',
      escalated: task.escalated ?? false,
      position:
        task.group === 'done'
          ? { state: 'terminal', outcome: 'completed' }
          : (task.position ?? { state: 'not-started' }),
      startable: task.group === 'ready',
      startBlockers: [],
      ...(task.waitingFor && task.waitingFor.length > 0
        ? { dependencyWait: { waitingFor: [...task.waitingFor], unsatisfiable: [] } }
        : {}),
      definitionChanged: false,
    },
  };
}

export interface MockTaskGroup {
  readonly id: Group;
  readonly name: string;
  readonly summary: 'row' | 'compact';
  readonly entries: readonly TaskListEntry[];
}

export function taskGroupsOf(scenario: SpecScenario): readonly MockTaskGroup[] {
  const tasks = tasksOf(scenario);

  return GROUP_ORDER.flatMap((id) => {
    const members = tasks.filter((task) => task.group === id);

    return members.length > 0 ? [{ id, ...GROUPS[id], entries: members.map(taskEntryOf) }] : [];
  });
}

export function taskTitleOf(scenario: SpecScenario, taskId: string): string {
  return (
    tasksOf(scenario).find((task) => task.id === taskId)?.title ??
    BASE_TASKS.find((task) => task.id === taskId)?.title ??
    taskId
  );
}

export function progressOf(scenario: SpecScenario) {
  const tasks = tasksOf(scenario);

  return {
    completed: tasks.filter((task) => task.group === 'done').length,
    total: tasks.length,
    cancelled: 0,
    ended: 0,
    onHold: tasks.filter((task) => task.escalated).length,
  };
}

/* ---------------------------------------------------------------------------------------------- */
/* Sessions (derived)                                                                               */
/* ---------------------------------------------------------------------------------------------- */

const sessionAgent = (agent: Agent) => ({
  providerId: agent.provider,
  providerTitle: agent.providerTitle,
  modelId: agent.model,
  modelTitle: agent.modelTitle,
  ...('effort' in agent ? { effort: agent.effort } : {}),
});

const sessionStatusOf = (state: WorkState): WorkspaceSession['status'] =>
  state === 'agent-working' || state === 'stopping'
    ? 'active'
    : state === 'question'
      ? 'attention'
      : 'quiet';

export function sessionsOf(scenario: SpecScenario): readonly WorkspaceSession[] {
  const title = (id: string) => taskTitleOf(scenario, id);
  const step = (stepId: string, stepTitle: string, attempt: number, taskId?: string) => ({
    stepId,
    stepTitle,
    attempt,
    ...(taskId ? { taskId, taskTitle: title(taskId) } : {}),
  });
  const adhocJson: WorkspaceSession = {
    id: SESSION.adhocJson,
    title:
      scenario === 'long-names'
        ? 'Why does the migration keep the JSON fallback for projects that were created before the store existed, and can we drop it in the upgrade path?'
        : 'Why does the migration keep the JSON fallback?',
    taskIds: [],
    status: 'quiet',
    ...sessionAgent(CLAUDE),
    updatedAt: ago(DAY + 3 * HOUR),
    lastActivityAt: ago(DAY + 3 * HOUR),
  };

  if (scenario === 'no-tasks') {
    return [
      {
        id: SESSION.solution,
        taskIds: [],
        status: 'quiet',
        ...sessionAgent(CLAUDE),
        updatedAt: ago(5 * HOUR),
        lastActivityAt: ago(5 * HOUR),
        agentStep: step('solution', 'Solution', 1),
      },
      adhocJson,
      {
        id: SESSION.specification,
        taskIds: [],
        status: 'quiet',
        ...sessionAgent(CLAUDE),
        updatedAt: ago(3 * DAY),
        lastActivityAt: ago(3 * DAY),
        agentStep: step('specification', 'Specification', 1),
      },
    ];
  }

  // Sessions of this scenario's open agent work (from the one table).
  const live: WorkspaceSession[] = worksOf(scenario).flatMap((work) =>
    work.sessionId && work.agent
      ? [
          {
            id: work.sessionId,
            taskIds: [work.taskId],
            status: sessionStatusOf(work.state),
            ...sessionAgent(work.agent),
            updatedAt: work.at,
            lastActivityAt: work.at,
            agentStep: step(work.step.id, work.step.title, work.attempt, work.taskId),
          },
        ]
      : [],
  );
  // T-07's attempt 2 also exists once it is past (approved in `terminal`).
  if (scenario === 'terminal') {
    live.push({
      id: SESSION.t07Impl2,
      taskIds: ['T-07'],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(70),
      lastActivityAt: ago(70),
      agentStep: step('implement', 'Implementation', 2, 'T-07'),
    });
  }

  if (scenario === 'continuations') {
    live.push({
      id: SESSION.t08Impl,
      taskIds: ['T-08'],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(5 * HOUR),
      lastActivityAt: ago(5 * HOUR),
      agentStep: step('implement', 'Implementation', 1, 'T-08'),
    });
  }

  const history: WorkspaceSession[] = [
    {
      id: SESSION.t07Impl,
      taskIds: ['T-07'],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(22 * HOUR),
      lastActivityAt: ago(22 * HOUR),
      agentStep: step('implement', 'Implementation', 1, 'T-07'),
    },
    adhocJson,
    {
      id: SESSION.t06Review,
      taskIds: ['T-06'],
      status: 'quiet',
      ...sessionAgent(CODEX),
      updatedAt: ago(DAY + 6 * HOUR),
      lastActivityAt: ago(DAY + 6 * HOUR),
      agentStep: step('review', 'Review', 1, 'T-06'),
    },
    {
      id: SESSION.t06Impl,
      taskIds: ['T-06'],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(2 * DAY),
      lastActivityAt: ago(2 * DAY),
      agentStep: step('implement', 'Implementation', 1, 'T-06'),
    },
    {
      id: SESSION.adhocOrder,
      title: 'Plan the order of the store migrations',
      taskIds: ['T-04', 'T-05'],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(4 * DAY),
      lastActivityAt: ago(4 * DAY),
    },
    {
      id: SESSION.breakdown,
      taskIds: [],
      status: 'quiet',
      ...sessionAgent(CLAUDE),
      updatedAt: ago(5 * DAY + 2 * HOUR),
      lastActivityAt: ago(5 * DAY + 2 * HOUR),
      agentStep: step('breakdown', 'Break the solution down', 2),
    },
  ];

  return [...live, ...history].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The Sessions associated with one Task (`GET /api/sessions?specId=&taskId=`). */
export function taskSessionsOf(
  scenario: SpecScenario,
  taskId: string,
): readonly WorkspaceSession[] {
  return sessionsOf(scenario).filter((session) => session.taskIds.includes(taskId));
}

/** The Runtime's `activeWorks` (contract): open attempts, one per Task (derived from the table). */
export function activeWorksOf(scenario: SpecScenario): readonly ActiveWork[] {
  return worksOf(scenario).flatMap((work): ActiveWork[] => {
    const group = groupOfState(work.state);
    if (group !== 'needs-you' && group !== 'in-progress') {
      return [];
    }

    return [
      {
        taskId: work.taskId,
        taskTitle: taskTitleOf(scenario, work.taskId),
        step: work.step,
        attempt: work.attempt,
        state: work.state === 'owner-working' ? 'owner-working' : 'working',
        needsOwner: group === 'needs-you',
        actor: work.agent
          ? {
              provider: work.agent.provider,
              providerTitle: work.agent.providerTitle,
              model: work.agent.model,
              modelTitle: work.agent.modelTitle,
            }
          : { actorId: 'runtime:trusted-local' },
        activityAt: work.at,
        ...(work.sessionId ? { sessionId: work.sessionId } : {}),
      },
    ];
  });
}

/* ---------------------------------------------------------------------------------------------- */
/* Last completed (derived)                                                                         */
/* ---------------------------------------------------------------------------------------------- */

/**
 * GAP (Engine/Runtime): the latest actually completed executions across the Specification and its
 * Tasks (manual completions included), with subject, step, outcome, actor, time, Session and
 * commit. A result that still waits for confirmation is NOT completed and never listed here.
 */
export interface GapCompletedWork {
  readonly subject:
    | { readonly kind: 'task'; readonly taskId: string; readonly title: string }
    | { readonly kind: 'specification' };
  readonly step: string;
  readonly attempt: number;
  readonly outcome: string;
  readonly tone: 'done' | 'blocking';
  /** "Claude Code · Opus 5.5", or the person ("You"). */
  readonly actor: string;
  readonly at: string;
  readonly sessionId?: string;
  readonly commit?: string;
  /** The hand-off text (agent summary or reviewer feedback) exists. */
  readonly hasFeedback: boolean;
}

export function lastCompletedOf(
  scenario: SpecScenario,
  taskId?: string,
): readonly GapCompletedWork[] {
  const task = (id: string) => ({
    kind: 'task' as const,
    taskId: id,
    title: taskTitleOf(scenario, id),
  });
  if (scenario === 'no-tasks') {
    return [
      {
        subject: { kind: 'specification' },
        step: 'Solution',
        attempt: 1,
        outcome: 'Solution ready for review',
        tone: 'done',
        actor: agentLabel(CLAUDE),
        at: ago(5 * HOUR),
        sessionId: SESSION.solution,
        commit: '9b2e41d',
        hasFeedback: true,
      },
      {
        subject: { kind: 'specification' },
        step: 'Review the specification',
        attempt: 1,
        outcome: 'Approved',
        tone: 'done',
        actor: 'You',
        at: ago(2 * DAY),
        hasFeedback: false,
      },
      {
        subject: { kind: 'specification' },
        step: 'Specification',
        attempt: 1,
        outcome: 'Specified',
        tone: 'done',
        actor: agentLabel(CLAUDE),
        at: ago(3 * DAY),
        sessionId: SESSION.specification,
        commit: '51c08aa',
        hasFeedback: true,
      },
    ];
  }

  const t07ImplDone: GapCompletedWork = {
    subject: task('T-07'),
    step: 'Implementation',
    attempt: 1,
    outcome: 'Ready for review',
    tone: 'done',
    actor: agentLabel(CLAUDE),
    at: ago(22 * HOUR),
    sessionId: SESSION.t07Impl,
    commit: '4e1a9c2',
    hasFeedback: true,
  };
  const base: GapCompletedWork[] = [
    t07ImplDone,
    {
      subject: task('T-06'),
      step: 'Review',
      attempt: 1,
      outcome: 'Approved · task done',
      tone: 'done',
      actor: agentLabel(CODEX),
      at: ago(DAY + 6 * HOUR),
      sessionId: SESSION.t06Review,
      hasFeedback: true,
    },
    {
      subject: task('T-06'),
      step: 'Implementation',
      attempt: 1,
      outcome: 'Ready for review',
      tone: 'done',
      actor: agentLabel(CLAUDE),
      at: ago(2 * DAY),
      sessionId: SESSION.t06Impl,
      commit: 'c07d5f1',
      hasFeedback: false,
    },
  ];
  const changesRequested = (minutes: number): GapCompletedWork => ({
    subject: task('T-07'),
    step: 'Review',
    attempt: 1,
    outcome: 'Changes requested',
    tone: 'blocking',
    actor: 'You',
    at: ago(minutes),
    hasFeedback: true,
  });
  let items: GapCompletedWork[];
  switch (scenario) {
    case 'continuations':
      items = [
        {
          subject: task('T-08'),
          step: 'Implementation',
          attempt: 1,
          outcome: 'Ready for review',
          tone: 'done',
          actor: agentLabel(CLAUDE),
          at: ago(5 * HOUR),
          sessionId: SESSION.t08Impl,
          commit: '7d3e0b9',
          hasFeedback: true,
        },
        ...base,
      ];
      break;
    case 'after-feedback':
      items = [changesRequested(4), ...base];
      break;
    case 'running':
      items = [changesRequested(9), ...base];
      break;
    case 'stopping':
      items = [changesRequested(30), ...base];
      break;
    case 'confirm':
    case 'question':
    case 'interrupted':
    case 'unknown':
    case 'on-hold':
    case 'several':
      items = [changesRequested(70), ...base];
      break;
    case 'terminal':
      items = [
        {
          subject: task('T-07'),
          step: 'Review',
          attempt: 2,
          outcome: 'Approved · task done',
          tone: 'done',
          actor: 'You',
          at: ago(2),
          hasFeedback: false,
        },
        {
          subject: task('T-07'),
          step: 'Implementation',
          attempt: 2,
          outcome: 'Ready for review',
          tone: 'done',
          actor: agentLabel(CLAUDE),
          at: ago(70),
          sessionId: SESSION.t07Impl2,
          commit: 'a83f2c4',
          hasFeedback: true,
        },
        changesRequested(3 * HOUR),
        ...base,
      ];
      break;
    case 'manual-other':
      // Done by hand: actor You, no Session, no hand-off text, so no links.
      items = [
        {
          subject: task('T-13'),
          step: 'Implementation',
          attempt: 1,
          outcome: 'Ready for review',
          tone: 'done',
          actor: 'You',
          at: ago(5),
          commit: 'e5d21b7',
          hasFeedback: false,
        },
        changesRequested(9),
        ...base,
      ];
      break;
    case 'spec-latest':
      items = [
        {
          subject: { kind: 'specification' },
          step: 'Approve the tasks',
          attempt: 2,
          outcome: 'Tasks approved',
          tone: 'done',
          actor: 'You',
          at: ago(20),
          hasFeedback: false,
        },
        ...base,
      ];
      break;
    default:
      items = base;
  }

  // The latest completed execution across the whole Specification (any Task or the Specification).
  const sorted = [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return taskId === undefined
    ? sorted
    : sorted.filter((item) => item.subject.kind === 'task' && item.subject.taskId === taskId);
}

/* ---------------------------------------------------------------------------------------------- */
/* Workflow                                                                                         */
/* ---------------------------------------------------------------------------------------------- */

export const specWorkflow = {
  workflowId: 'feature-specification',
  version: 3,
  revision: 'rev-spec-3',
  title: 'Feature specification',
};

export const taskWorkflow = {
  workflowId: 'task-default',
  version: 2,
  revision: 'rev-task-2',
  title: 'Task',
};

export interface MockStep {
  readonly id: string;
  readonly title: string;
  readonly kind: 'work' | 'wait';
  readonly purpose: string;
  readonly next: readonly {
    readonly label: string;
    readonly to: string;
    readonly back?: boolean;
    readonly auto?: boolean;
  }[];
}

/** The Specification workflow's steps (definition order) with their outgoing transitions. */
export const SPEC_STEPS: readonly MockStep[] = [
  {
    id: 'requirements',
    title: 'Requirements',
    kind: 'work',
    purpose: 'Capture what the change must achieve and for whom.',
    next: [{ label: 'Requirements ready', to: 'specification' }],
  },
  {
    id: 'specification',
    title: 'Specification',
    kind: 'work',
    purpose: 'Describe the behaviour and acceptance.',
    next: [{ label: 'Specified', to: 'review-spec' }],
  },
  {
    id: 'review-spec',
    title: 'Review the specification',
    kind: 'work',
    purpose: 'Check the specification against the requirements.',
    next: [
      { label: 'Approved', to: 'solution' },
      { label: 'Changes requested', to: 'specification', back: true },
    ],
  },
  {
    id: 'solution',
    title: 'Solution',
    kind: 'work',
    purpose: 'Design how the system changes.',
    next: [{ label: 'Solution ready', to: 'review-solution' }],
  },
  {
    id: 'review-solution',
    title: 'Review the solution',
    kind: 'work',
    purpose: 'Check the solution for gaps and risks.',
    next: [
      { label: 'Approved', to: 'breakdown' },
      { label: 'Changes requested', to: 'solution', back: true },
    ],
  },
  {
    id: 'breakdown',
    title: 'Break the solution down',
    kind: 'work',
    purpose: 'Split the solution into Tasks with dependencies.',
    next: [{ label: 'Tasks ready', to: 'review-breakdown' }],
  },
  {
    id: 'review-breakdown',
    title: 'Review the breakdown',
    kind: 'work',
    purpose: 'Check the Tasks cover the solution.',
    next: [
      { label: 'Approved', to: 'approve-tasks' },
      { label: 'Changes requested', to: 'breakdown', back: true },
    ],
  },
  {
    id: 'approve-tasks',
    title: 'Approve the tasks',
    kind: 'work',
    purpose: 'Approve the Tasks so they can start.',
    next: [{ label: 'Tasks approved', to: 'wait-for-tasks' }],
  },
  {
    id: 'wait-for-tasks',
    title: 'Waiting for tasks',
    kind: 'wait',
    purpose: 'The Tasks are carried out; the Specification waits for them.',
    next: [
      { label: 'Every task done or cancelled', to: 'close', auto: true },
      { label: 'Return to Break the solution down', to: 'breakdown', back: true },
    ],
  },
  {
    id: 'close',
    title: 'Close',
    kind: 'work',
    purpose: 'Merge the work and close the Specification.',
    next: [{ label: 'Closed', to: 'end' }],
  },
];

/** The steps executed so far, oldest first (derivable from the workflow history; GAP: a visited-steps read). */
export const SPEC_VISITED: readonly string[] = [
  'requirements',
  'specification',
  'review-spec',
  'solution',
  'review-solution',
  'breakdown',
  'review-breakdown',
  'breakdown',
  'review-breakdown',
  'approve-tasks',
  'wait-for-tasks',
];

/** The Task workflow (T-07's pinned definition). */
export const TASK_STEPS: readonly MockStep[] = [
  {
    id: 'implement',
    title: 'Implementation',
    kind: 'work',
    purpose: 'Make the change the task describes, with tests.',
    next: [{ label: 'Ready for review', to: 'review' }],
  },
  {
    id: 'review',
    title: 'Review',
    kind: 'work',
    purpose: 'Check the change against the task and the specification.',
    next: [
      { label: 'Approved', to: 'end' },
      { label: 'Changes requested', to: 'implement', back: true },
    ],
  },
];

/** T-07's path per scenario (oldest first). */
export function taskVisitedOf(scenario: SpecScenario): readonly string[] {
  const work = workOf(scenario, FOCUS_TASK);
  if (!work || work.state === 'ready') {
    return [];
  }

  if (work.step.id === 'review' && work.attempt === 1) {
    return ['implement', 'review'];
  }

  return work.state === 'done'
    ? ['implement', 'review', 'implement', 'review']
    : ['implement', 'review', 'implement'];
}

const outline = (position: number) => {
  const step = (index: number) => ({
    step: SPEC_STEPS[index - 1]!.id,
    title: SPEC_STEPS[index - 1]!.title,
    position: index,
  });

  return {
    stepCount: SPEC_STEPS.length,
    current: step(position),
    ...(position < SPEC_STEPS.length ? { next: step(position + 1) } : {}),
    tasksStep: step(9),
  };
};

/** The Specification's workflow projection (contract). */
export function specProjectionOf(scenario: SpecScenario): WorkflowActionProjection {
  const subject = { kind: 'specification' as const, specId: SPEC_ID };
  const specification = {
    createTask: { kind: 'allowed' as const },
    taskTypes: [],
    exit: {
      close: { kind: 'blocked' as const, blockers: [] },
      abandon: { kind: 'allowed' as const },
    },
  };
  if (scenario === 'no-tasks') {
    return withExits({
      subject,
      workflow: specWorkflow,
      outline: outline(5),
      position: {
        kind: 'ready',
        next: {
          step: {
            id: 'review-solution',
            title: 'Review the solution',
            kind: 'work',
            purpose: 'Check the solution for gaps and risks.',
            executors: ['agent', 'human'],
          },
          human: true,
          agent: { kind: 'unavailable', reason: 'provider-not-chosen' },
        },
      },
      actions: { start: { step: 'review-solution', firstStart: false } },
      specification,
    } as never);
  }

  const tasks = tasksOf(scenario);
  const open = tasks.filter((task) => task.group !== 'done');

  return withExits({
    subject,
    workflow: specWorkflow,
    outline: outline(9),
    handoff: {
      kind: 'transition',
      from: {
        step: 'approve-tasks',
        attempt: 1,
        title: 'Approve the tasks',
        at: ago(5 * DAY),
        actor: { class: 'human', details: { actorId: 'runtime:trusted-local', trust: 'local' } },
      },
      transition: 'approved',
      label: 'Tasks approved',
      result: 'pass',
      artifacts: [],
    },
    position: {
      kind: 'waiting',
      step: { id: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait', purpose: '' },
      blockingTasks: { count: open.length, ids: open.slice(0, 20).map((task) => task.id) },
      totalTasks: tasks.length,
    },
    actions: {
      return: {
        targets: [{ step: 'breakdown', title: 'Break the solution down', feedback: 'optional' }],
      },
    },
    specification,
  } as never);
}

/* ---------------------------------------------------------------------------------------------- */
/* Workspace read (contract)                                                                        */
/* ---------------------------------------------------------------------------------------------- */

export const DOCUMENTS = [
  { id: 'specification', title: 'Specification', filename: 'specification.md', kind: 'overview' },
  { id: 'requirements', title: 'Requirements', filename: 'requirements.md', kind: 'requirements' },
  { id: 'solution', title: 'Solution', filename: 'solution.md', kind: 'solution' },
  { id: 'decisions', title: 'Decisions', filename: 'decisions.md', kind: 'decisions' },
  { id: 'api', title: 'Persistence port API', filename: 'api.md', kind: 'api' },
] as const;

export async function workspaceOf(scenario: SpecScenario): Promise<SpecificationWorkspaceResponse> {
  const base = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
  const groups = taskGroupsOf(scenario);
  const sessions = sessionsOf(scenario);
  const title = scenario === 'long-names' ? SPEC_TITLE_LONG : SPEC_TITLE;

  return {
    ...base,
    specification: {
      ...base.specification,
      id: SPEC_ID,
      key: 'nevo-1',
      title,
      summary:
        'Move every persistence write behind one transactional store, so workflow state, documents and Session associations never diverge after a crash.',
      preparationState: groups.length === 0 ? 'empty' : 'prepared',
      attention: [],
    } as never,
    recommendedSessionId: sessions[0]?.id,
    sections: {
      ...base.sections,
      documents: {
        state: 'available',
        data: {
          overviewDocumentId: 'specification',
          items: DOCUMENTS.map((document) => ({ ...document })),
        },
      },
      sessions:
        scenario === 'sessions-failed'
          ? { state: 'unavailable', reason: 'source_unavailable' }
          : { state: 'available', data: { items: [...sessions], attention: [] } },
      tasks: {
        state: 'available',
        data: {
          activeWorks: [...activeWorksOf(scenario)],
          groups: groups.map((group) => ({
            id: group.id,
            name: group.name,
            summary: group.summary,
            collapsed: false,
            tasks: group.entries.map((entry) => ({
              id: entry.id,
              title: entry.title,
              status: entry.status,
              ...('type' in entry && entry.type ? { type: entry.type } : {}),
              dependsOn: 'dependsOn' in entry ? [...(entry.dependsOn ?? [])] : [],
            })),
          })),
          ...progressOf(scenario),
          attention: [],
          overview: {
            rows: groups
              .filter((group) => group.summary === 'row')
              .map((group) => ({
                groupId: group.id,
                name: group.name,
                count: group.entries.length,
                tasks: group.entries.slice(0, 2),
                more: Math.max(0, group.entries.length - 2),
              })),
            compact: groups
              .filter((group) => group.summary === 'compact')
              .map((group) => ({
                groupId: group.id,
                name: group.name,
                count: group.entries.length,
              })),
          },
        },
      },
    } as never,
  };
}

/* ---------------------------------------------------------------------------------------------- */
/* Notes (contract)                                                                                 */
/* ---------------------------------------------------------------------------------------------- */

const implementer = { archetype: 'implementer', provider: 'claude', model: 'claude-opus-5-5' };
const noteOf = (
  partial: Pick<AgentNote, 'id' | 'kind' | 'title' | 'body' | 'createdAt'> &
    Partial<Pick<AgentNote, 'target'>>,
  source: { taskId?: string; sessionId: string; step?: string; stepTitle?: string },
): AgentNote => ({
  schemaVersion: 1,
  source: {
    step: source.step ?? 'implement',
    stepTitle: source.stepTitle ?? 'Implementation',
    attempt: 1,
    attemptId: `a1b2c3d4-0000-4000-8000-${(source.taskId ?? source.sessionId).replace(/\D/g, '').slice(-12).padStart(12, '0')}`,
    sessionId: source.sessionId,
    ...(source.taskId ? { taskId: source.taskId } : {}),
  },
  target: {},
  refs: [],
  actor: implementer,
  ...partial,
});

const TASK_NOTES: readonly AgentNoteEntry[] = [
  openEntryOf(
    noteOf(
      {
        id: '5a0c1e2f-0001-4b00-9000-000000000001',
        kind: 'issue',
        title: 'Session association writes still bypass the transaction',
        body: 'The registry writes `session_association_tasks` outside the store transaction. T-09 owns the migration.',
        target: { taskId: 'T-09' },
        createdAt: ago(22 * HOUR + 10),
      },
      { taskId: 'T-07', sessionId: SESSION.t07Impl },
    ),
  ),
  openEntryOf(
    noteOf(
      {
        id: '5a0c1e2f-0002-4b00-9000-000000000002',
        kind: 'idea',
        title: 'Replay could reuse the outbox cursor',
        body: 'Crash-recovery replay and the outbox both track a position; one cursor would remove a table.',
        createdAt: ago(2 * DAY + 20),
      },
      { taskId: 'T-06', sessionId: SESSION.t06Impl },
    ),
  ),
  openEntryOf(
    noteOf(
      {
        id: '5a0c1e2f-0003-4b00-9000-000000000003',
        kind: 'issue',
        title: 'Windows keeps the WAL file locked after a failed test run',
        body: 'Observed twice; the next run fails to open the store until the process exits.',
        createdAt: ago(2 * DAY + 40),
      },
      { taskId: 'T-06', sessionId: SESSION.t06Impl },
    ),
  ),
];

/** Before any Task exists only Specification-level notes can (from the Solution step). */
const SPEC_NOTES: readonly AgentNoteEntry[] = [
  openEntryOf(
    noteOf(
      {
        id: '5a0c1e2f-0004-4b00-9000-000000000004',
        kind: 'issue',
        title: 'Windows keeps the WAL file locked after a failed test run',
        body: 'Seen while prototyping the store for the solution; the breakdown should plan a fix.',
        createdAt: ago(5 * HOUR + 20),
      },
      { sessionId: SESSION.solution, step: 'solution', stepTitle: 'Solution' },
    ),
  ),
];

export function notesOf(scenario: SpecScenario): readonly AgentNoteEntry[] {
  return scenario === 'no-tasks' ? SPEC_NOTES : TASK_NOTES;
}

/** Notes raised in one Task (note source), the relation the Task view states. */
export function taskNotesOf(taskId: string): readonly AgentNoteEntry[] {
  return TASK_NOTES.filter(
    (entry) => 'taskId' in entry.note.source && entry.note.source.taskId === taskId,
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Task scope (T-07)                                                                                */
/* ---------------------------------------------------------------------------------------------- */

/** `task.yaml` summary (metadata): one line. */
export const T07_SUMMARY =
  'Publish session events only after the store commit; replay what a crash left unpublished.';

/** `task.md` (the Task's scope document; a context path of the Task). */
export const T07_TASK_MD = [
  '## Scope',
  'Session lifecycle events (`session.created`, `turn.finished`, `session.archived`) are written to an outbox table in the same store transaction that records the change. A publisher sends them after the commit and marks them sent.',
  '',
  '- Add the `session_outbox` table (id, event type, payload, created at, sent at).',
  '- Write the outbox row inside `SessionStore.commit()`; publish from the outbox only.',
  '- On startup, replay rows without `sent at`, oldest first, once.',
  '',
  '## Acceptance criteria',
  '- An event whose transaction rolls back is never published.',
  '- A crash between commit and publish loses no event: the next start publishes it exactly once.',
  '- A test kills the process between commit and publish and checks the replay.',
  '- The consistency checker (T-11) reports outbox rows older than 5 minutes.',
  '',
  '## Out of scope',
  '- Migrating the session association registry itself (T-09).',
  '- Delivery to remote subscribers; events stay in-process.',
].join('\n');
