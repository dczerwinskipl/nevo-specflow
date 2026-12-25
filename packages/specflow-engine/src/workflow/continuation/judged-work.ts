import { historyOf, isReturnRecord } from '@nevo/workflow';

import { stepJudgement, transitionVerdict } from '../definitions/finish-result';
import type { WorkflowDefinition, WorkflowStep, WorkStep } from '../definitions/model';
import { isResultInEffect } from '../findings/fold';
import type { FindingSignal } from '../findings/signals';
import { agentAttemptBindingOf, type AttemptRecord, type WorkflowRun } from '../state/model';

/**
 * What the run's history says about the work a new attempt judges or repeats, read from the verdicts
 * the definition declares and the attempts' records, never from a step's or result's name. Pure.
 */

const stepOf = (definition: WorkflowDefinition, id: string): WorkflowStep | undefined =>
  definition.steps.find((step) => step.id === id);

/** Whether the step judges work somebody else did. */
export const judgesWork = (step: WorkflowStep): boolean => stepJudgement(step) !== undefined;

/** What the attempt's result in effect says about the work it judged; `undefined` when nothing. */
function verdictOf(definition: WorkflowDefinition, record: AttemptRecord) {
  const step = stepOf(definition, record.step);

  return step && isResultInEffect(record) && record.outcome?.kind === 'transition'
    ? transitionVerdict(step, { id: record.outcome.transition })
    : undefined;
}

/**
 * The providers of the agents that did the work `step` judges, in the order they first worked on it;
 * empty when the step judges nothing.
 *
 * Every agent attempt on a step that judges nothing counts, also one that was interrupted, taken over
 * or not accepted: its work may remain. The work starts anew with the first such attempt (an agent's
 * or a person's) after a judgement that passed it. A pass no longer counts once a later judgement
 * ends otherwise (it sends the work back or escalates) or the owner returns the run, so several
 * judgements of the same work see the same authors. A person adds no provider.
 *
 * Only this run is read: the authors of a Task's work are not known to its Specification's run. Work
 * that was discarded may add a provider too many, never one too few.
 */
export function judgedWorkAuthors(
  definition: WorkflowDefinition,
  run: WorkflowRun | undefined,
  step: WorkStep,
): readonly string[] {
  if (!run || !judgesWork(step)) {
    return [];
  }

  let authors = new Set<string>();
  let passed = false;
  for (const record of historyOf(run)) {
    if (isReturnRecord(record)) {
      passed = false;
      continue;
    }

    const worked = stepOf(definition, record.step);
    if (worked && judgesWork(worked)) {
      passed = isResultInEffect(record)
        ? verdictOf(definition, record) === 'passes'
        : passed && record.outcome?.kind !== 'returned';
    } else if (record.actor) {
      if (passed) {
        authors = new Set();
        passed = false;
      }

      if (record.actor.class === 'agent') {
        authors.add(record.actor.details.provider);
      }
    }
  }

  return [...authors];
}

/** A start that repeats work because of a finding that came back. */
export interface RepeatedWork {
  /** The latest agent attempt of the step before the work was sent back; absent when there is none. */
  readonly previous?: {
    readonly provider: string;
    readonly model?: string;
    readonly effort?: string;
  };
}

/**
 * Whether a new attempt of `step` repeats work a finding came back on: the run's latest result in
 * effect sent the work back, the findings of the step that gave it repeat (`signals`), and `step`
 * does the work instead of judging it. That the work was only sent back often is no reason. Not after the owner returned the run since: then the owner
 * decided what happens next.
 */
export function repeatedWork(
  definition: WorkflowDefinition,
  run: WorkflowRun | undefined,
  step: WorkStep,
  signals: readonly FindingSignal[],
): RepeatedWork | undefined {
  if (!run || judgesWork(step)) {
    return undefined;
  }

  const judged = run.attempts.findLast(
    (record) => isResultInEffect(record) || record.outcome?.kind === 'returned',
  );
  if (
    !judged ||
    verdictOf(definition, judged) !== 'returns' ||
    !signals.some(
      (signal) => signal.kind !== 'returned-repeatedly' && signal.step === judged.step,
    ) ||
    run.returns.some((entry) => entry.sequence > judged.sequence)
  ) {
    return undefined;
  }

  // Not an attempt after the work was sent back (one the owner interrupted): it already ran with
  // what is recommended here, which must not go up once more for the same finding.
  const last = run.attempts.findLast(
    (record) =>
      record.step === step.id &&
      record.sequence < judged.sequence &&
      record.actor?.class === 'agent',
  );
  if (last?.actor?.class !== 'agent') {
    return {};
  }

  const { provider, model } = last.actor.details;
  const effort = agentAttemptBindingOf(last)?.launch?.effort;

  return {
    previous: {
      provider,
      ...(model !== undefined ? { model } : {}),
      ...(effort !== undefined ? { effort } : {}),
    },
  };
}
