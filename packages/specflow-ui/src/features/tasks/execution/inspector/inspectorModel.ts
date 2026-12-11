import type {
  WorkflowActionProjection,
  WorkflowHistory,
  WorkflowOutline,
} from '@nevo/specflow-contracts/workflow';
import type { SpecificationTaskResponse } from '@nevo/specflow-contracts/tasks';
import { agentStageOf } from '../agent/agentAttempt';

/**
 * The Workflow inspector's reading of one subject (spec §5.7, B3 "Inspector"): where the run is,
 * what can happen next from there, the path it actually took and the definition's steps. Pure
 * presentation over existing reads (the subject's projection, its `/workflow/history`, and the
 * steps: the Specification projection's `outline.steps`, a Task read's definition section). It
 * never draws the steps as progress and never derives a rule: who may do what stays the
 * projection's.
 */

/** A declared step as the inspector lists it, in declared order. */
export interface InspectorStep {
  readonly id: string;
  readonly title: string;
  /** Only the Specification outline carries it (`wait`: the run waits for the Tasks). */
  readonly kind?: 'work' | 'wait';
  /** Where the step's results lead (a Task definition carries them; the outline does not). */
  readonly transitions?: readonly InspectorTransitionTarget[];
}

export interface InspectorTransitionTarget {
  readonly label: string;
  /** The target step's title, or `end` when the transition ends the run. */
  readonly to: { readonly kind: 'step'; readonly title: string } | { readonly kind: 'end' };
}

/** The Specification outline's steps (B3). */
export function outlineSteps(outline: WorkflowOutline | undefined): readonly InspectorStep[] {
  return (outline?.steps ?? []).map((step) => ({
    id: step.step,
    title: step.title || step.step,
    kind: step.kind,
  }));
}

type TaskWork = Extract<
  NonNullable<SpecificationTaskResponse['snapshot']>['sections']['work'],
  { state: 'available' }
>['data'];

/** A Task read's definition section: its steps with where each result leads. */
export function definitionSteps(work: TaskWork | undefined): readonly InspectorStep[] {
  return (work?.definition.steps ?? []).map(({ step, transitions }) => ({
    id: step.id,
    title: step.title ?? step.id,
    transitions: transitions.map((transition) => ({
      label: transition.label ?? transition.result ?? transition.id,
      to:
        transition.target.kind === 'step'
          ? {
              kind: 'step' as const,
              title: transition.target.step.title ?? transition.target.step.id,
            }
          : { kind: 'end' as const },
    })),
  }));
}

/** Where the run is now. */
export type WhereNow =
  | {
      readonly kind: 'step';
      readonly id: string;
      readonly title: string;
      /** 1-based declared position and the step count, when the steps are known. */
      readonly position?: { readonly index: number; readonly total: number };
      readonly wait: boolean;
      readonly purpose?: string;
      /** The step is not started yet (ready, not started, blocked). */
      readonly upcoming: boolean;
    }
  | { readonly kind: 'terminal'; readonly outcome: string };

export function whereNow(
  projection: WorkflowActionProjection,
  steps: readonly InspectorStep[],
): WhereNow | undefined {
  const { position } = projection;
  if (position.kind === 'terminal') {
    return { kind: 'terminal', outcome: position.outcome };
  }

  const current =
    position.kind === 'active' ||
    position.kind === 'awaiting-confirmation' ||
    position.kind === 'waiting'
      ? { step: position.step, upcoming: false }
      : position.next
        ? { step: position.next.step, upcoming: true }
        : undefined;
  if (!current) {
    return undefined;
  }

  const index = steps.findIndex((step) => step.id === current.step.id);
  const purpose = current.step.purpose?.trim();

  return {
    kind: 'step',
    id: current.step.id,
    title: current.step.title || current.step.id,
    ...(index >= 0 ? { position: { index: index + 1, total: steps.length } } : {}),
    wait: current.step.kind === 'wait',
    ...(purpose ? { purpose } : {}),
    upcoming: current.upcoming,
  };
}

/** One way on from where the run is now. */
export type NextTransition =
  | {
      /** A result of the active step: whoever finishes the step chooses it. */
      readonly kind: 'result';
      readonly label: string;
      readonly to: InspectorTransitionTarget['to'];
    }
  /** The agent's proposed result, taken once the owner confirms it. */
  | {
      readonly kind: 'proposal';
      readonly label: string;
      readonly to: InspectorTransitionTarget['to'];
    }
  /** The wait step goes on by itself once every Task is done or cancelled. */
  | {
      readonly kind: 'automatic';
      readonly to?: string;
      readonly openTasks: number;
    };

