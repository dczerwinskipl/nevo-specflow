import type {
  ActiveWork,
  SpecificationWorkspaceResponse,
  TaskListQuery,
  TaskListResponse,
  WorkspaceSession,
} from '@nevo/specflow-contracts/specs/workspace';
import type { CheckoutFile, CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { CheckoutGitApi } from '../../git/read-model';
import type { ControlCenterSource } from './ControlCenterApp.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from './controlCenter.stories-support';

/**
 * The README's single sign-on Specification on its Overview (`SpecificationOverview.readme
 * .stories`): the control-center fixture told as the one story the README follows, never a
 * production source. The Task ids, the session cookie Task's type and the agent of its second
 * Implementation attempt match the Task page fixtures the README also shows
 * (`ProjectWorkflowExecution.stories-support`, `agentAttempt.stories-support`): the session cookie
 * Task is `t-04`, a UI Task, and Claude Sonnet 5 runs its attempt 2.
 *
 * - `rework`: Review asked for changes; the next Implementation attempt waits to start.
 * - `agent`: Claude runs that attempt; the Overview's NOW lists it In progress.
 */
export type ReadmeOverviewStage = 'rework' | 'agent';

/** The control-center ids as the README's Task pages name the same Tasks. */
const IDS: Readonly<Record<string, string>> = {
  'T-01': 't-01',
  'T-02': 't-04',
  'T-03': 't-03',
  'T-04': 't-02',
  'T-05': 't-05',
  'T-06': 't-06',
  'T-07': 't-07',
};
const SESSION_COOKIE_TASK = 't-04';
const UI_TYPE = { id: 'ui', title: 'UI' };

/** Every Task id renamed, and the session cookie Task typed UI as its own page shows it. */
function told<T>(value: T): T {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return node.replace(/\bT-0[1-7]\b/g, (id) => IDS[id] ?? id);
    }

    if (Array.isArray(node)) {
      return node.map(walk);
    }

    if (node && typeof node === 'object') {
      const entries = Object.entries(node).map(([key, child]) => [key, walk(child)] as const);
      const renamed = Object.fromEntries(entries) as Record<string, unknown>;

      return renamed.id === SESSION_COOKIE_TASK && renamed.type
        ? { ...renamed, type: UI_TYPE }
        : renamed;
    }

    return node;
  };

  return walk(value) as T;
}

const attemptSessionId = '0193a5f2-6a1b-7c3d-8e4f-000000000204';

/** Attempt 2 of Implementation, run by Claude Sonnet 5 (the Task page's executor). */
function attemptWork(): ActiveWork {
  return {
    taskId: SESSION_COOKIE_TASK,
    taskTitle: 'Token exchange endpoint and session cookie',
    step: { id: 'implement', title: 'Implementation' },
    attempt: 2,
    state: 'working',
    needsOwner: false,
    actor: {
      provider: 'claude',
      providerTitle: 'Claude',
      model: 'sonnet',
      modelTitle: 'Sonnet 5',
      effort: 'high',
    },
    activityAt: new Date(Date.now() - 6 * 60_000).toISOString(),
    sessionId: attemptSessionId,
  };
}

function attemptSession(work: ActiveWork): WorkspaceSession {
  return {
    id: attemptSessionId,
    title: `${work.taskTitle} · ${work.step.title}`,
    taskIds: [work.taskId],
    status: 'active',
    providerId: 'claude',
    providerTitle: 'Claude',
    modelId: 'sonnet',
    modelTitle: 'Sonnet 5',
    updatedAt: work.activityAt,
    lastActivityAt: work.activityAt,
    agentStep: {
      stepId: work.step.id,
      stepTitle: work.step.title,
      attempt: work.attempt,
      taskId: work.taskId,
      taskTitle: work.taskTitle,
    },
  };
}

/** Whether an attention entry or row names the session cookie Task (the agent now runs it). */
const namesAttempt = (entry: { readonly targetId?: string; readonly subject?: unknown }) =>
  entry.targetId === SESSION_COOKIE_TASK ||
  (entry.subject as { taskId?: string } | undefined)?.taskId === SESSION_COOKIE_TASK;

