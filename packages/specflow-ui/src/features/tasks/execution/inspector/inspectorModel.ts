import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection, WorkflowOutline } from '@nevo/specflow-contracts/workflow';
import type { SpecificationTaskResponse } from '@nevo/specflow-contracts/tasks';
import { agentStageOf } from '../agent/agentAttempt';
import { transitionLabel } from '../presentation';

/**
 * The Workflow inspector's sources (spec §5.7, B3 "Inspector"): the declared steps (the
 * Specification projection's `outline.steps`, a Task read's definition section), where the run is
 * and why Return waits. Pure presentation over existing reads; who may do what stays the
 * projection's.
 */

/** Where a result leads: a declared step (by id, for its direction) or the end of the workflow. */
export type InspectorTarget =
  { readonly kind: 'step'; readonly id: string; readonly title: string } | { readonly kind: 'end' };

export interface InspectorTransitionTarget {
  readonly label: string;
  /** What the result says about the work the step judged; absent when nothing. */
  readonly verdict?: TransitionVerdict;
  readonly to: InspectorTarget;
}

/** A declared step as the inspector lists it, in declared order. */
export interface InspectorStep {
  readonly id: string;
  readonly title: string;
  readonly kind?: 'work' | 'wait';
  /** The step's goal: a Task definition carries it for every step, the outline for none. */
  readonly purpose?: string;
  /** Where the step's results lead (a Task definition carries them; the outline does not). */
  readonly transitions?: readonly InspectorTransitionTarget[];
}

/** The Specification outline's steps (B3): titles and kinds only. */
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

/** A Task read's definition section: its steps, their goals and where each result leads. */
export function definitionSteps(work: TaskWork | undefined): readonly InspectorStep[] {
  return (work?.definition.steps ?? []).map(({ step, transitions }) => {
    const purpose = step.purpose?.trim();

    return {
      id: step.id,
      title: step.title ?? step.id,
      kind: step.executors.length === 0 ? ('wait' as const) : ('work' as const),
      ...(purpose ? { purpose } : {}),
      transitions: transitions.map((transition) => ({
        label: transitionLabel(transition),
        ...(transition.verdict ? { verdict: transition.verdict } : {}),
        to:
          transition.target.kind === 'step'
            ? {
                kind: 'step' as const,
                id: transition.target.step.id,
                title: transition.target.step.title ?? transition.target.step.id,
              }
            : { kind: 'end' as const },
      })),
    };
  });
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
