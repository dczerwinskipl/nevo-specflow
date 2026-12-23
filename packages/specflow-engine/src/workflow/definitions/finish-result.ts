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

/** What a rule about results needs of a transition: whether it needs feedback and escalates. */
interface ResultTransition {
  readonly feedback: 'optional' | 'required';
  readonly escalates?: boolean;
}

/**
 * The ordinary (not escalating) results of a step by what they say about the work it judged: the
 * ones that need feedback, beside one that does not, send it back (`failing`), the others pass it.
 * The results say nothing (`undefined`) when all of them need feedback or none does: a step with one
 * result, or two equal ones, judges no work this rule can read. Read from the transition model, never
 * from a step's or result's name.
 */
export function judgingResults<T extends ResultTransition>(
  transitions: readonly T[],
): { readonly passing: readonly T[]; readonly failing: readonly T[] } | undefined {
  const ordinary = transitions.filter((transition) => !transition.escalates);
  const failing = ordinary.filter((transition) => transition.feedback === 'required');
  const passing = ordinary.filter((transition) => transition.feedback !== 'required');

  return failing.length > 0 && passing.length > 0 ? { passing, failing } : undefined;
}

/** What taking `transition` says about the work the step judged; `undefined` when nothing. */
export function transitionVerdict(
  step: WorkflowStep,
  transition: Pick<WorkflowTransition, 'id'>,
): 'passes' | 'fails' | undefined {
  if (step.kind !== 'work') {
    return undefined;
  }

  const judged = judgingResults(
    step.transitions.map((candidate) => ({
      id: candidate.id,
      feedback: candidate.feedback,
      escalates: candidate.annotations.escalate,
    })),
  );
  const has = (transitions: readonly { readonly id: string }[] | undefined) =>
    transitions?.some((candidate) => candidate.id === transition.id) === true;

  return has(judged?.passing) ? 'passes' : has(judged?.failing) ? 'fails' : undefined;
}
