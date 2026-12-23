import { isDeepStrictEqual } from 'node:util';

import {
  findStep,
  type HostAnnotations,
  type WorkflowDefinition,
  type WorkflowStep,
  type WorkflowTransition,
} from '../definitions/definition';
import { WorkflowError } from '../errors';
import {
  historyOf,
  isReturnRecord,
  type ActorRecord,
  type AttemptRecord,
  type ReturnRecord,
  type RunPosition,
  type WorkflowRun,
} from './run';

/** Where a transition leads: the next step, ready to start, or the end of the run. */
export function positionAfter(transition: WorkflowTransition<HostAnnotations>): RunPosition {
  return transition.target.kind === 'step'
    ? { state: 'ready', step: transition.target.step }
    : { state: 'terminal', outcome: transition.target.outcome };
}

function attemptFollows(
  step: WorkflowStep<HostAnnotations>,
  record: AttemptRecord<ActorRecord>,
): boolean {
  const outcome = record.outcome;
  if (step.kind === 'wait') {
    // The coordinator enters and completes a wait step: nobody works on it.
    return (
      record.actor === undefined &&
      record.hostData === undefined &&
      record.finishedBy === undefined &&
      record.requestDigest === undefined &&
      record.confirmation === undefined
    );
  }

  const actor = record.actor;
  if (!actor || !step.executors.includes(actor.class)) {
    return false;
  }

  // Only a finish records who finished (an actor of the attempt's class) and its request digest,
  // and only a finish's transition can wait for a confirmation (a rejection names what to change).
  const confirmation = record.confirmation;

  return outcome?.kind === 'transition'
    ? record.finishedBy?.class === actor.class &&
        (confirmation?.state !== 'rejected' || Boolean(confirmation.feedback.trim()))
    : record.finishedBy === undefined &&
        record.requestDigest === undefined &&
        confirmation === undefined;
}

/**
 * The stored position must follow from the history, read with the pinned definition, under the rules
 * the coordinator applies when it writes it. The records (attempts and returns) are replayed in
 * sequence order from `not-started`:
 *
 * - the first attempt is of the entry step and every later one of the step the previous record led
 *   to; a transition into a wait step enters it, so the next record is an attempt of that wait step;
 *   an open attempt makes the run active on it, so it can only be the last record;
 * - an attempt of a work step carries an actor whose class the step allows, and when it finished
 *   with a transition, who finished it, of the same class; an attempt of a wait step carries no actor;
 * - a finished attempt leads where its recorded transition of that step targets, with the result
 *   the transition declares (none when it declares none) and feedback when the transition requires
 *   it; when its transition was held for a confirmation, the run waits there
 *   (`awaiting-confirmation`, so it can only be the last record before an abandonment) while the
 *   confirmation is pending, goes where the transition leads once confirmed, and back to the
 *   attempt's step, ready, once rejected;
 * - an attempt ended by a return, and a return record (written only while no attempt is active, from
 *   the position it records), lead to the return's step; it is a return the definition declares, to a
 *   step an attempt replayed so far (the returned attempt included) was of, with feedback when the
 *   return requires it.
 *
 * - an attempt taken over (`take-over`) leads to a new attempt of the same step, which is the very
 *   next record (no return, abandonment or end of the history comes between them);
 * - an attempt interrupted (`interrupt`) leads to its step, ready to start: the next record, if any,
 *   is an attempt of that step, a return or the abandonment;
 *
 * - an abandonment (`abandonRun`) comes after every other record, from the position they led to,
 *   which was not terminal, and leads to terminal `abandoned`; an attempt active then ended with the
 *   outcome `abandoned`, and only such an attempt has it.
 *
 * Sequences are unique, and so is each (step, attempt). The position the replay ends at must be
 * the stored one. Anything else is a hand-edited or foreign
 * record.
 */
