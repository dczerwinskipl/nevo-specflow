import type { DefinitionIssue } from '../../specs/definitions/kind-registry';
import { checkDefinition } from '@nevo/workflow';
import type { SessionPolicy } from '@nevo/specflow-contracts/documents';
import { stepJudgement } from './finish-result';
import type { EntryGate, ExitGate, WorkStep, WorkflowDefinition, WorkflowStep } from './model';

/**
 * Whole-workflow rules the per-file schema cannot express. A workflow that breaks one never loads,
 * so progression code can rely on them. The neutral rules of the core (`checkDefinition`: unique
 * ids, existing targets, one way to select each transition, executors, wait triggers, entry and
 * returns lead to work steps) come first; SpecFlow adds what its annotations mean: who names an
 * archetype, which subject may produce or wait for Tasks, escalation and session groups.
 */

function invalid(location: string, message: string): DefinitionIssue {
  return { code: 'schema-invalid', location, message };
}

function transitionIssues(
  workflow: WorkflowDefinition,
  step: WorkflowStep,
  at: string,
): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const subject = workflow.annotations.subject;
  step.transitions.forEach((transition, index) => {
    const location = `${at}/transitions/${index}`;
    const { effects, escalate, confirmation, verdict, work } = transition.annotations;
    // A verdict is what a chosen result says: nothing chosen, or an escalation, says nothing.
    if (
      verdict !== undefined &&
      (step.kind !== 'work' || transition.result === undefined || escalate)
    ) {
      issues.push(
        invalid(
          `${location}/verdict`,
          'Only a transition of a work step with a `result`, and without `escalate`, says whether the work passes. Remove `verdict`, or give the transition a `result`.',
        ),
      );
    }

    // A suspension's work disposition belongs to an escalating Task work-step transition.
    if (work !== undefined && (!escalate || step.kind !== 'work')) {
      issues.push(
        invalid(
          `${location}/work`,
          'Only an escalating transition of a work step delegates what happens to the work. Remove `work` or add `escalate: true`.',
        ),
      );
    }

    if (confirmation !== undefined && step.kind !== 'work') {
      issues.push(
        invalid(
          `${location}/confirmation`,
          'Only a transition of a work step can require the owner confirmation. Remove `confirmation` or move it to a work-step transition.',
        ),
      );
    }

    if (effects.length > 0 && subject !== 'specification') {
      issues.push(
        invalid(`${location}/effects`, 'Only a Specification workflow has Task effects.'),
      );
    }

    if (escalate && subject !== 'task') {
      issues.push(
        invalid(`${location}/escalate`, 'Only a Task workflow escalates to its Specification.'),
      );
    }

    // Rule B never takes an escalation without its result: it is chosen only by naming it.
    if (escalate && step.kind === 'work' && transition.result === undefined) {
      issues.push(
        invalid(
          `${location}/result`,
          'An escalating transition of a work step declares a `result`: a finish takes it only when that result is named.',
        ),
      );
    }

    // The escalated Task waits on hold at the target step, with the feedback as its reason.
    if (escalate && (transition.feedback !== 'required' || transition.target.kind !== 'step')) {
      issues.push(
        invalid(
          `${location}/escalate`,
          'An escalating transition requires feedback and leads to a step.',
        ),
      );
    }
  });

  return issues;
}

/**
 * The Engine settles a wait step on a Task event: exactly one `tasks-finished` transition (which
 * takes no owner input) and at most one `task-escalated` (which carries the Engine's feedback naming
 * the escalated Tasks to a step).
 */
function waitStepIssues(step: WorkflowStep, at: string): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  step.transitions.forEach((transition, index) => {
    const location = `${at}/transitions/${index}`;
    if (transition.on === 'tasks-finished' && transition.feedback === 'required') {
      issues.push(
        invalid(`${location}/feedback`, 'The transition taken on tasks-finished has no feedback.'),
      );
    }

    if (
      transition.on === 'task-escalated' &&
      (transition.feedback !== 'required' || transition.target.kind !== 'step')
    ) {
      issues.push(
        invalid(
          `${location}/on`,
          'The transition taken on task-escalated requires feedback and leads to a step.',
        ),
      );
    }
  });
  if (!step.transitions.some((transition) => transition.on === 'tasks-finished')) {
    issues.push(
      invalid(`${at}/transitions`, 'A wait step has a transition taken on tasks-finished.'),
    );
  }

  return issues;
}

