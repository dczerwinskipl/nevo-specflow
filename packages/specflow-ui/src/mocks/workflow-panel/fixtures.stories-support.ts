import type { Ago, Held } from './copy.stories-support';

/*
 * PRESENTATION MOCK ONLY: the Workflow panel's view model and its scenarios. Every fact maps to an
 * existing read (design.md "Data sources"): the workflow summary and position of the action
 * projection, the declared steps (Task: the Task read's `definition.steps` with purpose and
 * transitions; Specification: `outline.steps`, titles and kinds only), the current step's results
 * (`position.exits`, or `outline.next` for the wait step), the hand-off that brought the run here
 * (`handoff`), Return (`actions.return.targets`) and the executed attempts (`/workflow/history`).
 * Where today's reads do not carry a fact, the scenario says so (`results: undefined`).
 */

export type Tone = 'neutral' | 'success' | 'attention';

/** Where a result goes, as the panel reads it against the declared order. */
export type Direction = 'next' | 'forward' | 'back' | 'end';

export interface ResultView {
  readonly label: string;
  readonly tone?: Tone;
  /** The target step's title; `undefined` ends the workflow. */
  readonly to?: string;
  readonly direction: Direction;
}

export type Actor =
  | { readonly kind: 'you' }
  | { readonly kind: 'person'; readonly name: string }
  | { readonly kind: 'agent'; readonly name: string };

/** One finished attempt of a step (history `attempt` item), oldest first. */
export interface AttemptView {
  readonly attempt: number;
  readonly result: ResultView;
  readonly actor: Actor;
  readonly ago: Ago;
  /** Why this attempt happened again: the result or the return that sent the run back here. */
  readonly arrived?: Arrival;
}

export type Arrival =
  | { readonly kind: 'sent-back'; readonly result: string; readonly from: string }
  | { readonly kind: 'returned'; readonly who: Actor; readonly from: string };

export interface StepView {
  readonly id: string;
  readonly title: string;
  readonly kind: 'work' | 'wait';
  /** `done`: before the current step and finished; `todo`: still to come (maybe ran before). */
  readonly state: 'done' | 'current' | 'todo';
  /** The step's purpose. Specification: only the current step's today. */
  readonly goal?: string;
  /** Where its results lead. `undefined`: today's read does not say (Specification, G3). */
  readonly results?: readonly ResultView[];
  /** Its finished attempts, oldest first. */
  readonly attempts: readonly AttemptView[];
}

export interface ReturnTarget {
  readonly step: string;
  readonly title: string;
  readonly feedback: 'required' | 'optional';
}

export interface CurrentView {
  readonly status: 'working' | 'confirm' | 'waiting';
  readonly attempt?: number;
  readonly actor?: Actor;
  readonly since?: Ago;
  /** Why the run is here again (the projection's `handoff`), with the Feedback view behind it. */
  readonly arrived?: Arrival & { readonly ago: Ago };
  /** The agent's result waiting for confirmation (`position.proposal.transition`). */
  readonly proposal?: ResultView;
  readonly wait?: { readonly open: number; readonly total: number };
  /** `actions.return.targets`; absent when the projection offers no Return. */
  readonly returnTargets?: readonly ReturnTarget[];
  readonly held?: Held;
}

export interface PanelScenario {
  readonly subject: 'task' | 'spec';
  /** The Primary's title (the Narrow Back names it). */
  readonly subjectTitle: string;
  readonly workflow: {
    readonly id: string;
    readonly title: string;
    readonly version: number;
    readonly revision: string;
  };
  readonly steps: readonly StepView[];
  readonly currentId: string;
  readonly current: CurrentView;
}

const you: Actor = { kind: 'you' };
const claude: Actor = { kind: 'agent', name: 'Claude Code' };
const codex: Actor = { kind: 'agent', name: 'Codex' };

const toEnd = (label: string, tone: Tone = 'success'): ResultView => ({
  label,
  tone,
  direction: 'end',
});
const to = (label: string, step: string, direction: Direction, tone?: Tone): ResultView => ({
  label,
  to: step,
  direction,
  ...(tone ? { tone } : {}),
});

/* ---------------------------------------------------------------------------------------------- */
/* Task: Build and review (Design → Implementation → Review)                                       */

const TASK_TITLE = 'Token exchange endpoint and session cookie';
const buildAndReview = {
  id: 'build-and-review',
  title: 'Build and review',
  version: 4,
  revision: 'rev-build-4',
};

const design = (attempts: readonly AttemptView[]): StepView => ({
  id: 'design',
  title: 'Design',
  kind: 'work',
  state: 'done',
  goal: 'Agree how the change is built before writing it.',
  results: [to('Design approved', 'Implementation', 'next', 'success')],
  attempts,
});
const reviewResults = [
  toEnd('Approved'),
  to('Changes requested', 'Implementation', 'back', 'attention'),
];