function targetOf(
  target: { readonly kind: 'step' } | { readonly kind: 'terminal' },
  title: string | undefined,
  step: string | undefined,
): InspectorTransitionTarget['to'] {
  return target.kind === 'step' ? { kind: 'step', title: title ?? step ?? '' } : { kind: 'end' };
}

/**
 * The transitions the run can take from where it is now, from the projection alone: the active
 * step's results (`position.exits`), the result waiting for confirmation, or the wait step's own
 * way on (`outline.next`, the Specification's). A step not started yet has none here.
 */
export function nextTransitions(projection: WorkflowActionProjection): readonly NextTransition[] {
  const { position } = projection;
  switch (position.kind) {
    case 'active':
      return position.exits.map((exit) => ({
        kind: 'result',
        label: exit.label ?? exit.result ?? exit.id,
        to: targetOf(
          exit.target,
          exit.targetTitle,
          exit.target.kind === 'step' ? exit.target.step : undefined,
        ),
      }));
    case 'awaiting-confirmation': {
      const exit = position.proposal.transition;

      return [
        {
          kind: 'proposal',
          label: exit.label ?? exit.result ?? exit.id,
          to: targetOf(
            exit.target,
            exit.targetTitle,
            exit.target.kind === 'step' ? exit.target.step : undefined,
          ),
        },
      ];
    }

    case 'waiting':
      return [
        {
          kind: 'automatic',
          ...(projection.outline?.next ? { to: projection.outline.next.title } : {}),
          openTasks: position.blockingTasks.count,
        },
      ];
    default:
      return [];
  }
}

/**
 * Why Return cannot be sent now, when the projection offers it. The Now block took its ⋯ menu away
 * in the same states; here Return stays visible with the reason (explain before action).
 */
export type ReturnHeld =
  'stale' | 'attempt-commit' | 'agent-stopping' | 'outcome-unknown' | 'return-requested';

export function returnHeld(
  projection: WorkflowActionProjection,
  stale: boolean,
): ReturnHeld | undefined {
  if (stale) {
    return 'stale';
  }

  if (projection.attemptCommit !== undefined || projection.actions.return?.unavailable) {
    return 'attempt-commit';
  }

  const view = projection.agentAttempt;
  if (projection.position.kind !== 'active' || !view) {
    return undefined;
  }

  const request = view.returnRequest;
  if (request?.state === 'requested' && request.appliesOn !== 'next-action') {
    return 'return-requested';
  }

  const stage = agentStageOf(view).stage;

  return stage === 'stopping'
    ? 'agent-stopping'
    : stage === 'unknown'
      ? 'outcome-unknown'
      : undefined;
}

/** One entry of the path the run actually took, oldest first. */
export type PathEntry =
  | {
      readonly kind: 'step';
      readonly key: string;
      readonly title: string;
      /** The attempt number when the step ran more than once. */
      readonly attempt?: number;
      readonly current: boolean;
    }
  | { readonly kind: 'return'; readonly key: string; readonly to: string };

/**
 * The executed history as a path (repeats numbered by their attempt, the owner's returns said as
 * such). The entry the run is at now is marked: the active, waiting or confirming attempt.
 */
export function pathSoFar(
  history: WorkflowHistory,
  projection: WorkflowActionProjection,
): readonly PathEntry[] {
  const { position } = projection;
  const now =
    position.kind === 'active' || position.kind === 'awaiting-confirmation'
      ? { step: position.step.id, attempt: position.attempt.number }
      : position.kind === 'waiting'
        ? { step: position.step.id, attempt: undefined }
        : undefined;
  const items = [...history.items].sort((a, b) => a.sequence - b.sequence);
  // A return names its target step by the title the history records for it.
  const titleOf = (step: string) => {
    for (const item of items) {
      if (item.kind === 'attempt' && item.step === step && item.stepTitle) {
        return item.stepTitle;
      }
    }

    return step;
  };

  const lastOfNow = now
    ? items.findLast(
        (item) =>
          item.kind === 'attempt' &&
          item.step === now.step &&
          (now.attempt === undefined || item.attempt === now.attempt),
      )
    : undefined;

  return items.map((item): PathEntry => {
    if (item.kind === 'return') {
      return { kind: 'return', key: `return-${String(item.sequence)}`, to: titleOf(item.to) };
    }

    return {
      kind: 'step',
      key: `${item.step}-${String(item.attempt)}-${String(item.sequence)}`,
      title: item.stepTitle || item.step,
      ...(item.attempt > 1 ? { attempt: item.attempt } : {}),
      current: item === lastOfNow,
    };
  });
}