/** A Task row without the "your attempt to start" item once the agent runs it. */
function withoutStartItem<T extends { id: string }>(task: T): T {
  if (task.id !== SESSION_COOKIE_TASK) {
    return task;
  }

  const {
    attention: _attention,
    facts,
    ...rest
  } = task as T & {
    attention?: unknown;
    facts?: { attention?: unknown };
  };
  const { attention: _factAttention, ...ownFacts } = facts ?? {};

  return { ...rest, ...(facts ? { facts: ownFacts } : {}) } as unknown as T;
}

export async function readmeWorkspace(
  stage: ReadmeOverviewStage,
): Promise<SpecificationWorkspaceResponse> {
  const base = told(await controlCenterWorkspace('waiting'));
  const tasks = base.sections.tasks;
  const sessions = base.sections.sessions;
  if (stage === 'rework' || tasks.state !== 'available') {
    return base;
  }

  const work = attemptWork();

  return {
    ...base,
    sections: {
      ...base.sections,
      ...(sessions.state === 'available'
        ? {
            sessions: {
              ...sessions,
              data: { ...sessions.data, items: [attemptSession(work), ...sessions.data.items] },
            },
          }
        : {}),
      tasks: {
        ...tasks,
        data: {
          ...tasks.data,
          activeWorks: [work],
          attention: tasks.data.attention.filter((entry) => !namesAttempt(entry)),
          groups: tasks.data.groups.map((group) => ({
            ...group,
            tasks: group.tasks.map(withoutStartItem),
          })),
          overview: {
            ...tasks.data.overview,
            rows: tasks.data.overview.rows.map((row) => ({
              ...row,
              tasks: row.tasks.map(withoutStartItem),
            })),
          },
        },
      },
    },
  };
}

export function readmeTaskList(stage: ReadmeOverviewStage, query: TaskListQuery): TaskListResponse {
  const list = told(controlCenterTaskList('waiting', query));
  if (stage === 'rework') {
    return list;
  }

  return {
    ...list,
    groups: list.groups.map((group) => ({ ...group, tasks: group.tasks.map(withoutStartItem) })),
    attention: list.attention.filter((entry) => !namesAttempt(entry)),
  };
}

const DIR = 'specs/active/single-sign-on';
const file = (path: string, extra: Partial<CheckoutFile> = {}): CheckoutFile => ({
  path,
  status: 'M',
  kind: 'saved',
  ...extra,
});
/** Before attempt 2: the owner's own edits next to SpecFlow's saves (Run with agent waits). */
const UNCOMMITTED: readonly CheckoutFile[] = [
  file(`${DIR}/requirements.md`),
  file(`${DIR}/decisions.md`),
  file(`${DIR}/tasks/t-04/task.md`),
  file('src/auth/callback.ts', { kind: 'outside' }),
  file('src/auth/session/refresh.ts', { kind: 'outside' }),
  file('src/auth/session/refresh.test.ts', { kind: 'outside', status: 'A' }),
];

function checkout(files: readonly CheckoutFile[]): CheckoutGitApi {
  const state: CheckoutGitState = {
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: 'feature/nevo-3-single-sign-on',
    base: 'main',
    revision: `revision-${files.length}`,
    files: [...files],
    attempts: [],
    waits: {
      ...(files.some((entry) => entry.kind !== 'saved')
        ? { runWithAgent: 'uncommitted-files' }
        : {}),
      ...(files.length > 0 ? { close: 'uncommitted-files' } : {}),
    },
  };

  return { state: () => Promise.resolve(state), commit: () => new Promise(() => undefined) };
}

/** The faked Runtime of the README Overview at `stage`, its checkout committed or not. */
export function readmeOverviewSource(
  stage: ReadmeOverviewStage,
  uncommitted = false,
): ControlCenterSource {
  return {
    workspace: () => readmeWorkspace(stage),
    projection: () => told(controlCenterProjection('waiting')),
    taskList: (query) => readmeTaskList(stage, query),
    history: () => told(controlCenterHistory('waiting')),
    git: checkout(uncommitted ? UNCOMMITTED : []),
  };
}