/** The owner's sketch: Implementation attempt 1, the owner works on it. */
const taskSimple: PanelScenario = {
  subject: 'task',
  subjectTitle: TASK_TITLE,
  workflow: buildAndReview,
  currentId: 'implement',
  steps: [
    design([
      {
        attempt: 1,
        result: to('Design approved', 'Implementation', 'next', 'success'),
        actor: you,
        ago: [2, 'day'],
      },
    ]),
    {
      id: 'implement',
      title: 'Implementation',
      kind: 'work',
      state: 'current',
      goal: 'Build it.',
      results: [to('Ready for review', 'Review', 'next')],
      attempts: [],
    },
    {
      id: 'review',
      title: 'Review',
      kind: 'work',
      state: 'todo',
      goal: 'Check the change against the task scope.',
      results: reviewResults,
      attempts: [],
    },
  ],
  current: {
    status: 'working',
    attempt: 1,
    actor: you,
    since: [2, 'hour'],
    returnTargets: [{ step: 'design', title: 'Design', feedback: 'optional' }],
  },
};

/** The ordinary day: the agent works on Implementation attempt 1 (Design approved by you). */
const taskOrdinary: PanelScenario = {
  ...taskSimple,
  steps: [
    design([
      {
        attempt: 1,
        result: to('Design approved', 'Implementation', 'next', 'success'),
        actor: you,
        ago: [2, 'day'],
      },
    ]),
    taskSimple.steps[1]!,
    taskSimple.steps[2]!,
  ],
  current: { ...taskSimple.current, actor: claude, since: [6, 'minute'] },
};

/** Rework: Review asked for changes, the agent works on Implementation attempt 2. */
function taskRework(held?: Held): PanelScenario {
  return {
    ...taskSimple,
    steps: [
      taskSimple.steps[0]!,
      {
        ...taskSimple.steps[1]!,
        attempts: [
          {
            attempt: 1,
            result: to('Ready for review', 'Review', 'next'),
            actor: claude,
            ago: [1, 'day'],
          },
        ],
      },
      {
        ...taskSimple.steps[2]!,
        attempts: [
          {
            attempt: 1,
            result: to('Changes requested', 'Implementation', 'back', 'attention'),
            actor: you,
            ago: [3, 'hour'],
          },
        ],
      },
    ],
    current: {
      status: 'working',
      attempt: 2,
      actor: claude,
      since: [6, 'minute'],
      arrived: { kind: 'sent-back', result: 'Changes requested', from: 'Review', ago: [3, 'hour'] },
      returnTargets: [
        { step: 'design', title: 'Design', feedback: 'optional' },
        { step: 'implement', title: 'Implementation', feedback: 'optional' },
      ],
      ...(held ? { held } : {}),
    },
  };
}

/** Review's result waits for the owner's confirmation; Implementation ran twice. */
const taskConfirm: PanelScenario = {
  ...taskSimple,
  currentId: 'review',
  steps: [
    design([
      {
        attempt: 1,
        result: to('Design approved', 'Implementation', 'next', 'success'),
        actor: you,
        ago: [4, 'day'],
      },
    ]),
    {
      ...taskSimple.steps[1]!,
      state: 'done',
      attempts: [
        {
          attempt: 1,
          result: to('Ready for review', 'Review', 'next'),
          actor: claude,
          ago: [3, 'day'],
        },
        {
          attempt: 2,
          result: to('Ready for review', 'Review', 'next'),
          actor: claude,
          ago: [1, 'day'],
          arrived: { kind: 'sent-back', result: 'Changes requested', from: 'Review' },
        },
      ],
    },
    {
      ...taskSimple.steps[2]!,
      state: 'current',
      attempts: [
        {
          attempt: 1,
          result: to('Changes requested', 'Implementation', 'back', 'attention'),
          actor: you,
          ago: [2, 'day'],
        },
      ],
    },
  ],
  current: {
    status: 'confirm',
    attempt: 2,
    actor: codex,
    since: [40, 'minute'],
    proposal: toEnd('Approved'),
  },
};

