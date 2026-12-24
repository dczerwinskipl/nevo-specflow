import type {
  WorkflowActionProjection,
  WorkflowActor,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import { agentActor, agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import {
  SPEC,
  TASK,
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import type { InspectorStep } from './inspectorModel';

/*
 * The Workflow inspector's stories: one coherent day per subject. The Task "Build and review"
 * (Design → Implementation → Review), simple or after Review requested changes; the Specification
 * "Feature specification" waiting for 7 of its 12 Tasks, or with the agent's breakdown to confirm.
 */

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const HOUR = 60;
const DAY = 24 * HOUR;

type HistoryItem = WorkflowHistory['items'][number];

function attempt(
  sequence: number,
  step: { readonly id: string; readonly title: string },
  number: number,
  actor: WorkflowActor,
  endedMinutesAgo: number,
  result?: {
    readonly label: string;
    readonly to?: { readonly id: string; readonly title: string };
    readonly fail?: boolean;
    readonly feedback?: string;
  },
): HistoryItem {
  return {
    kind: 'attempt',
    sequence,
    step: step.id,
    stepTitle: step.title,
    attempt: number,
    startedAt: minutesAgo(endedMinutesAgo + 90),
    endedAt: minutesAgo(endedMinutesAgo),
    actor,
    ...(result
      ? {
          outcome: {
            kind: 'transition' as const,
            transition: result.label,
            artifacts: [],
            ...(result.feedback ? { feedback: result.feedback } : {}),
          },
          transitionLabel: result.label,
          ...(result.fail ? { transitionVerdict: 'returns' as const } : {}),
          transitionTarget: result.to
            ? { kind: 'step' as const, step: result.to.id, stepTitle: result.to.title }
            : { kind: 'terminal' as const, outcome: 'completed' as const },
        }
      : {}),
  };
}

/* Task: Build and review --------------------------------------------------------------------- */

const design = { id: 'design', title: 'Design' };
const implement = { id: 'implement', title: 'Implementation' };
const review = { id: 'review', title: 'Review' };
const to = (step: { readonly id: string; readonly title: string }) => ({
  kind: 'step' as const,
  ...step,
});

export const taskSteps: readonly InspectorStep[] = [
  {
    ...design,
    kind: 'work',
    purpose: 'Agree how the change is built before writing it.',
    transitions: [{ label: 'Design approved', to: to(implement) }],
  },
  {
    ...implement,
    kind: 'work',
    purpose: 'Implementation of the change.',
    transitions: [{ label: 'Ready for review', to: to(review) }],
  },
  {
    ...review,
    kind: 'work',
    purpose: 'Review the change against the task.',
    transitions: [
      { label: 'Approved', to: { kind: 'end' } },
      { label: 'Changes requested', verdict: 'returns', to: to(implement) },
    ],
  },
];

const designDone = attempt(1, design, 1, dominik, 2 * DAY, {
  label: 'Design approved',
  to: implement,
});

/** Implementation, the first attempt, the owner working on it. */
export function taskSimple(): {
  projection: WorkflowActionProjection;
  history: WorkflowHistory;
} {
  const projection = taskWorkflowProjection('implement-gate');

  return {
    // The definition's name for the step (the fixture calls it "Implement").
    projection:
      projection.position.kind === 'active'
        ? {
            ...projection,
            position: {
              ...projection.position,
              step: { ...projection.position.step, title: implement.title },
            },
          }
        : projection,
    history: { subject: { kind: 'task', specId: SPEC, taskId: TASK }, items: [designDone] },
  };
}

export const REVIEW_FEEDBACK =
  'The refresh path drops the original return URL when the cookie expires mid-request. Keep it in the state parameter and add a test for the expiry case.';

const reworkHistory: WorkflowHistory = {
  subject: { kind: 'task', specId: SPEC, taskId: TASK },
  items: [
    designDone,
    attempt(2, implement, 1, agentActor, DAY, { label: 'Ready for review', to: review }),
    attempt(3, review, 1, dominik, 3 * HOUR, {
      label: 'Changes requested',
      to: implement,
      fail: true,
      feedback: REVIEW_FEEDBACK,
    }),
  ],
};

/** Implementation again: Review requested changes and the agent works on its second attempt. */
export function taskRework(
  state: 'working' | 'stopping' | 'unknown' | 'return-requested' = 'working',
) {
  return { projection: agentAttemptProjection(state), history: reworkHistory };
}

/** Completed: Review approved the second Implementation, every step is done. */
export function taskCompleted(): {
  projection: WorkflowActionProjection;
  history: WorkflowHistory;
} {
  const projection = taskWorkflowProjection('implement-gate');

  return {
    projection: {
      ...projection,
      position: { kind: 'terminal', outcome: 'completed' },
      actions: {},
    },
    history: {
      ...reworkHistory,
      items: [
        ...reworkHistory.items,
        attempt(4, implement, 2, agentActor, 2 * HOUR, { label: 'Ready for review', to: review }),
        attempt(5, review, 2, dominik, HOUR, { label: 'Approved' }),
      ],
    },
  };
}

/* Specification: Feature specification -------------------------------------------------------- */

const specOutline = [
  { step: 'requirements', title: 'Requirements' },
  { step: 'specification', title: 'Specification' },
  { step: 'solution', title: 'Solution' },
  { step: 'breakdown', title: 'Break the solution down' },
  { step: 'review-breakdown', title: 'Review the breakdown' },
  { step: 'wait-for-tasks', title: 'Waiting for tasks' },
  { step: 'close', title: 'Close' },
] as const;

const outline = (current?: string): NonNullable<WorkflowActionProjection['outline']> => ({
  stepCount: specOutline.length,
  steps: specOutline.map((step, index) => ({
    ...step,
    kind: step.step === 'wait-for-tasks' ? ('wait' as const) : ('work' as const),
    position: index + 1,
  })),
  ...(current
    ? {
        current: {
          step: current,
          title: specOutline.find((step) => step.step === current)!.title,
          position: specOutline.findIndex((step) => step.step === current) + 1,
        },
      }
    : {}),
});

const specStep = (id: string) => {
  const found = specOutline.find((step) => step.step === id)!;

  return { id: found.step, title: found.title };
};

function specHistory(until: number): WorkflowHistory {
  const results = [
    'Requirements ready',
    'Specified',
    'Solution ready',
    'Breakdown ready',
    'Breakdown approved',
  ];
  const items = specOutline.slice(0, until).flatMap((step, index): HistoryItem[] => {
    const next = specOutline[index + 1]!;
    const ended = (6 - index) * DAY;

    return [
      attempt(index + 1, specStep(step.step), 1, index < 2 ? dominik : agentActor, ended, {
        label: results[index]!,
        to: specStep(next.step),
      }),
    ];
  });

  return { subject: { kind: 'specification', specId: SPEC }, items };
}

/** Waiting for tasks: 5 of 12 done; Return to Break the solution down or Review the breakdown. */
export function specWaiting(): {
  projection: WorkflowActionProjection;
  history: WorkflowHistory;
} {
  const base = specificationWorkflowProjection('waiting');

  return {
    projection: {
      ...base,
      position: {
        kind: 'waiting',
        step: {
          id: 'wait-for-tasks',
          title: 'Waiting for tasks',
          kind: 'wait',
          purpose: 'The tasks are carried out.',
        },
        blockingTasks: { count: 7, ids: ['t-04', 't-06', 't-07', 't-08', 't-09', 't-11', 't-12'] },
        totalTasks: 12,
      },
      outline: outline('wait-for-tasks'),
      actions: {
        return: {
          targets: [
            {
              step: 'breakdown',
              title: 'Break the solution down',
              label: 'Add or change Tasks',
              feedback: 'optional',
            },
            { step: 'review-breakdown', title: 'Review the breakdown', feedback: 'optional' },
          ],
        },
      },
    },
    history: specHistory(5),
  };
}

/** The agent's breakdown waits for the owner's Confirm or Reject. */
export function specConfirm(): {
  projection: WorkflowActionProjection;
  history: WorkflowHistory;
} {
  return {
    projection: { ...agentAttemptProjection('confirmation'), outline: outline('breakdown') },
    history: specHistory(3),
  };
}