export function isPositionJustified<A extends HostAnnotations>(
  run: WorkflowRun,
  definition: WorkflowDefinition<A>,
): boolean {
  // Each record has its own sequence, and each attempt of a step its own number.
  const records = historyOf(run);
  const attempts = run.attempts.map((record) => `${record.step}#${String(record.attempt)}`);
  if (
    new Set(records.map((record) => record.sequence)).size !== records.length ||
    new Set(attempts).size !== attempts.length
  ) {
    return false;
  }

  const reached = new Set<string>();
  const returnAllowed = (to: string, feedback: string | undefined) => {
    const entry = definition.returns.find((candidate) => candidate.step === to);

    return (
      entry !== undefined &&
      reached.has(to) &&
      (entry.feedback !== 'required' || Boolean(feedback?.trim()))
    );
  };

  let expected: RunPosition = { state: 'not-started' };
  let entering = false;
  // The last record was an attempt taken over: the next one must be the new attempt of its step.
  let handingOver = false;
  let abandonedAttempt = false;
  for (const record of records) {
    if (abandonedAttempt) {
      // An attempt ended by an abandonment is the last record before it.
      return false;
    }

    if (isReturnRecord(record)) {
      if (
        entering ||
        handingOver ||
        expected.state === 'active' ||
        expected.state === 'awaiting-confirmation' ||
        expected.state === 'terminal' ||
        !isDeepStrictEqual(record.from, expected) ||
        !returnAllowed(record.to, record.feedback)
      ) {
        return false;
      }

      expected = { state: 'ready', step: record.to };
      continue;
    }

    const starts: string | undefined =
      expected.state === 'not-started'
        ? definition.entryStep
        : expected.state === 'ready'
          ? expected.step
          : undefined;
    const step: WorkflowStep<A> | undefined =
      record.step === starts ? findStep(definition, record.step) : undefined;
    if (!step || !attemptFollows(step, record)) {
      return false;
    }

    entering = false;
    handingOver = false;
    reached.add(step.id);
    const outcome = record.outcome;
    if (!outcome) {
      expected = { state: 'active', step: step.id, attempt: record.attempt };
      continue;
    }

    if (outcome.kind === 'abandoned') {
      // The run stays where it was until the abandonment record ends it.
      abandonedAttempt = true;
      expected = { state: 'active', step: step.id, attempt: record.attempt };
      continue;
    }

    if (outcome.kind === 'returned') {
      if (!returnAllowed(outcome.to, outcome.feedback)) {
        return false;
      }

      expected = { state: 'ready', step: outcome.to };
      continue;
    }

    if (outcome.kind === 'taken-over') {
      if (step.kind === 'wait') {
        return false;
      }

      expected = { state: 'ready', step: step.id };
      handingOver = true;
      continue;
    }

    if (outcome.kind === 'interrupted') {
      if (step.kind === 'wait') {
        return false;
      }

      expected = { state: 'ready', step: step.id };
      continue;
    }

    const transition = step.transitions.find((candidate) => candidate.id === outcome.transition);
    if (
      !transition ||
      outcome.result !== transition.result ||
      (transition.feedback === 'required' && !outcome.feedback?.trim())
    ) {
      return false;
    }

    const confirmation = record.confirmation?.state;
    if (confirmation === 'pending') {
      expected = { state: 'awaiting-confirmation', step: step.id, attempt: record.attempt };
      continue;
    }

    if (confirmation === 'rejected') {
      expected = { state: 'ready', step: step.id };
      continue;
    }

    expected = positionAfter(transition);
    entering =
      transition.target.kind === 'step' &&
      findStep(definition, transition.target.step)?.kind === 'wait';
  }

  const abandonment = run.abandonment;
  if (abandonedAttempt && !abandonment) {
    return false;
  }

  if (abandonment) {
    // Abandoning ends a run that had not ended, from the position the history led to, last.
    if (
      entering ||
      handingOver ||
      expected.state === 'terminal' ||
      !isDeepStrictEqual(abandonment.from, expected) ||
      records.some((record) => record.sequence >= abandonment.sequence) ||
      !abandonment.reason.trim()
    ) {
      return false;
    }

    expected = { state: 'terminal', outcome: 'abandoned' };
  }

  return !entering && !handingOver && isDeepStrictEqual(expected, run.position);
}

/** {@link isPositionJustified}, failing with `WORKFLOW_STATE_CORRUPT`. */
export function assertPositionJustified<A extends HostAnnotations>(
  run: WorkflowRun,
  definition: WorkflowDefinition<A>,
): void {
  if (!isPositionJustified(run, definition)) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The stored position ${JSON.stringify(run.position)} does not follow from the run's history.`,
    );
  }
}

/** The last event of a run's history (by sequence), read with the run's pinned definition. */
export type RunArrival<A extends HostAnnotations, TActor extends ActorRecord> =
  /** The last attempt is still active. */
  | { readonly kind: 'active' }
  /** The run was abandoned (`abandonRun`). */
  | { readonly kind: 'abandoned' }
  /**
   * An owner return, recorded on its own or as the outcome of the attempt it ended, or the rejection
   * of a held transition (back to its attempt's step).
   */
  | { readonly kind: 'return'; readonly to: string }
  /** The last attempt ended with a transition that waits for a confirmation. */
  | { readonly kind: 'awaiting-confirmation' }
  /**
   * The owner interrupted the last attempt (`interrupt`): the run is ready at its step, and only the
   * owner starts it again (never automatically).
   */
  | { readonly kind: 'interrupted'; readonly step: string }
  /** An attempt finished with this transition. */
  | {
      readonly kind: 'transition';
      readonly step: string;
      readonly transition: WorkflowTransition<A>;
      readonly finishedBy?: TActor;
    };

