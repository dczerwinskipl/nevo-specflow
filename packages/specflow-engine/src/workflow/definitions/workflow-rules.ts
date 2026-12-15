import type { DefinitionIssue } from '../../specs/definitions/kind-registry';
import { checkDefinition } from '@nevo/workflow';
import type { SessionPolicy } from '@nevo/specflow-contracts/documents';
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
    const { effects, escalate, confirmation, work } = transition.annotations;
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

export function checkWorkflow(workflow: WorkflowDefinition): DefinitionIssue[] {
  const issues: DefinitionIssue[] = checkDefinition(workflow).map((problem) =>
    invalid(problem.location, problem.message),
  );
  workflow.steps.forEach((step, index) => {
    const at = `/steps/${index}`;
    issues.push(...stepIssues(workflow, step, at), ...transitionIssues(workflow, step, at));
  });
  workflow.returns.forEach((entry, index) => {
    if (entry.annotations.effects.length > 0 && workflow.annotations.subject !== 'specification') {
      issues.push(
        invalid(`/returns/${index}/effects`, 'Only a Specification workflow has Task effects.'),
      );
    }
  });

  return issues;
}
