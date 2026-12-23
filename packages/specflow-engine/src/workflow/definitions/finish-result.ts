import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import type { WorkflowStep, WorkflowTransition } from './model';

/**
 * The finish of a work step without a result (owner decision round 5, rule B): it takes the step's
 * one ordinary transition, the one transition that does not escalate, however many escalating ones
 * the step has. With two or more ordinary transitions, or only escalating ones, a finish names its
 * result. An escalation is never taken without its result being named, even when the ordinary
 * transition is unavailable now (a gate, open Tasks): that finish is refused for the ordinary
 * transition's reason. Escalation is read from the transition model (`escalate`), never from a
 * step, result or target name. This is not a default for any other case: no definition declares
 * a default result.
 *
 * The one rule every surface uses: the Engine's finish (owner, agent proposal, held finish), and
 * through the projected `withoutResult` mark the CLI, the API, the broker and the UI.
 */
export function transitionWithoutResult(step: WorkflowStep): WorkflowTransition | undefined {
  if (step.kind !== 'work') {
    return undefined;
  }

  const ordinary = step.transitions.filter((transition) => !transition.annotations.escalate);

  return ordinary.length === 1 ? ordinary[0] : undefined;
}

/** The result a finish selects its transition by: the given one, else rule B's (if any). */
export function finishResultOf(step: WorkflowStep, given: string | undefined): string | undefined {
  return given ?? transitionWithoutResult(step)?.result;
}

/** What a rule about results needs of a transition: its verdict, its feedback, whether it escalates. */
interface ResultTransition {
  readonly verdict?: TransitionVerdict;
  readonly feedback: 'optional' | 'required';
  readonly escalates?: boolean;
}

export interface JudgingResults<T> {
  readonly passing: readonly T[];
  readonly failing: readonly T[];
}

/**
 * The ordinary (not escalating) results of a step by what they say about the work it judged: they
 * pass it, or they send it back (`failing`). `undefined`: the step judges no work. The one reading
 * every surface uses; never from a step's or result's name.
 *
 * - The step declares a `verdict` on any of them: only the declared ones count, and one side may be
 *   empty. A result without a verdict judges nothing; it is never filled in from the rule below.
 * - It declares none (a compatibility path for definitions older than `verdict`, ADR 0040): the
 *   results that need feedback, beside one that does not, send the work back, the others pass it.
 *   When all of several results need feedback the step judges, but nothing says which result does
 *   what: both sides are empty. When none of them does, it judges nothing.
 */
export function judgingResults<T extends ResultTransition>(
  transitions: readonly T[],
): JudgingResults<T> | undefined {
  const ordinary = transitions.filter((transition) => !transition.escalates);
  const declared = (verdict: TransitionVerdict) =>
    ordinary.filter((transition) => transition.verdict === verdict);
  if (ordinary.some((transition) => transition.verdict !== undefined)) {
    return { passing: declared('passes'), failing: declared('returns') };
  }

  const failing = ordinary.filter((transition) => transition.feedback === 'required');
  const passing = ordinary.filter((transition) => transition.feedback !== 'required');
  if (failing.length === 0 || ordinary.length < 2) {
    return undefined;
  }

  return passing.length > 0 ? { passing, failing } : { passing: [], failing: [] };
}

/** The results of a step's transitions, as `judgingResults` reads them. */
export function stepJudgement(
  step: WorkflowStep,
): JudgingResults<ResultTransition & Pick<WorkflowTransition, 'id'>> | undefined {
  return step.kind === 'work'
    ? judgingResults(
        step.transitions.map(({ id, feedback, annotations: { verdict, escalate } }) => ({
          id,
          feedback,
          escalates: escalate,
          ...(verdict !== undefined ? { verdict } : {}),
        })),
      )
    : undefined;
}

/** What taking `transition` says about the work the step judged; `undefined` when nothing. */
export function transitionVerdict(
  step: WorkflowStep,
  transition: Pick<WorkflowTransition, 'id'>,
): TransitionVerdict | undefined {
  const judged = stepJudgement(step);
  const has = (transitions: readonly { readonly id: string }[] | undefined) =>
    transitions?.some((candidate) => candidate.id === transition.id) === true;

  return has(judged?.passing) ? 'passes' : has(judged?.failing) ? 'returns' : undefined;
}