function stepIssues(
  workflow: WorkflowDefinition,
  step: WorkflowStep,
  at: string,
): DefinitionIssue[] {
  const subject = workflow.annotations.subject;
  if (step.kind === 'wait') {
    return subject === 'specification'
      ? waitStepIssues(step, at)
      : [invalid(`${at}/kind`, 'Only a Specification workflow can wait for Tasks.')];
  }

  const issues: DefinitionIssue[] = [];
  const agent = step.executors.includes('agent');
  if (agent && step.annotations.archetype === undefined) {
    issues.push(
      invalid(`${at}/archetype`, 'A step an agent may do names its preferred agent archetype.'),
    );
  }

  if (!agent && step.annotations.archetype !== undefined) {
    issues.push(invalid(`${at}/archetype`, 'A human-only step has no agent archetype.'));
  }

  if (!agent && step.annotations.sessionGroup !== undefined) {
    issues.push(invalid(`${at}/sessionGroup`, 'Only a step an agent may do has a session group.'));
  }

  if (step.annotations.produces === 'tasks' && subject !== 'specification') {
    issues.push(invalid(`${at}/produces`, 'Only a Specification workflow produces Tasks.'));
  }

  if (step.annotations.taskScope !== undefined && subject !== 'task') {
    issues.push(
      invalid(
        `${at}/taskScope`,
        "Only a step of a Task workflow can let its agent change the Task's scope (task.md). Remove `taskScope`.",
      ),
    );
  }

  issues.push(...gateIssues(step, at), ...draftsGateIssues(step, at));

  return issues;
}

/**
 * A `drafts` gate judges the draft Tasks a finish leaves its step owning, so it is valid only as an
 * exit gate of a step that produces Tasks (which only a Specification workflow has). Anywhere else
 * (an entry gate, a step that produces nothing, a Task workflow) it is a definition error.
 */
function draftsGateIssues(step: WorkStep, at: string): DefinitionIssue[] {
  const producing = step.annotations.produces === 'tasks';

  return stepGates(step).flatMap(({ gate, location }) =>
    gate.type === 'document' &&
    gate.scope === 'drafts' &&
    (!producing || location.startsWith('/entryGates/'))
      ? [
          invalid(
            `${at}${location}/scope`,
            'Only an exit gate of a step that produces Tasks can look at its drafts (`scope: drafts`).',
          ),
        ]
      : [],
  );
}

/** The gates of a step with their location in it (`/entryGates/<n>` or `/exitGates/<n>`). */
export function stepGates(
  step: WorkflowStep,
): { readonly gate: EntryGate | ExitGate; readonly location: string }[] {
  if (step.kind !== 'work') {
    return [];
  }

  return [
    ...(step.annotations.entryGates ?? []).map((gate, index) => ({
      gate,
      location: `/entryGates/${String(index)}`,
    })),
    ...(step.annotations.exitGates ?? []).map((gate, index) => ({
      gate,
      location: `/exitGates/${String(index)}`,
    })),
  ];
}

/**
 * Gate ids are unique among a step's gates (entry and exit together), and an exit gate's `when`
 * names results the step's transitions declare (a step with one unconditional transition has none).
 */
function gateIssues(step: WorkStep, at: string): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const ids = new Set<string>();
  for (const { gate, location } of stepGates(step)) {
    if (ids.has(gate.id)) {
      issues.push(invalid(`${at}${location}/id`, `The gate id "${gate.id}" is repeated.`));
    }

    ids.add(gate.id);
  }

  const results = new Set(step.transitions.flatMap((transition) => transition.result ?? []));
  (step.annotations.exitGates ?? []).forEach((gate, index) => {
    for (const result of gate.when ?? []) {
      if (!results.has(result)) {
        issues.push(
          invalid(
            `${at}/exitGates/${String(index)}/when`,
            `The result "${result}" is not a result of the step's transitions.`,
          ),
        );
      }
    }
  });

  return issues;
}

/**
 * A session group is a preference the archetypes' session policies must be able to honour, so a
 * group that could never continue its Session is refused when the workflow loads instead of asking
 * the owner at every step: a step whose archetype always starts a new Session (`fresh`) has no
 * group, and a group with an `own` archetype holds only steps of that one archetype (another
 * archetype's work in the group's Session would make it unusable for it). `policyOf` answers for an
 * archetype id; `undefined` (a missing or invalid archetype) is not the workflow's problem.
 */
export function sessionGroupIssues(
  workflow: WorkflowDefinition,
  policyOf: (archetypeId: string) => SessionPolicy | undefined,
): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const archetypesOf = new Map<string, Set<string>>();
  workflow.steps.forEach((step) => {
    const group = step.kind === 'work' ? step.annotations.sessionGroup : undefined;
    const archetype = step.kind === 'work' ? step.annotations.archetype : undefined;
    if (group !== undefined && archetype !== undefined) {
      archetypesOf.set(group, (archetypesOf.get(group) ?? new Set()).add(archetype));
    }
  });
  workflow.steps.forEach((step, index) => {
    const group = step.kind === 'work' ? step.annotations.sessionGroup : undefined;
    const archetype = step.kind === 'work' ? step.annotations.archetype : undefined;
    if (group === undefined || archetype === undefined) {
      return;
    }

    const location = `/steps/${String(index)}/sessionGroup`;
    const policy = policyOf(archetype);
    if (policy === 'fresh') {
      issues.push(
        invalid(
          location,
          `The step "${step.id}" is done by the archetype "${archetype}", which always starts a new Session (sessionPolicy: fresh). Remove its sessionGroup.`,
        ),
      );
    } else if (policy === 'own' && (archetypesOf.get(group)?.size ?? 0) > 1) {
      issues.push(
        invalid(
          location,
          `The step "${step.id}" is done by the archetype "${archetype}", which works only in its own Sessions (sessionPolicy: own), but its session group "${group}" has steps of other archetypes. Give it a group of its own.`,
        ),
      );
    }
  });

  return issues;
}

