import type {
  SpecificationTaskResponse,
  SpecificationWorkspaceResponse,
} from '@nevo/specflow-contracts/specs/workspace';
import type { TaskDocumentTree, TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import type {
  DocumentRelation,
  TaskAuthoring,
  WorkflowActionProjection,
  WorkflowActor,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';
import type { Action } from '@nevo/specflow-contracts/documents';
import { HttpClientError } from '@nevo/http-client';
import { documentContentFixture } from '../../../../test-support/documents/fixtures';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { createTaskDetailFixture } from '../detail/taskDetail.test-support';
import type { TaskAuthoringApi } from '../authoring/api';
import { buildWorkflow, dominik, withExits } from '../execution/projections.stories-support';
import {
  agentActor,
  agentAttemptProjection,
} from '../execution/agent/agentAttempt.stories-support';
import { SESSION_ID, agentOptions } from '../execution/agent/agentStart.stories-support';
import type { DocumentApi } from '../../documents/api';

/*
 * Story fixtures of Task authoring (project mode): the accepted mock's scenario (Single sign-on,
 * t-04 "Return users to where they were") as the Runtime contracts deliver it. Task ids are
 * lowercase: the Engine's Task id pattern allows lowercase letters, digits and dashes only.
 */

export const SPEC = 'sso';
export const TASK = 't-04';
/**
 * - `draft-problems`: a draft whose context has problems;
 * - `started`: the owner works on Implementation themself (no agent, no agent Session);
 * - `not-started`: approved, its dependencies done, ready to start (nothing ran yet);
 * - `agent-working`: an agent implements it in its Session (the ordinary day);
 * - `continuation`: the agent's implementation went to review, Review is ready to start;
 * - `empty-specification`: the Specification has no Tasks.
 */
export type AuthoringScenario =
  | 'draft-problems'
  | 'started'
  | 'not-started'
  | 'agent-working'
  | 'continuation'
  | 'empty-specification';

/** The ordinary-day scenarios: an approved Task with its context resolved and no blocker. */
const ORDINARY: readonly AuthoringScenario[] = ['not-started', 'agent-working', 'continuation'];
/** Scenarios whose Task has run a step (an active attempt or a ready next step). */
const RUNNING: readonly AuthoringScenario[] = ['started', 'agent-working', 'continuation'];
const isDraft = (scenario: AuthoringScenario) =>
  scenario === 'draft-problems' || scenario === 'empty-specification';

/** `minutes` before the story renders (the ordinary-day scenarios read relative times). */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** The agent's Session of the ordinary day's Implementation (its attempt names it). */
export const AGENT_SESSION_ID = SESSION_ID;
const agent: WorkflowActor = {
  ...agentActor,
  // The tool's title as the Runtime records it on the attempt (the Overview's row reads the same).
  details: { ...agentActor.details, providerTitle: 'Claude Code', sessionId: AGENT_SESSION_ID },
};

const allowed = { kind: 'allowed' } as const;
type Entry = TaskAuthoring['context']['entries'][number]['entry'];

const context: readonly Entry[] = [
  { kind: 'task-document', id: 'task', required: true },
  {
    kind: 'task-document',
    id: 'screens',
    required: true,
    note: 'Return-flow screens and their states',
  },
  { kind: 'specification-document', id: 'overview', required: true },
  {
    kind: 'specification-document',
    id: 'ux',
    required: true,
    note: 'Sign-in flow and where the user returns',
  },
  {
    kind: 'project-document',
    id: 'product.specflow.ui.interaction-model',
    required: false,
    note: 'Back and Close semantics',
  },
  {
    kind: 'path',
    path: 'packages/specflow-ui/src/app/router/**',
    required: true,
    note: 'Where the previous route is restored',
  },
  { kind: 'specification-document', id: 'refresh-findings', required: true, artifact: true },
  { kind: 'specification-document', id: 'old-login-flow', required: true },
  {
    kind: 'specification-document',
    id: 'legacy-navigation',
    required: false,
    note: 'Superseded by the interaction model',
  },
  {
    kind: 'instructions',
    text: 'Keep the existing Back behaviour for deep links.',
    required: true,
  },
];

/** Where the Task's run is: Implementation's open attempt, Review ready next, or not started. */
function positionOf(scenario: AuthoringScenario): TaskResourceFacts['position'] {
  return scenario === 'started' || scenario === 'agent-working'
    ? { state: 'active', step: 'implement', attempt: 1 }
    : scenario === 'continuation'
      ? { state: 'ready', step: 'review' }
      : { state: 'not-started' };
}

export function taskResource(scenario: AuthoringScenario): TaskResourceFacts {
  const draft = isDraft(scenario);
  const position = positionOf(scenario);

  return {
    revision: 'rev-7',
    type: 'ui',
    status: draft ? 'draft' : 'ready',
    dependsOn: ['t-02', 't-03'],
    origin: { kind: 'manual', actorId: 'user:dominik' },
    documents: [
      { id: 'task', path: 'task.md', type: 'task' },
      { id: 'screens', path: 'screens.md', type: 'notes' },
    ],
    context: [...context],
    readiness: draft ? { kind: 'status', status: 'draft' } : { kind: 'ready' },
    facts: {
      preparation: draft ? 'draft' : 'ready',
      escalated: false,
      position,
      startable: scenario === 'not-started' || scenario === 'continuation',
      startBlockers: draft ? [{ kind: 'status', status: 'draft' }] : [],
      definitionChanged: false,
    },
    position,
    definitionChanged: false,
  };
}

/**
 * The Engine's view of the context: on the ordinary day every entry resolves; otherwise the awaited
 * artifact and two references that do not resolve.
 */
function authoring(scenario: AuthoringScenario): TaskAuthoring {
  const ordinary = ORDINARY.includes(scenario);

  return {
    context: {
      isDefault: false,
      entries: context.map((entry) =>
        ordinary
          ? { entry, state: 'resolved' as const }
          : entry.kind === 'specification-document' && entry.id === 'refresh-findings'
            ? { entry, state: 'awaited' as const }
            : entry.kind === 'specification-document' &&
                (entry.id === 'old-login-flow' || entry.id === 'legacy-navigation')
              ? { entry, state: 'unresolved' as const, reason: 'not-found' as const }
              : { entry, state: 'resolved' as const },
      ),
      defaultEntries: [
        { kind: 'task-document', id: 'task', required: true },
        { kind: 'task-document', id: 'screens', required: true },
        { kind: 'specification-document', id: 'overview', required: true },
      ],
    },
    dependencyCandidates: !isDraft(scenario)
      ? []
      : [
          { taskId: 't-02', unavailable: 'dependency' },
          { taskId: 't-07', unavailable: 'would-create-cycle' },
          { taskId: 't-01' },
          { taskId: 't-03', unavailable: 'dependency' },
          { taskId: 't-05', unavailable: 'cancelled' },
        ],
  };
}

const designStep = {
  id: 'design',
  title: 'Design',
  kind: 'work' as const,
  purpose: 'Agree the screens and the flow.',
  executors: ['agent' as const, 'human' as const],
};
const reviewStep = {
  id: 'review',
  title: 'Review',
  kind: 'work' as const,
  purpose: 'Review the change.',
  executors: ['agent' as const, 'human' as const],
};

/**
 * The Task lifecycle of an approved Task: one that ran a step keeps its dependencies and cannot be
 * removed; one with an open attempt cannot be put on hold either.
 */
function approvedLifecycle(
  started: boolean,
  active = started,
): NonNullable<WorkflowActionProjection['task']> {
  return {
    approve: { kind: 'unavailable', reason: 'status' },
    hold: active ? { kind: 'unavailable', reason: 'active-attempt' } : allowed,
    resume: { kind: 'unavailable', reason: 'status' },
    cancel: allowed,
    remove: started ? { kind: 'unavailable', reason: 'started' } : allowed,
    editDetails: allowed,
    editContext: allowed,
    editDependencies: started ? { kind: 'unavailable', reason: 'started' } : allowed,
  };
}

/** The person agreed the design before Implementation: the hand-off the agent started from. */
const designHandoff = (at: string): NonNullable<WorkflowActionProjection['handoff']> => ({
  kind: 'transition',
  from: { step: 'design', attempt: 1, title: 'Design', at, actor: dominik },
  transition: 'approved',
  label: 'Design approved',
  artifacts: ['screens.md'],
});

/** The ordinary day: an agent implements the Task in its Session (attempt 1, working). */
function agentWorkingProjection(): WorkflowActionProjection {
  const base = agentAttemptProjection('working');
  if (base.position.kind !== 'active' || !base.agentAttempt) {
    return base;
  }

  return {
    ...base,
    position: {
      ...base.position,
      // As the definition (`buildDefinition`) describes the step.
      step: {
        ...base.position.step,
        purpose: 'Build the change the task describes, with its tests.',
      },
      attempt: { number: 1, startedAt: minutesAgo(25), actor: agent },
    },
    handoff: designHandoff(minutesAgo(70)),
    agentAttempt: {
      ...base.agentAttempt,
      attempt: 1,
      sessionId: AGENT_SESSION_ID,
      turn: { ...base.agentAttempt.turn, boundAt: minutesAgo(6) },
    },
    actions: { return: { targets: [{ step: 'design', title: 'Design', feedback: 'required' }] } },
    task: approvedLifecycle(true),
    taskAuthoring: authoring('agent-working'),
  };
}

/** The agent's implementation went to review: Review is ready to start (a continuation). */
function continuationProjection(): WorkflowActionProjection {
  return {
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    workflow: buildWorkflow,
    position: {
      kind: 'ready',
      next: { step: reviewStep, human: true, agent: agentOptions.review },
    },
    handoff: {
      kind: 'transition',
      from: {
        step: 'implement',
        attempt: 1,
        title: 'Implementation',
        at: minutesAgo(40),
        actor: agent,
      },
      transition: 'ready-for-review',
      label: 'Ready for review',
      feedback:
        'The previous route, document tab and scroll position are kept in the sign-in state and restored after the callback, with tests for each.',
      artifacts: [],
    },
    actions: {
      start: { step: 'review', firstStart: false },
      return: { targets: [{ step: 'design', title: 'Design', feedback: 'required' }] },
    },
    task: approvedLifecycle(true, false),
    taskAuthoring: authoring('continuation'),
  };
}

/** Approved, its dependencies done, nothing run yet: Design is ready to start. */
function notStartedProjection(): WorkflowActionProjection {
  return {
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    workflow: buildWorkflow,
    position: {
      kind: 'not-started',
      preview: {
        ...buildWorkflow,
        firstStep: 'design',
        firstStepTitle: 'Design',
        steps: [
          { id: 'design', title: 'Design', next: ['implement'] },
          { id: 'implement', title: 'Implementation', next: ['review'] },
          { id: 'review', title: 'Review', next: ['end', 'implement'] },
        ],
      },
      next: { step: designStep, human: true, agent: agentOptions.fresh },
    },
    actions: {
      start: { step: 'design', firstStart: true, expectedWorkflowRevision: buildWorkflow.revision },
    },
    task: approvedLifecycle(false),
    taskAuthoring: authoring('not-started'),
  };
}

export function taskProjection(scenario: AuthoringScenario): WorkflowActionProjection {
  switch (scenario) {
    case 'agent-working':
      return agentWorkingProjection();
    case 'continuation':
      return continuationProjection();
    case 'not-started':
      return notStartedProjection();
    default:
      return ownerOrDraftProjection(scenario);
  }
}

function ownerOrDraftProjection(scenario: AuthoringScenario): WorkflowActionProjection {
  const started = scenario === 'started';

  const projection = withExits({
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    ...(started ? { workflow: buildWorkflow } : {}),
    position: started
      ? {
          kind: 'active',
          step: {
            id: 'implement',
            title: 'Implementation',
            kind: 'work',
            purpose: 'Build the change the task describes, with its tests.',
          },
          attempt: {
            number: 1,
            startedAt: minutesAgo(60 * 20),
            actor: { class: 'human', details: { actorId: 'user:dominik', trust: 'local' } },
          },
        }
      : {
          kind: 'blocked',
          blockers: [
            { kind: 'status', status: 'draft' },
            {
              kind: 'context-unresolved',
              entries: [{ index: 7, kind: 'specification-document', reason: 'not-found' }],
            },
            { kind: 'context-awaited', entries: [{ index: 6, kind: 'specification-document' }] },
          ],
        },
    // The started Task may go back to its Design (the inspector's Return).
    actions: started
      ? { return: { targets: [{ step: 'design', title: 'Design', feedback: 'required' }] } }
      : {},
    task: {
      approve: started ? { kind: 'unavailable', reason: 'status' } : allowed,
      hold: started ? { kind: 'unavailable', reason: 'active-attempt' } : allowed,
      resume: { kind: 'unavailable', reason: 'status' },
      cancel: allowed,
      remove: started ? { kind: 'unavailable', reason: 'started' } : allowed,
      editDetails: allowed,
      editContext: allowed,
      editDependencies: started ? { kind: 'unavailable', reason: 'started' } : allowed,
    },
    taskAuthoring: authoring(scenario),
  });

  // Where the started step's one result leads, as the definition below says (a person works on
  // it, so the Now block offers no Finish here).
  return projection.position.kind === 'active'
    ? {
        ...projection,
        position: {
          ...projection.position,
          exits: [
            {
              id: 'ready-for-review',
              label: 'Ready for review',
              target: { kind: 'step', step: 'review' },
              targetTitle: 'Review',
              feedback: 'optional',
            },
          ],
        },
      }
    : projection;
}

type TaskWork = Extract<
  NonNullable<SpecificationTaskResponse['snapshot']>['sections']['work'],
  { state: 'available' }
>['data'];

/**
 * The definition the story projections run ("Build and review", as `buildWorkflow`): Design,
 * Implementation and Review, each with where its results lead. The step the projection is at is
 * named as the projection names it, so the inspector's steps and its "Where it is now" agree.
 */
export function buildDefinition(
  base: TaskWork,
  projection?: WorkflowActionProjection,
): TaskWork['definition'] {
  const at =
    projection &&
    (projection.position.kind === 'active' ||
      projection.position.kind === 'awaiting-confirmation' ||
      projection.position.kind === 'waiting')
      ? projection.position.step
      : undefined;
  const define = (id: string, title: string, purpose: string) => ({
    id,
    title: at?.id === id ? at.title || title : title,
    executors: ['agent' as const, 'human' as const],
    purpose,
    expectedWork: { summary: purpose },
    hints: [],
  });
  const design = define('design', 'Design', 'Agree the screens and the flow.');
  const implement = define(
    'implement',
    'Implementation',
    'Build the change the task describes, with its tests.',
  );
  const review = define('review', 'Review', 'Review the change.');
  const to = (step: typeof design) => ({ kind: 'step' as const, step });

  return {
    ...base.definition,
    id: buildWorkflow.workflowId,
    title: buildWorkflow.title,
    revision: buildWorkflow.revision,
    steps: [
      {
        step: design,
        transitions: [
          {
            id: 'approved',
            label: 'Design approved',
            feedbackRequired: false,
            target: to(implement),
          },
        ],
      },
      {
        step: implement,
        transitions: [
          {
            id: 'ready-for-review',
            label: 'Ready for review',
            feedbackRequired: false,
            target: to(review),
          },
        ],
      },
      {
        step: review,
        transitions: [
          {
            id: 'approved',
            label: 'Approved',
            feedbackRequired: false,
            target: { kind: 'terminal' as const, status: 'done', outcome: 'success' as const },
          },
          {
            id: 'changes',
            label: 'Changes requested',
            feedbackRequired: true,
            target: to(implement),
          },
        ],
      },
    ],
  };
}

/** The started Task's history: its Design, then the Implementation it is at. */
export function startedTaskHistory(): WorkflowHistory {
  return {
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    items: [
      {
        kind: 'attempt',
        sequence: 2,
        step: 'implement',
        stepTitle: 'Implementation',
        attempt: 1,
        startedAt: minutesAgo(60 * 20),
        actor: dominik,
      },
      {
        kind: 'attempt',
        sequence: 1,
        step: 'design',
        stepTitle: 'Design',
        attempt: 1,
        startedAt: minutesAgo(60 * 46),
        endedAt: minutesAgo(60 * 21),
        actor: dominik,
        outcome: { kind: 'transition', transition: 'approved', artifacts: [] },
        transitionLabel: 'Design approved',
        transitionTarget: { kind: 'step', step: 'implement', stepTitle: 'Implementation' },
      },
    ],
  };
}

/**
 * The Task's history in a scenario, newest first: the owner's own Implementation (`started`), the
 * agent's Implementation after the owner's Design, or nothing yet.
 */
export function taskHistory(scenario: AuthoringScenario): WorkflowHistory {
  const subject = { kind: 'task' as const, specId: SPEC, taskId: TASK };
  if (scenario === 'started') {
    return startedTaskHistory();
  }

  if (scenario !== 'agent-working' && scenario !== 'continuation') {
    return { subject, items: [] };
  }

  const finished = scenario === 'continuation';
  const design = {
    kind: 'attempt' as const,
    sequence: 1,
    step: 'design',
    stepTitle: 'Design',
    attempt: 1,
    startedAt: minutesAgo(60 * 5),
    endedAt: minutesAgo(finished ? 60 * 2 : 70),
    actor: dominik,
    outcome: { kind: 'transition' as const, transition: 'approved', artifacts: ['screens.md'] },
    transitionLabel: 'Design approved',
    transitionTarget: { kind: 'step' as const, step: 'implement', stepTitle: 'Implementation' },
  };
  const implementation = {
    kind: 'attempt' as const,
    sequence: 2,
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 1,
    startedAt: minutesAgo(finished ? 100 : 25),
    actor: agent,
    ...(finished
      ? {
          endedAt: minutesAgo(40),
          outcome: { kind: 'transition' as const, transition: 'ready-for-review', artifacts: [] },
          transitionLabel: 'Ready for review',
          transitionTarget: { kind: 'step' as const, step: 'review', stepTitle: 'Review' },
        }
      : {}),
  };

  return { subject, items: [implementation, design] };
}

/**
 * The Task's agent Session in the ordinary-day scenarios (its Implementation): busy while the agent
 * works, ready once it handed the work to Review; none before anything ran.
 */
export function taskAgentSessions(scenario: AuthoringScenario): readonly SessionListItem[] {
  if (scenario !== 'agent-working' && scenario !== 'continuation') {
    return [];
  }

  const at = minutesAgo(scenario === 'agent-working' ? 6 : 40);

  return [
    {
      sessionId: AGENT_SESSION_ID,
      // The title the Runtime gives an agent step Session.
      title: 'Implementation · attempt 1 · Return users to where they were',
      providerId: 'claude',
      providerTitle: 'Claude',
      modelId: 'claude-sonnet',
      modelTitle: 'Sonnet 5',
      readiness: scenario === 'agent-working' ? 'busy' : 'ready',
      createdAt: minutesAgo(scenario === 'agent-working' ? 25 : 100),
      updatedAt: at,
      lastActivityAt: at,
      association: { kind: 'specification', specId: SPEC, taskIds: [TASK] },
      agentStep: {
        stepId: 'implement',
        stepTitle: 'Implementation',
        attempt: 1,
        taskId: TASK,
        taskTitle: 'Return users to where they were',
      },
    },
  ];
}

const TASK_STATUS = {
  draft: { id: 'draft', label: 'Draft', lifecycle: 'pending' },
  ready: { id: 'ready', label: 'Ready', lifecycle: 'pending' },
  inProgress: { id: 'in-progress', label: 'In progress', lifecycle: 'in_progress' },
} as const;

/** The Task's status as the Specification's grouping names it. */
const statusOf = (scenario: AuthoringScenario) =>
  isDraft(scenario)
    ? TASK_STATUS.draft
    : RUNNING.includes(scenario)
      ? TASK_STATUS.inProgress
      : TASK_STATUS.ready;

export function taskResponse(
  scenario: AuthoringScenario,
  projection?: WorkflowActionProjection,
): SpecificationTaskResponse {
  const base = createTaskDetailFixture('not-started').response;
  const work = base.snapshot?.sections.work;

  return {
    ...base,
    task: {
      id: TASK,
      title: 'Return users to where they were',
      status: statusOf(scenario),
    },
    resource: taskResource(scenario),
    ...(base.snapshot
      ? {
          snapshot: {
            ...base.snapshot,
            specification: { id: SPEC, title: 'Single sign-on' },
            taskType: { id: 'ui', label: 'UI' },
            sections: {
              ...base.snapshot.sections,
              ...(work?.state === 'available'
                ? {
                    work: {
                      ...work,
                      data: {
                        ...work.data,
                        definition: buildDefinition(
                          work.data,
                          projection ?? (isDraft(scenario) ? undefined : taskProjection(scenario)),
                        ),
                      },
                    },
                  }
                : {}),
            },
            summary:
              'Return users to the project, document and scroll position they had open before the identity provider redirected them away.',
          },
        }
      : {}),
  };
}

const documentTree: TaskDocumentTree = {
  taskId: TASK,
  registryRevision: 'reg-1',
  capabilities: { save: true, organize: true },
  documents: [
    {
      id: 'task',
      path: 'task.md',
      type: 'task',
      classification: 'registered',
      required: true,
      file: { kind: 'text', mediaType: 'text/markdown', size: 400, revision: 'f1', editable: true },
    },
    {
      id: 'screens',
      path: 'screens.md',
      type: 'notes',
      classification: 'registered',
      required: false,
      file: { kind: 'text', mediaType: 'text/markdown', size: 200, revision: 'f2', editable: true },
    },
  ],
};

type WireTask = SpecificationWorkspaceResponse['sections']['tasks'] extends infer S
  ? S extends { state: 'available'; data: { groups: (infer G)[] } }
    ? G extends { tasks: (infer T)[] }
      ? T
      : never
    : never
  : never;

function row(
  id: string,
  title: string,
  status: { id: string; label: string; lifecycle: WireTask['status']['lifecycle'] },
  type: string,
  dependsOn: string[] = [],
): WireTask {
  return { id, title, status, type: { id: type.toLowerCase(), title: type }, dependsOn };
}

const draft = { id: 'draft', label: 'Draft', lifecycle: 'pending' } as const;
const completed = { id: 'completed', label: 'Completed', lifecycle: 'completed' } as const;
const cancelled = { id: 'cancelled', label: 'Cancelled', lifecycle: 'blocked' } as const;

interface WireGroup {
  readonly id: string;
  readonly name: string;
  readonly summary: 'row' | 'compact';
  readonly collapsed: boolean;
  readonly tasks: WireTask[];
}

/** The draft Task among the Specification's other drafts, a Task on hold and a cancelled one. */
function draftGroups(): WireGroup[] {
  return [
    {
      id: 'needs-approval',
      name: 'Needs approval',
      summary: 'row',
      collapsed: false,
      tasks: [
        row('t-02', 'Token exchange endpoint and session cookie', draft, 'Backend', ['t-01']),
        row(TASK, 'Return users to where they were', draft, 'UI', ['t-02', 't-03']),
      ],
    },
    {
      id: 'ready',
      name: 'Ready to start',
      summary: 'row',
      collapsed: false,
      tasks: [
        row(
          't-07',
          'Rate-limit session refresh',
          { id: 'ready', label: 'Ready', lifecycle: 'pending' },
          'Backend',
          [TASK],
        ),
      ],
    },
    {
      id: 'done',
      name: 'Done',
      summary: 'compact',
      collapsed: false,
      tasks: [row('t-01', 'Evaluate identity provider SDKs', completed, 'Spike')],
    },
    {
      id: 'held',
      name: 'On hold or cancelled',
      summary: 'compact',
      collapsed: true,
      tasks: [
        row(
          't-03',
          'Sign-in button and provider redirect',
          { id: 'on-hold', label: 'On hold', lifecycle: 'blocked' },
          'UI',
        ),
        row('t-05', 'Audit log of sign-in events', cancelled, 'Backend'),
      ],
    },
  ];
}

/**
 * An approved Task (started or not): its dependencies t-02 and t-03 are done, as they must be
 * before it starts, and t-07 waits for it.
 */
function approvedGroups(scenario: AuthoringScenario): WireGroup[] {
  const self = row(TASK, 'Return users to where they were', statusOf(scenario), 'UI', [
    't-02',
    't-03',
  ]);
  const running = RUNNING.includes(scenario);

  return [
    running
      ? { id: 'in-progress', name: 'In progress', summary: 'row', collapsed: false, tasks: [self] }
      : { id: 'ready', name: 'Ready to start', summary: 'row', collapsed: false, tasks: [self] },
    {
      id: 'waiting',
      name: 'Waiting',
      summary: 'row',
      collapsed: false,
      tasks: [
        row(
          't-07',
          'Rate-limit session refresh',
          { id: 'waiting', label: 'Waiting', lifecycle: 'pending' },
          'Backend',
          [TASK],
        ),
      ],
    },
    {
      id: 'done',
      name: 'Done',
      summary: 'compact',
      collapsed: true,
      tasks: [
        row('t-01', 'Evaluate identity provider SDKs', completed, 'Spike'),
        row('t-02', 'Token exchange endpoint and session cookie', completed, 'Backend', ['t-01']),
        row('t-03', 'Sign-in button and provider redirect', completed, 'UI', ['t-02']),
      ],
    },
    {
      id: 'cancelled',
      name: 'Cancelled',
      summary: 'compact',
      collapsed: true,
      tasks: [row('t-05', 'Audit log of sign-in events', cancelled, 'Backend')],
    },
  ];
}

type ActiveWorks = Extract<
  SpecificationWorkspaceResponse['sections']['tasks'],
  { state: 'available' }
>['data']['activeWorks'];

/** The Task's open attempt as the Specification's NOW reads it: the owner's, or the agent's. */
function activeWorksOf(scenario: AuthoringScenario): ActiveWorks {
  const common = {
    taskId: TASK,
    taskTitle: 'Return users to where they were',
    step: { id: 'implement', title: 'Implementation' },
    attempt: 1,
  };
  switch (scenario) {
    case 'started':
      return [
        {
          ...common,
          state: 'owner-working',
          needsOwner: false,
          actor: { actorId: 'user:dominik' },
          activityAt: minutesAgo(60 * 20),
        },
      ];
    case 'agent-working':
      return [
        {
          ...common,
          state: 'working',
          needsOwner: false,
          actor: {
            provider: 'claude',
            providerTitle: 'Claude',
            model: 'claude-sonnet',
            modelTitle: 'Sonnet 5',
          },
          activityAt: minutesAgo(6),
          sessionId: AGENT_SESSION_ID,
        },
      ];
    default:
      return [];
  }
}

/** The Runtime's progress over the groups: done of those not cancelled, on hold named apart. */
function progressOf(groups: readonly WireGroup[]) {
  const all = groups.flatMap((group) => group.tasks);
  const count = (id: string) => all.filter((task) => task.status.id === id).length;

  return {
    completed: count('completed'),
    total: all.length - count('cancelled'),
    cancelled: count('cancelled'),
    onHold: count('on-hold'),
  };
}

/** The workspace read of Single sign-on, wire format (the real mapper and route render it). */
export async function workspaceResponse(
  scenario: AuthoringScenario,
): Promise<SpecificationWorkspaceResponse> {
  const base = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
  const empty = scenario === 'empty-specification';
  const groups = empty ? [] : isDraft(scenario) ? draftGroups() : approvedGroups(scenario);

  return {
    ...base,
    specification: {
      ...base.specification,
      id: SPEC,
      title: 'Single sign-on',
      summary:
        'Employees sign in through the company identity provider and return to the project they had open.',
      preparationState: empty ? 'empty' : 'prepared',
    },
    sections: {
      ...base.sections,
      documents: {
        state: 'available',
        data: {
          overviewDocumentId: 'overview',
          items: [
            { id: 'overview', title: 'Overview', filename: 'overview.md', kind: 'overview' },
            { id: 'ux', title: 'UX', filename: 'ux.md', kind: 'ux' },
            {
              id: 'requirements',
              title: 'Requirements',
              filename: 'requirements.md',
              kind: 'requirements',
            },
          ],
        },
      },
      // The Task's agent Session, as the Specification lists it (the Now block reads its titles).
      sessions: {
        state: 'available',
        data: {
          items: taskAgentSessions(scenario).map((session) => ({
            id: session.sessionId,
            ...(session.title ? { title: session.title } : {}),
            taskIds: [TASK],
            status: session.readiness === 'busy' ? ('active' as const) : ('quiet' as const),
            providerId: session.providerId,
            ...(session.providerTitle ? { providerTitle: session.providerTitle } : {}),
            ...(session.modelId ? { modelId: session.modelId } : {}),
            ...(session.modelTitle ? { modelTitle: session.modelTitle } : {}),
            updatedAt: session.updatedAt,
            lastActivityAt: session.lastActivityAt,
            ...(session.agentStep ? { agentStep: session.agentStep } : {}),
          })),
          attention: [],
        },
      },
      tasks: {
        state: 'available',
        data: {
          activeWorks: activeWorksOf(scenario),
          recentResults: { items: [], hasMore: false },
          ...progressOf(groups),
          attention: [],
          overview: { rows: [], compact: [] },
          groups,
        },
      },
    },
  };
}

export function authoringApi(scenario: AuthoringScenario): TaskAuthoringApi {
  const pending = () => new Promise<never>(() => undefined);

  return {
    specificationActions: () =>
      Promise.resolve({
        subject: { kind: 'specification', specId: SPEC },
        position: {
          kind: 'not-started',
          preview: {
            workflowId: 'feature',
            version: 3,
            revision: 'r3',
            title: 'Feature specification',
            firstStep: 'requirements',
            firstStepTitle: 'Requirements',
            steps: [{ id: 'requirements', title: 'Requirements', next: ['end'] }],
          },
          next: {
            step: {
              id: 'requirements',
              title: 'Requirements',
              kind: 'work',
              purpose: 'Agree the requirements.',
            },
            human: true,
            agent: { kind: 'unavailable', reason: 'provider-not-chosen' },
          },
        },
        actions: {},
        specification: {
          createTask: allowed,
          taskTypes: [
            {
              id: 'spike',
              title: 'Spike',
              description: 'Time-boxed investigation that ends with a written finding.',
              useWhen: 'Unknowns',
              workflow: {
                id: 'research',
                title: 'Research',
                steps: [{ id: 'spike', title: 'Spike' }],
              },
            },
            {
              id: 'backend',
              title: 'Backend',
              description: 'Server or Engine change, reviewed before it counts as done.',
              useWhen: 'Server work',
              workflow: {
                id: 'build',
                title: 'Build and review',
                steps: [
                  { id: 'design', title: 'Design' },
                  { id: 'implement', title: 'Implementation' },
                  { id: 'review', title: 'Review' },
                ],
              },
            },
            {
              id: 'ui',
              title: 'UI',
              description: 'Screen or component change, designed first and reviewed before done.',
              useWhen: 'UI work',
              // The Task on this screen is a UI Task running Build and review: its type declares
              // that Workflow, so Implementation after Design reads "2 / 3".
              workflow: {
                id: 'build',
                title: 'Build and review',
                steps: [
                  { id: 'design', title: 'Design' },
                  { id: 'implement', title: 'Implementation' },
                  { id: 'review', title: 'Review' },
                ],
              },
            },
          ],
        },
      }),
    taskActions: () => Promise.resolve(taskProjection(scenario)),
    createTask: pending,
    editTask: pending,
    removeTask: pending,
    setStatus: pending,
    documentTree: () => Promise.resolve(documentTree),
    addDocuments: pending,
    operateDocument: pending,
    catalogue: pending,
    searchProjectDocuments: pending,
  };
}

export const taskDocumentApi: DocumentApi = {
  getDocument: (_scope, documentId) =>
    Promise.resolve(
      documentContentFixture({
        id: documentId,
        path: documentId === 'task' ? 'task.md' : `${documentId}.md`,
        title: 'Return users to where they were',
        type: documentId === 'task' ? 'task' : 'notes',
        content:
          documentId === 'task'
            ? '# Return users to where they were\n\n## Goal\n\nAfter a successful sign-in, restore the project, document and scroll position the user had open.\n\n## Acceptance\n\n- The previous route is kept in the sign-in state and restored after the callback.\n- Scroll position and open document tab are restored.\n'
            : '# Screens\n\nReturn-flow screens and their states.\n',
        revision: 'f1',
      }),
    ),
};

/**
 * How the Task's `task.md` stands on the Task screen (#361): `prepared` (written), `initial` (only
 * its initial content, no gate), `needed` (initial, the breakdown's drafts gate needs it), then the
 * Use as scope states: `accept-pending` (the press is answered never), `accept-refused` (another
 * change won), `agent-held` (an agent's uncommitted work holds it) and `archived`.
 */
export type TaskScopeFixture =
  | 'prepared'
  | 'initial'
  | 'needed'
  | 'accept-pending'
  | 'accept-refused'
  | 'agent-held'
  | 'archived';

export const TASK_SCOPE_FIXTURES: readonly TaskScopeFixture[] = [
  'prepared',
  'initial',
  'needed',
  'accept-pending',
  'accept-refused',
  'agent-held',
  'archived',
];

/** `task.md` as SpecFlow generates it: the title and the summary, nothing else. */
const INITIAL_TASK_MD =
  '# Return users to where they were\n\nReturn users to the project, document and scroll position they had open before the identity provider redirected them away.\n';

/** The breakdown's drafts gate needs this Task's `task.md` (the Specification's projection). */
const neededByBreakdown: DocumentRelation = {
  scope: { kind: 'task', specId: SPEC, taskId: TASK },
  documentId: 'task',
  relation: 'needed-to-finish',
  blocksNow: true,
  step: { id: 'breakdown', title: 'Break the solution down', active: true },
  gate: {
    id: 'draft-scopes',
    label: "Each draft Task's task.md is written, or its initial content accepted",
    labelDeclared: true,
    documentType: 'task',
    requiredSections: [],
  },
};

/**
 * The Runtime ports of the Task scope row for one fixture: the document tree with `task.md`'s
 * content state and accept action, Use as scope (accepted: the next tree read has no baseline), the
 * Specification's relation and the initial text of `task.md`.
 */
export function taskScopeApis(
  base: TaskAuthoringApi,
  documents: DocumentApi,
  scope: TaskScopeFixture,
): { readonly authoring: TaskAuthoringApi; readonly documents: DocumentApi } {
  if (scope === 'prepared') {
    return { authoring: base, documents };
  }

  let accepted = false;
  const acceptInitial: Action =
    scope === 'agent-held'
      ? { available: false, reason: 'attempt-commit' }
      : scope === 'archived'
        ? { available: false, reason: 'archived' }
        : { available: true };
  const needed = scope !== 'initial';

  return {
    authoring: {
      ...base,
      documentTree: (...args) =>
        base.documentTree(...args).then((tree) => ({
          ...tree,
          ...(scope === 'archived' ? { capabilities: { save: false, organize: false } } : {}),
          documents: tree.documents.map((document) =>
            document.id === 'task' && !accepted
              ? { ...document, contentState: 'baseline' as const, actions: { acceptInitial } }
              : document,
          ),
        })),
      specificationActions: (...args) =>
        base
          .specificationActions(...args)
          .then((projection) =>
            needed && !accepted
              ? { ...projection, documentRelations: [neededByBreakdown] }
              : projection,
          ),
      operateDocument: () =>
        scope === 'accept-pending'
          ? new Promise<never>(() => undefined)
          : scope === 'accept-refused'
            ? Promise.reject(
                new HttpClientError('busy', {
                  kind: 'http',
                  status: 409,
                  data: { error: 'SPEC_BUSY', message: 'busy' },
                }),
              )
            : Promise.resolve().then(() => {
                accepted = true;

                return {
                  operationId: 'op-accept',
                  revision: 'reg-2',
                  documents: [],
                  removedDocumentIds: [],
                  folders: [],
                  commit: { state: 'committed', sha: 'c0ffee1' },
                };
              }),
    },
    // Accepting changes no text: task.md keeps its initial content.
    documents: {
      getDocument: (...args) =>
        documents
          .getDocument(...args)
          .then((document) =>
            args[1] === 'task' ? { ...document, content: INITIAL_TASK_MD } : document,
          ),
    },
  };
}