/** Stress: long workflow and step titles, rework. */
const taskLongNames: PanelScenario = (() => {
  const base = taskRework();
  const long = {
    design: 'Design of the token exchange and the session cookie lifecycle across providers',
    implement: 'Implementation of the endpoint, cookie refresh and the provider error mapping',
    review: 'Independent review against the acceptance criteria and the security checklist',
  };

  return {
    ...base,
    workflow: {
      ...buildAndReview,
      title: 'Build, independently review and harden a security-relevant change',
    },
    steps: [
      {
        ...base.steps[0]!,
        title: long.design,
        results: [to('Design approved by the owner', long.implement, 'next', 'success')],
        attempts: [
          {
            ...base.steps[0]!.attempts[0]!,
            result: to('Design approved by the owner', long.implement, 'next', 'success'),
          },
        ],
      },
      {
        ...base.steps[1]!,
        title: long.implement,
        results: [to('Ready for the independent review', long.review, 'next')],
      },
      {
        ...base.steps[2]!,
        title: long.review,
        results: [
          toEnd('Approved without changes'),
          to('Changes requested by the reviewer', long.implement, 'back', 'attention'),
        ],
        attempts: [
          {
            ...base.steps[2]!.attempts[0]!,
            result: to('Changes requested by the reviewer', long.implement, 'back', 'attention'),
          },
        ],
      },
    ],
    current: {
      ...base.current,
      arrived: {
        kind: 'sent-back',
        result: 'Changes requested by the reviewer',
        from: long.review,
        ago: [3, 'hour'],
      },
      returnTargets: [
        { step: 'design', title: long.design, feedback: 'optional' },
        { step: 'implement', title: long.implement, feedback: 'optional' },
      ],
    },
  };
})();

/* ---------------------------------------------------------------------------------------------- */
/* Specification: Feature specification (the shipped workflow)                                    */

const SPEC_TITLE = 'Single sign-on';
const featureSpec = {
  id: 'feature-spec',
  title: 'Feature specification',
  version: 3,
  revision: 'rev-spec-3',
};

/** What the definition read (G3) would add for the steps the run is not at. */
const SPEC_DEFINITION: Record<string, { goal: string; results: readonly ResultView[] }> = {
  requirements: {
    goal: 'Collect what the change must achieve and for whom.',
    results: [to('Requirements ready', 'Specification', 'next')],
  },
  specification: {
    goal: 'Describe the behaviour the change delivers.',
    results: [to('Specified', 'Solution', 'next')],
  },
  solution: {
    goal: 'Decide how the change is built.',
    results: [to('Solution ready', 'Break the solution down', 'next')],
  },
  breakdown: {
    goal: 'Split the solution into tasks that can be done one by one.',
    results: [to('Breakdown ready', 'Review the breakdown', 'next')],
  },
  'review-breakdown': {
    goal: 'Check that the tasks cover the solution.',
    results: [
      to('Breakdown approved', 'Waiting for tasks', 'next', 'success'),
      to('Changes requested', 'Break the solution down', 'back', 'attention'),
      to('Solution needs rework', 'Solution', 'back', 'attention'),
    ],
  },
  'wait-for-tasks': {
    goal: 'The tasks are carried out.',
    results: [to('Every task done or cancelled', 'Close', 'next')],
  },
  close: {
    goal: 'Merge the work and archive the specification.',
    results: [toEnd('Closed')],
  },
};

const specStep = (
  id: string,
  title: string,
  state: StepView['state'],
  attempts: readonly AttemptView[],
  kind: StepView['kind'] = 'work',
): StepView => ({ id, title, kind, state, attempts });

function specWaiting(definition: boolean): PanelScenario {
  const steps: StepView[] = [
    specStep('requirements', 'Requirements', 'done', [
      {
        attempt: 1,
        result: to('Requirements ready', 'Specification', 'next'),
        actor: claude,
        ago: [6, 'day'],
      },
    ]),
    specStep('specification', 'Specification', 'done', [
      { attempt: 1, result: to('Specified', 'Solution', 'next'), actor: claude, ago: [5, 'day'] },
    ]),
    specStep('solution', 'Solution', 'done', [
      {
        attempt: 1,
        result: to('Solution ready', 'Break the solution down', 'next'),
        actor: claude,
        ago: [5, 'day'],
      },
    ]),
    specStep('breakdown', 'Break the solution down', 'done', [
      {
        attempt: 1,
        result: to('Breakdown ready', 'Review the breakdown', 'next'),
        actor: claude,
        ago: [4, 'day'],
      },
      {
        attempt: 2,
        result: to('Breakdown ready', 'Review the breakdown', 'next'),
        actor: claude,
        ago: [3, 'day'],
        arrived: { kind: 'sent-back', result: 'Changes requested', from: 'Review the breakdown' },
      },
    ]),
    specStep('review-breakdown', 'Review the breakdown', 'done', [
      {
        attempt: 1,
        result: to('Changes requested', 'Break the solution down', 'back', 'attention'),
        actor: you,
        ago: [4, 'day'],
      },
      {
        attempt: 2,
        result: to('Breakdown approved', 'Waiting for tasks', 'next', 'success'),
        actor: you,
        ago: [3, 'day'],
      },
    ]),
    {
      ...specStep('wait-for-tasks', 'Waiting for tasks', 'current', [], 'wait'),
      goal: SPEC_DEFINITION['wait-for-tasks']!.goal,
      results: SPEC_DEFINITION['wait-for-tasks']!.results,
    },
    specStep('close', 'Close', 'todo', []),
  ];

  return {
    subject: 'spec',
    subjectTitle: SPEC_TITLE,
    workflow: featureSpec,
    currentId: 'wait-for-tasks',
    steps: definition ? withDefinition(steps) : steps,
    current: {
      status: 'waiting',
      wait: { open: 7, total: 12 },
      returnTargets: [
        { step: 'breakdown', title: 'Break the solution down', feedback: 'required' },
        { step: 'review-breakdown', title: 'Review the breakdown', feedback: 'required' },
      ],
    },
  };
}