/** The steps that can come after the step `from`, without continuing past the step `past`. */
function stepsAfter(workflow: WorkflowDefinition, from: string, past?: string): Set<string> {
  const found = new Set<string>();
  const waiting = [from];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (found.has(id) || id === past) {
      continue;
    }

    found.add(id);
    const step = workflow.steps.find((candidate) => candidate.id === id);
    for (const { target } of step?.transitions ?? []) {
      if (target.kind === 'step') {
        waiting.push(target.step);
      }
    }
  }

  return found;
}

/**
 * Whether the ordinary results of a step split into some that send the work back and some that let
 * it go on, by where they lead. A result sends it back when the run comes to this step again from its
 * target, while from another result's target it does not; when it does from all of them (a later step
 * may return too), when its target can be passed before this step is reached for the first time. A
 * result that repeats the step itself is neither.
 */
function sendsWorkBack(workflow: WorkflowDefinition, step: WorkStep): boolean {
  const others = step.transitions.filter(
    ({ annotations, target }) =>
      !annotations.escalate && !(target.kind === 'step' && target.step === step.id),
  );
  const comesBack = others.filter(
    ({ target }) => target.kind === 'step' && stepsAfter(workflow, target.step).has(step.id),
  );
  if (comesBack.length < others.length) {
    return comesBack.length > 0;
  }

  const before = stepsAfter(workflow, workflow.entryStep, step.id);
  const earlier = others.filter(({ target }) => target.kind === 'step' && before.has(target.step));

  return earlier.length > 0 && earlier.length < others.length;
}

/**
 * Warnings about what the results of a step say (`verdict`); the workflow stays valid. Whether a
 * step judges work is read from its results and where they lead, never from a name:
 *
 * - one side declared only: without `passes` no result is held back by open blocking findings, and
 *   without `returns` no result sends the work back;
 * - none declared in a step that can send the work back or let it go on, while the feedback its
 *   results need does not tell which is which.
 */
export function verdictWarnings(workflow: WorkflowDefinition): DefinitionIssue[] {
  return workflow.steps.flatMap((step, index): DefinitionIssue[] => {
    if (step.kind !== 'work') {
      return [];
    }

    const warning = (message: string): DefinitionIssue[] => [
      {
        code: 'verdict-unclear',
        location: `/steps/${String(index)}/transitions`,
        message: `Step "${step.id}": ${message}`,
      },
    ];
    const ordinary = step.transitions.filter(({ annotations }) => !annotations.escalate);
    const ids = (transitions: readonly { readonly id: string }[]) =>
      transitions.map(({ id }) => id).join(', ');
    const judged = stepJudgement(step);
    if (ordinary.some(({ annotations }) => annotations.verdict !== undefined)) {
      const undeclared = ordinary.filter(({ annotations }) => annotations.verdict === undefined);
      const rest = undeclared.length > 0 ? ` Undeclared: ${ids(undeclared)}.` : '';

      return judged?.passing.length === 0
        ? warning(
            `only \`verdict: returns\` is declared (${ids(judged.failing)}), so open blocking findings hold no result back. Add \`verdict: passes\` to the result that passes the work.${rest}`,
          )
        : judged?.failing.length === 0
          ? warning(
              `only \`verdict: passes\` is declared (${ids(judged.passing)}), so no result returns the work. Add \`verdict: returns\` to the result that does.${rest}`,
            )
          : [];
    }

    const told = judged !== undefined && judged.passing.length > 0;

    return !told && sendsWorkBack(workflow, step)
      ? warning(
          `its results (${ids(ordinary)}) do not tell which passes the work and which returns it, so open blocking findings hold none back. Add \`verdict: passes\` or \`verdict: returns\` to each that judges the work.`,
        )
      : [];
  });
}

export function checkWorkflow(workflow: WorkflowDefinition): DefinitionIssue[] {
  const issues: DefinitionIssue[] = checkDefinition(workflow).map((problem) =>
    invalid(problem.location, problem.message),
  );
  workflow.steps.forEach((step, index) => {
    const at = `/steps/${index}`;
    issues.push(...stepIssues(workflow, step, at), ...transitionIssues(workflow, step, at));
  });
  if (
    workflow.annotations.openNotesAtCompletion !== undefined &&
    workflow.annotations.subject !== 'specification'
  ) {
    issues.push(
      invalid(
        '/openNotesAtCompletion',
        'Only a Specification workflow says whether notes may be open when it completes. Remove `openNotesAtCompletion`.',
      ),
    );
  }

  workflow.returns.forEach((entry, index) => {
    if (entry.annotations.effects.length > 0 && workflow.annotations.subject !== 'specification') {
      issues.push(
        invalid(`/returns/${index}/effects`, 'Only a Specification workflow has Task effects.'),
      );
    }
  });

  return issues;
}
