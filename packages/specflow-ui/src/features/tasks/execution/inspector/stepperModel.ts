import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import type {
  ResultAnswer,
  WorkflowActionProjection,
  WorkflowActor,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import type { FeedbackRef } from '../feedback/feedbackRef';
import { returnsWork, transitionLabel } from '../presentation';
import { whereNow, type InspectorStep, type InspectorTarget } from './inspectorModel';

/**
 * The Workflow panel as one vertical stepper (owner's visual review and its simplification,
 * 2026-12-11): the declared steps in order, each done, current or still to come, with the attempts
 * the history recorded for it. Results are information, never operations: where each leads and in
 * which direction against the declared order. Pure derivation over the projection, the declared
 * steps and `/workflow/history`; the declared order is a display fact, never progress (a workflow
 * may loop or branch).
 */

/** Where a result leads against the declared order. */
export type Direction = 'next' | 'forward' | 'back' | 'end';

export interface StepperResult {
  readonly label: string;
  /** Absent when the record does not say where it went. */
  readonly to?: InspectorTarget;
  readonly direction: Direction;
  /** The result returns the work (Changes requested): the attention tone. */
  readonly attention: boolean;
}

/** Why an attempt ran again: the result or the return that sent the run back to its step. */
export type Arrival =
  | { readonly kind: 'sent-back'; readonly result: string; readonly from: string }
  | { readonly kind: 'returned'; readonly from?: string }
  | { readonly kind: 'rejected' };

/** How a finished attempt ended. */
export type AttemptEnd =
  | { readonly kind: 'result'; readonly result: StepperResult }
  | { readonly kind: 'rejected'; readonly by: WorkflowActor }
  | { readonly kind: 'returned'; readonly to: string }
  | { readonly kind: 'abandoned' }
  | { readonly kind: 'taken-over' }
  | { readonly kind: 'ended' };

export interface StepperAttempt {
  readonly attempt: number;
  readonly end: AttemptEnd;
  readonly actor?: WorkflowActor;
  /** When it ended (its start when the history records no end). */
  readonly at: string;
  readonly arrived?: Arrival;
}

export interface StepperStep {
  readonly id: string;
  readonly title: string;
  /** `done`: before the current step and finished before; `todo`: still to come (maybe ran before). */
  readonly state: 'done' | 'current' | 'todo';
  readonly purpose?: string;
  /** Where its results lead; absent when the read does not say (the Specification's steps). */
  readonly results?: readonly StepperResult[];
  /**
   * Its finished attempts, oldest first (the current step's earlier ones); without those older than
   * the history read returns.
   */
  readonly attempts: readonly StepperAttempt[];
}

/** The step the run is at: only what explains the situation. */
export interface CurrentStep {
  readonly status: 'working' | 'confirm' | 'waiting' | 'upcoming';
  readonly attempt?: { readonly number: number; readonly actor: WorkflowActor };
  /** Why the run is at this step again (the projection's hand-off), from a second attempt on. */
  readonly arrived?: {
    readonly reason?: string;
    readonly attention: boolean;
    readonly feedback?: FeedbackRef;
  };
  /** The agent's result waiting for the owner's Confirm or Reject. */
  readonly proposal?: StepperResult;
  /** They answered: it is saved and applied after the agent in the checkout (ADR 0049). */
  readonly answered?: ResultAnswer['decision'];
  readonly wait?: { readonly open: number };
}

export interface Stepper {
  readonly steps: readonly StepperStep[];
  readonly currentId?: string;
  readonly current?: CurrentStep;
  readonly terminal?: string;
}

type HistoryItem = WorkflowHistory['items'][number];
type AttemptItem = Extract<HistoryItem, { kind: 'attempt' }>;

const text = (value: string | undefined) => (value?.trim() ? value : undefined);

function directionOf(
  order: readonly string[],
  from: string,
  to: InspectorTarget | undefined,
): Direction {
  if (!to) {
    return 'forward';
  }

  if (to.kind === 'end') {
    return 'end';
  }

  const fromIndex = order.indexOf(from);
  const toIndex = order.indexOf(to.id);
  if (fromIndex < 0 || toIndex < 0) {
    return 'forward';
  }

  return toIndex <= fromIndex ? 'back' : toIndex === fromIndex + 1 ? 'next' : 'forward';
}

function resultOf(
  order: readonly string[],
  from: string,
  label: string,
  to: InspectorTarget | undefined,
  verdict: TransitionVerdict | undefined,
): StepperResult {
  return {
    label,
    ...(to ? { to } : {}),
    direction: directionOf(order, from, to),
    attention: returnsWork(verdict),
  };
}

/** Why an attempt of a step from its second on ran again, from the record before it. */
function arrivalOf(
  item: AttemptItem,
  previous: HistoryItem | undefined,
  before: AttemptItem | undefined,
): Arrival | undefined {
  if (item.attempt < 2 || !previous) {
    return undefined;
  }

  if (previous.kind === 'return') {
    return { kind: 'returned', ...(before ? { from: before.stepTitle || before.step } : {}) };
  }

  if (previous.outcome?.kind === 'returned') {
    return { kind: 'returned', from: previous.stepTitle || previous.step };
  }

  if (previous.step === item.step && previous.confirmation?.state === 'rejected') {
    return { kind: 'rejected' };
  }

  if (previous.transitionTarget?.kind === 'step' && previous.transitionTarget.step === item.step) {
    return {
      kind: 'sent-back',
      result:
        previous.transitionLabel ??
        (previous.outcome?.kind === 'transition'
          ? transitionLabel({ id: previous.outcome.transition, result: previous.outcome.result })
          : previous.stepTitle),
      from: previous.stepTitle || previous.step,
    };
  }

  return undefined;
}

function endOf(
  item: AttemptItem,
  order: readonly string[],
  titleOf: (step: string) => string,
): AttemptEnd {
  if (item.confirmation?.state === 'rejected') {
    return { kind: 'rejected', by: item.confirmation.actor };
  }

  const outcome = item.outcome;
  switch (outcome?.kind) {
    case 'transition': {
      const target = item.transitionTarget;
      const to: InspectorTarget | undefined =
        target?.kind === 'step'
          ? { kind: 'step', id: target.step, title: target.stepTitle || target.step }
          : target
            ? { kind: 'end' }
            : undefined;
      const label =
        item.transitionLabel ?? transitionLabel({ id: outcome.transition, result: outcome.result });

      return {
        kind: 'result',
        result: resultOf(order, item.step, label, to, item.transitionVerdict),
      };
    }

    case 'returned':
      return { kind: 'returned', to: titleOf(outcome.to) };
    case 'abandoned':
      return { kind: 'abandoned' };
    case 'taken-over':
      return { kind: 'taken-over' };
    default:
      return { kind: 'ended' };
  }
}

/** The finished attempts of every step, oldest first, without the attempt the run is at now. */
function finishedAttempts(
  history: WorkflowHistory | undefined,
  now: { readonly step: string; readonly attempt: number } | undefined,
  order: readonly string[],
  titleOf: (step: string) => string,
): ReadonlyMap<string, readonly StepperAttempt[]> {
  const byStep = new Map<string, StepperAttempt[]>();
  const items = [...(history?.items ?? [])].sort((a, b) => a.sequence - b.sequence);
  let lastAttempt: AttemptItem | undefined;
  items.forEach((item, index) => {
    if (item.kind !== 'attempt') {
      return;
    }

    const before = lastAttempt;
    lastAttempt = item;
    // A wait step has no attempt number; its open attempt is dropped as unfinished below.
    const isNow = item.step === now?.step && item.attempt === now.attempt;
    if (isNow || (item.endedAt === undefined && item.outcome === undefined)) {
      return;
    }

    const arrived = arrivalOf(item, items[index - 1], before);
    const list = byStep.get(item.step) ?? [];
    list.push({
      attempt: item.attempt,
      end: endOf(item, order, titleOf),
      ...(item.actor ? { actor: item.actor } : {}),
      at: item.endedAt ?? item.startedAt,
      ...(arrived ? { arrived } : {}),
    });
    byStep.set(item.step, list);
  });

  return byStep;
}

/** Why the run is at its step again, from the projection's hand-off. */
function arrivalFromHandoff(projection: WorkflowActionProjection): CurrentStep['arrived'] {
  const handoff = projection.handoff;
  if (!handoff) {
    return undefined;
  }

  if (handoff.kind === 'return') {
    return {
      attention: false,
      ...(text(handoff.feedback) ? { feedback: { returnedAt: handoff.at } } : {}),
    };
  }

  return {
    reason: handoff.label ?? transitionLabel({ id: handoff.transition, result: handoff.result }),
    attention: returnsWork(handoff.verdict),
    ...(text(handoff.feedback)
      ? { feedback: { step: handoff.from.step, attempt: handoff.from.attempt } }
      : {}),
  };
}

function currentOf(projection: WorkflowActionProjection, order: readonly string[]): CurrentStep {
  const { position } = projection;
  switch (position.kind) {
    case 'active': {
      const arrived = position.attempt.number > 1 ? arrivalFromHandoff(projection) : undefined;

      return {
        status: 'working',
        attempt: { number: position.attempt.number, actor: position.attempt.actor },
        ...(arrived ? { arrived } : {}),
      };
    }

    case 'awaiting-confirmation': {
      const exit = position.proposal.transition;

      return {
        status: 'confirm',
        ...(position.answer?.state === 'saved' ? { answered: position.answer.decision } : {}),
        attempt: { number: position.attempt.number, actor: position.attempt.actor },
        proposal: resultOf(
          order,
          position.step.id,
          transitionLabel(exit),
          exit.target.kind === 'step'
            ? {
                kind: 'step',
                id: exit.target.step,
                title: exit.targetTitle ?? exit.target.step,
              }
            : { kind: 'end' },
          exit.verdict,
        ),
      };
    }

    case 'waiting':
      return {
        status: 'waiting',
        wait: { open: position.blockingTasks.count },
      };
    default:
      return { status: 'upcoming' };
  }
}

/**
 * The stepper of one subject. `steps` undefined (the definition could not be read): the step the
 * run is at stands alone.
 */
export function stepperOf(
  projection: WorkflowActionProjection,
  steps: readonly InspectorStep[] | undefined,
  history: WorkflowHistory | undefined,
): Stepper {
  const now = whereNow(projection, steps ?? []);
  const currentId = now?.kind === 'step' ? now.id : undefined;
  const declared: readonly InspectorStep[] =
    steps ??
    (now?.kind === 'step'
      ? [{ id: now.id, title: now.title, ...(now.purpose ? { purpose: now.purpose } : {}) }]
      : []);
  const order = declared.map((step) => step.id);
  const titles = new Map(declared.map((step) => [step.id, step.title]));
  const titleOf = (step: string) => titles.get(step) ?? step;
  const { position } = projection;
  const nowAttempt =
    position.kind === 'active' || position.kind === 'awaiting-confirmation'
      ? { step: position.step.id, attempt: position.attempt.number }
      : undefined;
  const attempts = finishedAttempts(history, nowAttempt, order, titleOf);
  const finishedEarlier = new Set(history?.finishedEarlier);
  const currentIndex = currentId ? order.indexOf(currentId) : -1;

  return {
    steps: declared.map((step, index): StepperStep => {
      const done = attempts.get(step.id) ?? [];
      // Its attempts may all be older than the records the history read returns.
      const finished = done.length > 0 || finishedEarlier.has(step.id);
      const current = step.id === currentId && now?.kind === 'step' ? now : undefined;
      const state = current
        ? 'current'
        : finished && (currentIndex < 0 || index < currentIndex)
          ? 'done'
          : 'todo';
      const purpose = current?.purpose ?? step.purpose;

      return {
        id: step.id,
        title: current?.title ?? step.title,
        state,
        ...(purpose ? { purpose } : {}),
        ...(step.transitions
          ? {
              results: step.transitions.map((transition) =>
                resultOf(order, step.id, transition.label, transition.to, transition.verdict),
              ),
            }
          : {}),
        attempts: done,
      };
    }),
    ...(currentId ? { currentId, current: currentOf(projection, order) } : {}),
    ...(now?.kind === 'terminal' ? { terminal: now.outcome } : {}),
  };
}
