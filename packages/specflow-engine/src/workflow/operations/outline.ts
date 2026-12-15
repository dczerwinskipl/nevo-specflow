import type { WorkflowDefinition, WorkflowStep } from '../definitions/model';

/**
 * A step of the outline: its id, its title and its 1-based position in the definition's declared
 * order ("Step 2 of 7" is that position, not how many steps the run has done or has left).
 */
export interface OutlineStep {
  readonly step: string;
  readonly title: string;
  readonly position: number;
}

/**
 * A declared step of the outline: an {@link OutlineStep} with its kind (`work`: an agent or a person
 * works on it; `wait`: the run waits for the Specification's Tasks). Display facts only: what the
 * steps mean (for example a phase) is the client's presentation.
 */
export interface OutlineDeclaredStep extends OutlineStep {
  readonly kind: 'work' | 'wait';
}

/**
 * Where a run stands among its workflow's steps, in declared order (display facts; a workflow may
 * loop or branch, so this is no execution order):
 * - `stepCount`: how many steps the workflow declares;
 * - `steps`: every declared step, in declared order, with its kind;
 * - `current`: the step the run is at (active, waiting or ready); absent before the first start and
 *   once the run ended;
 * - `next`: the step a finish of `current` leads to, only when that is certain: every transition of
 *   `current` leads to the same step. Absent when one of them ends the run or they lead to several
 *   steps. Before the first start, the entry step.
 * - `tasksStep`: the first step that declares `produces: tasks`, only when the run is certain to get
 *   there: following `next` from `current` (itself included), or from the entry step before the
 *   first start, arrives at it, so no step on the way branches or can end the run. Absent otherwise
 *   and once the run ended.
 */
export interface WorkflowOutline {
  readonly stepCount: number;
  readonly steps: readonly OutlineDeclaredStep[];
  readonly current?: OutlineStep;
  readonly next?: OutlineStep;
  readonly tasksStep?: OutlineStep;
}

/** Where the run is: before its first start, at a step, or ended. */
export type OutlinePosition =
  | { readonly kind: 'not-started' }
  | { readonly kind: 'at'; readonly step: string }
  | { readonly kind: 'ended' };

function producesTasks(step: WorkflowStep): boolean {
  return step.kind === 'work' && step.annotations.produces === 'tasks';
}

/**
 * The one step every transition of `step` leads to. None when a transition ends the run (the run
 * may stop there) or when two transitions lead to different steps. An escalating transition does
 * not count: it puts the Task on hold instead of moving it on.
 */
export function onlyTarget(step: WorkflowStep): string | undefined {
  let only: string | undefined;
  for (const { target, annotations } of step.transitions) {
    if (annotations.escalate) {
      continue;
    }

    if (target.kind !== 'step' || (only !== undefined && target.step !== only)) {
      return undefined;
    }

    only = target.step;
  }

  return only;
}

/**
 * Whether following only unambiguous successors from `from` arrives at `goal` (`from` counts): no
 * step on the way branches or can end the run. A loop that never reaches `goal` stops at a step
 * already seen.
 */
function certainlyReaches(definition: WorkflowDefinition, from: string, goal: string): boolean {
  const seen = new Set<string>();
  for (let id: string | undefined = from; id !== undefined && !seen.has(id);) {
    if (id === goal) {
      return true;
    }

    seen.add(id);
    const step = definition.steps.find((candidate) => candidate.id === id);
    id = step ? onlyTarget(step) : undefined;
  }

  return false;
}

/** The outline of `definition` for a run at `position`. Generic: no step id is special. */
export function outlineOf(
  definition: WorkflowDefinition,
  position: OutlinePosition,
): WorkflowOutline {
  const steps = definition.steps;
  const at = (index: number): OutlineStep | undefined => {
    const step = steps[index];

    return step ? { step: step.id, title: step.title, position: index + 1 } : undefined;
  };

  const indexOf = (id: string) => steps.findIndex((step) => step.id === id);

  let current: OutlineStep | undefined;
  let next: OutlineStep | undefined;
  let from: string | undefined;
  if (position.kind === 'not-started') {
    next = at(indexOf(definition.entryStep));
    from = definition.entryStep;
  } else if (position.kind === 'at') {
    const index = indexOf(position.step);
    const step = steps[index];
    if (step) {
      current = at(index);
      from = step.id;
      const target = onlyTarget(step);
      next = target === undefined ? undefined : at(indexOf(target));
    }
  }

  const producing = steps.find(producesTasks);
  const tasksStep =
    producing && from !== undefined && certainlyReaches(definition, from, producing.id)
      ? at(indexOf(producing.id))
      : undefined;

  return {
    stepCount: steps.length,
    steps: steps.map((step, index) => ({
      step: step.id,
      title: step.title,
      kind: step.kind,
      position: index + 1,
    })),
    ...(current ? { current } : {}),
    ...(next ? { next } : {}),
    ...(tasksStep ? { tasksStep } : {}),
  };
}
