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