/** `undefined` when the run has no history yet. */
export function lastArrival<A extends HostAnnotations, TActor extends ActorRecord>(
  run: WorkflowRun<TActor>,
  definition: WorkflowDefinition<A>,
): RunArrival<A, TActor> | undefined {
  if (run.abandonment) {
    return { kind: 'abandoned' };
  }

  const last = historyOf(run).at(-1);
  if (!last) {
    return undefined;
  }

  if (isReturnRecord(last)) {
    return { kind: 'return', to: last.to };
  }

  const outcome = last.outcome;
  if (!outcome) {
    return { kind: 'active' };
  }

  if (outcome.kind === 'returned') {
    return { kind: 'return', to: outcome.to };
  }

  if (outcome.kind === 'abandoned') {
    // Only an abandoned run has an abandoned attempt, and it returned above.
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'An attempt was abandoned, but not the run.');
  }

  if (outcome.kind === 'taken-over') {
    // A taken-over attempt is always followed by the attempt that took it over.
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A taken-over attempt is the last record.');
  }

  if (outcome.kind === 'interrupted') {
    return { kind: 'interrupted', step: last.step };
  }

  if (last.confirmation?.state === 'pending') {
    return { kind: 'awaiting-confirmation' };
  }

  if (last.confirmation?.state === 'rejected') {
    return { kind: 'return', to: last.step };
  }

  const transition = findStep(definition, last.step)?.transitions.find(
    (candidate) => candidate.id === outcome.transition,
  );
  if (!transition) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The run refers to an unknown transition "${outcome.transition}" of the step "${last.step}".`,
    );
  }

  return {
    kind: 'transition',
    step: last.step,
    transition,
    ...(last.finishedBy ? { finishedBy: last.finishedBy } : {}),
  };
}

/**
 * What the next step receives from the previous one: the last finished attempt's transition result,
 * feedback and artifacts, or the owner's return feedback when the run was moved back.
 */
export type Handoff =
  | {
      readonly kind: 'transition';
      readonly from: { readonly step: string; readonly attempt: number };
      readonly transition: string;
      readonly result?: string;
      readonly feedback?: string;
      readonly artifacts: readonly string[];
    }
  | { readonly kind: 'return'; readonly at: string; readonly feedback?: string };

/**
 * The last event decides, by record sequence. A return record is only written while no attempt is
 * active, so every attempt with a lower sequence had already ended when the owner returned. An
 * attempt taken over or interrupted hands nothing on: the next attempt of its step receives what it
 * received. A
 * transition that waits for a confirmation hands nothing on yet (the handoff is the one its step
 * received); a rejected one hands on the rejection's feedback, as a return to its step does.
 */
export function handoffOf(run: WorkflowRun): Handoff | undefined {
  return handoffRecordOf(run)?.handoff;
}

/**
 * {@link handoffOf} with the record it comes from: the attempt that handed over (also a returned or
 * a rejected one) or the owner's return record. Records with a lower sequence are the history the
 * handoff was made after; a host reads what that record itself received from them.
 */
export function handoffRecordOf<TActor extends ActorRecord>(
  run: WorkflowRun<TActor>,
):
  { readonly record: AttemptRecord<TActor> | ReturnRecord; readonly handoff: Handoff } | undefined {
  const last = historyOf(run).filter(handsOn).at(-1);
  if (!last) {
    return undefined;
  }

  const handoff = handoffOfRecord(last);

  return handoff ? { record: last, handoff } : undefined;
}

/**
 * Every handoff of a run with the record it comes from, in the order they were made: what a record
 * received is the entry before its own. One pass, so a host can follow the handoffs of a long
 * history without reading it again for each of them.
 */
export function handoffRecordsOf<TActor extends ActorRecord>(
  run: WorkflowRun<TActor>,
): { readonly record: AttemptRecord<TActor> | ReturnRecord; readonly handoff: Handoff }[] {
  return historyOf(run).flatMap((record) => {
    const handoff = handsOn(record) ? handoffOfRecord(record) : undefined;

    return handoff ? [{ record, handoff }] : [];
  });
}

/** Whether a record decides the handoff: not one still open, awaiting its confirmation, taken over or interrupted. */
function handsOn(record: AttemptRecord<ActorRecord> | ReturnRecord): boolean {
  return (
    isReturnRecord(record) ||
    (record.outcome !== undefined &&
      record.outcome.kind !== 'taken-over' &&
      record.outcome.kind !== 'interrupted' &&
      record.confirmation?.state !== 'pending')
  );
}

function handoffOfRecord(last: AttemptRecord<ActorRecord> | ReturnRecord): Handoff | undefined {
  if (isReturnRecord(last)) {
    return { kind: 'return', at: last.at, ...(last.feedback ? { feedback: last.feedback } : {}) };
  }

  const outcome = last.outcome;
  if (
    !outcome ||
    outcome.kind === 'abandoned' ||
    outcome.kind === 'taken-over' ||
    outcome.kind === 'interrupted'
  ) {
    // An abandoned run hands nothing on.
    return undefined;
  }

  if (outcome.kind === 'returned') {
    return {
      kind: 'return',
      at: last.endedAt ?? last.startedAt,
      ...(outcome.feedback ? { feedback: outcome.feedback } : {}),
    };
  }

  if (last.confirmation?.state === 'rejected') {
    return { kind: 'return', at: last.confirmation.at, feedback: last.confirmation.feedback };
  }

  return {
    kind: 'transition',
    from: { step: last.step, attempt: last.attempt },
    transition: outcome.transition,
    ...(outcome.result !== undefined ? { result: outcome.result } : {}),
    ...(outcome.feedback !== undefined ? { feedback: outcome.feedback } : {}),
    artifacts: outcome.artifacts,
  };
}