function withDefinition(steps: readonly StepView[]): StepView[] {
  return steps.map((step) =>
    step.state === 'current' ? step : { ...step, ...SPEC_DEFINITION[step.id] },
  );
}

/** Reached by return: the owner returned the run from the wait to Break the solution down. */
function specByReturn(definition: boolean): PanelScenario {
  const base = specWaiting(false);
  const steps: StepView[] = [
    base.steps[0]!,
    base.steps[1]!,
    base.steps[2]!,
    {
      ...base.steps[3]!,
      state: 'current',
      goal: SPEC_DEFINITION.breakdown!.goal,
      results: SPEC_DEFINITION.breakdown!.results,
    },
    { ...base.steps[4]!, state: 'todo' },
    {
      ...specStep('wait-for-tasks', 'Waiting for tasks', 'todo', [], 'wait'),
      // The wait ended by the owner's return: it has no result of its own.
      attempts: [],
    },
    base.steps[6]!,
  ];

  return {
    ...base,
    currentId: 'breakdown',
    steps: definition ? withDefinition(steps) : steps,
    current: {
      status: 'working',
      attempt: 3,
      actor: claude,
      since: [20, 'minute'],
      arrived: { kind: 'returned', who: you, from: 'Waiting for tasks', ago: [1, 'hour'] },
      returnTargets: [
        { step: 'requirements', title: 'Requirements', feedback: 'required' },
        { step: 'specification', title: 'Specification', feedback: 'required' },
        { step: 'solution', title: 'Solution', feedback: 'required' },
        { step: 'breakdown', title: 'Break the solution down', feedback: 'required' },
      ],
    },
  };
}

/** Branching: the owner reviews the breakdown; three results lead three ways. */
function specReviewBranch(definition: boolean): PanelScenario {
  const base = specWaiting(false);
  const steps: StepView[] = [
    base.steps[0]!,
    base.steps[1]!,
    base.steps[2]!,
    {
      ...base.steps[3]!,
      attempts: [{ ...base.steps[3]!.attempts[0]!, ago: [2, 'hour'] }],
    },
    {
      ...specStep('review-breakdown', 'Review the breakdown', 'current', []),
      goal: SPEC_DEFINITION['review-breakdown']!.goal,
      results: SPEC_DEFINITION['review-breakdown']!.results,
    },
    specStep('wait-for-tasks', 'Waiting for tasks', 'todo', [], 'wait'),
    base.steps[6]!,
  ];

  return {
    ...base,
    currentId: 'review-breakdown',
    steps: definition ? withDefinition(steps) : steps,
    current: {
      status: 'working',
      attempt: 1,
      actor: you,
      since: [30, 'minute'],
      returnTargets: [
        { step: 'solution', title: 'Solution', feedback: 'required' },
        { step: 'breakdown', title: 'Break the solution down', feedback: 'required' },
      ],
    },
  };
}

export const SCENARIOS = [
  'task-ordinary',
  'task-simple',
  'task-rework',
  'task-confirm',
  'task-long-names',
  'spec-waiting',
  'spec-by-return',
  'spec-review-branch',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function scenarioOf(
  scenario: Scenario,
  options: { readonly held?: Held; readonly definition?: boolean } = {},
): PanelScenario {
  const definition = options.definition ?? false;
  switch (scenario) {
    case 'task-ordinary':
      return taskOrdinary;
    case 'task-simple':
      return options.held
        ? { ...taskSimple, current: { ...taskSimple.current, held: options.held } }
        : taskSimple;
    case 'task-rework':
      return taskRework(options.held);
    case 'task-confirm':
      return taskConfirm;
    case 'task-long-names':
      return taskLongNames;
    case 'spec-waiting':
      return specWaiting(definition);
    case 'spec-by-return':
      return specByReturn(definition);
    case 'spec-review-branch':
      return specReviewBranch(definition);
  }
}

export { SPEC_TITLE, TASK_TITLE };
