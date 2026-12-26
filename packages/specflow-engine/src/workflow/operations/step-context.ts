import type { ExecutionCatalogue } from '../definitions/catalogue';
import {
  sessionPolicyOf,
  type TaskType,
  type TaskTypes,
  type WorkflowDefinition,
  type WorkflowStep,
} from '../definitions/model';
import { delegatedWorkOf, type SuspensionWork } from '../definitions/delegated-work';
import { requiresOwnerConfirmation } from '../definitions/effect-authority';
import type { FindingDecision } from '../state/finding-decision';
import { stepFindings, type StepFindings } from '../findings/read';
import { transitionVerdict, transitionWithoutResult } from '../definitions/finish-result';
import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import {
  handoffOf,
  type ExecutorClass,
  type Handoff,
  type RunPosition,
  type TransitionTarget,
  type WorkflowPin,
} from '@nevo/workflow';
import { TASK_MAIN_DOCUMENT } from '../../tasks/resource/model';
import { labelOf } from '../gates/evaluate';
import type { AgentStepContext } from './agent-step-context';
import type { StepNotes } from './step-notes';
import { compilePriorWork, type PriorWork } from './prior-work';
import { isTaskTypeAllowed, taskReadiness, type TaskReadiness } from '../tasks/tasks';
import {
  taskPosition,
  type ExecutionTask,
  type TaskStatus,
  type TaskStatusChange,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';

/** A step as an executor and the owner see it (the step context, the action projection). */
export interface StepDescription {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkflowStep['kind'];
  readonly purpose: string;
  readonly instructions?: string;
  /** Who may do the step (a work step); who does an attempt is its recorded actor. */
  readonly executors?: readonly ExecutorClass[];
  readonly interaction?: 'interactive' | 'autonomous';
  readonly produces?: 'tasks';
}

/** A result a work step may finish with: where it leads and whether it needs feedback. */
export interface TransitionDescription {
  readonly id: string;
  readonly result?: string;
  readonly label?: string;
  readonly target: TransitionTarget;
  /** The title of the target step (a step target only), so surfaces never show a bare id. */
  readonly targetTitle?: string;
  readonly feedback: 'required' | 'optional';
  /** The finish takes this transition when it names no result (`transitionWithoutResult`). */
  readonly withoutResult?: true;
  /** What the result says about the work the step judged (`transitionVerdict`); absent: nothing. */
  readonly verdict?: TransitionVerdict;
  /**
   * An escalating Task transition: the finish suspends the Task and escalates to its
   * Specification instead of moving on; it is taken only when its result is named.
   */
  readonly escalates?: true;
  /** An agent's finish with it waits for the owner's confirmation (`requiresOwnerConfirmation`). */
  readonly ownerConfirms?: true;
  /**
   * An escalating transition: the dispositions of the agent's work SpecFlow applies without the
   * owner (`work.delegated`); the others wait for the owner. `discard` only when named explicitly.
   */
  readonly delegatedWork?: readonly SuspensionWork[];
  /** The delegated disposition applied when the agent names none (`delegatedWorkOf`). */
  readonly implicitWork?: SuspensionWork;
}

export function describeStep(step: WorkflowStep): StepDescription {
  return {
    id: step.id,
    title: step.title,
    kind: step.kind,
    purpose: step.purpose,
    ...(step.instructions !== undefined ? { instructions: step.instructions } : {}),
    ...(step.kind === 'work'
      ? {
          executors: step.executors,
          interaction: step.annotations.interaction,
          ...(step.annotations.produces !== undefined
            ? { produces: step.annotations.produces }
            : {}),
        }
      : {}),
  };
}

/** The transitions a finish of the step chooses from, in declared order. */
export function describeTransitions(
  definition: Pick<WorkflowDefinition, 'steps'>,
  step: WorkflowStep,
): TransitionDescription[] {
  const implicit = transitionWithoutResult(step);

  return step.transitions.map((transition) => {
    const goal = transition.target.kind === 'step' ? transition.target.step : undefined;
    const target = definition.steps.find((candidate) => candidate.id === goal);
    const verdict = transitionVerdict(step, transition);

    return {
      id: transition.id,
      ...(transition.result !== undefined ? { result: transition.result } : {}),
      ...(transition.label !== undefined ? { label: transition.label } : {}),
      target: transition.target,
      ...(target ? { targetTitle: target.title } : {}),
      feedback: transition.feedback,
      ...(transition === implicit ? { withoutResult: true as const } : {}),
      ...(verdict !== undefined ? { verdict } : {}),
      ...(transition.annotations.escalate ? { escalates: true as const } : {}),
      ...(requiresOwnerConfirmation(transition) ? { ownerConfirms: true as const } : {}),
      ...(transition.annotations.escalate && transition.annotations.work !== undefined
        ? delegationOf(transition.annotations.work.delegated)
        : {}),
    };
  });
}

/** An escalating transition's delegation, with the disposition the Engine applies without `--work`. */
function delegationOf(
  delegated: readonly SuspensionWork[],
): Pick<TransitionDescription, 'delegatedWork' | 'implicitWork'> {
  const implicit = delegatedWorkOf(delegated, undefined);

  return {
    delegatedWork: [...delegated],
    ...(implicit !== undefined ? { implicitWork: implicit } : {}),
  };
}

/** A `drafts` exit gate of a step that produces Tasks, as the executor reads it before working. */
export interface DraftGateDescription {
  /** Display text: the declared label, else derived (`labelOf`). */
  readonly label: string;
  readonly documentType: string;
  readonly requiredSections: readonly string[];
  readonly content?: 'non-baseline';
  /** Only for the finishes with these results; absent: every finish. */
  readonly when?: readonly string[];
}

/**
 * What a step's `drafts` gates require, in the one wording the agent brief and the CLI start show
 * (`draftGates`); none without gates. A gate on the Task scope (`task.md`) says what its generated
 * text counts as; a gate on another document type says that each draft needs its own document of
 * that type, with every condition the gate declares, and how to add it. `line` makes a
 * definition's text safe for its reader (the brief flattens and neutralises it); the default leaves
 * it as it is.
 */
export function draftGateLines(
  gates: readonly DraftGateDescription[],
  specId: string,
  line: (text: string) => string = (text) => text,
): string[] {
  if (gates.length === 0) {
    return [];
  }

  const conditions = gates.map((gate) => {
    const when =
      gate.when !== undefined
        ? ` (when you finish with ${gate.when.map((result) => `\`--result ${line(result)}\``).join(' or ')})`
        : '';

    return `- ${line(gate.label)}${when}.`;
  });
  const documentTypes = [
    ...new Set(
      gates
        .filter((gate) => gate.documentType !== TASK_MAIN_DOCUMENT.type)
        .map((gate) => gate.documentType),
    ),
  ];

  return [
    'This step finishes only when each draft Task it leaves meets these conditions; otherwise the finish is refused, nothing of it is applied, and the refusal names the Tasks to fix:',
    ...conditions,
    ...(gates.some(
      (gate) => gate.documentType === TASK_MAIN_DOCUMENT.type && gate.content === 'non-baseline',
    )
      ? [
          'A Task that only the `--tasks-file` creates gets just the generated `task.md`, which does not count as written. An agent planner creates such a draft first (`tasks create --content-file`, or write or accept its `task.md`) and then lists it; an owner adds Tasks by hand (New task or `tasks create`) and leaves them out of the `--tasks-file` list, as Tasks created by hand are not judged.',
        ]
      : []),
    ...documentTypes.map((type) => {
      const name = line(type);

      return `Each draft Task needs its own "${name}" document, with what the conditions above ask of it: add it to the Task (\`specs documents add ${specId} --task <task-id> --type ${name} --path <path> --content-file <file>\`), or write the one it has (\`specs documents save ${specId} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\`). A Task that only the \`--tasks-file\` creates has just its generated \`task.md\` and no "${name}" document, so it does not pass. An agent planner creates such a draft first (\`tasks create\`), adds the document and then lists it; an owner adds Tasks by hand (New task or \`tasks create\`) and leaves them out of the \`--tasks-file\` list, as Tasks created by hand are not judged.`;
    }),
  ];
}

/** A `notes` exit gate of a step, as the executor reads it before working. */
export interface NotesGateDescription {
  /** Display text: the declared label, else derived (`labelOf`). */
  readonly label: string;
  readonly scope: 'specification' | 'all';
  /** Only for the finishes with these results; absent: every finish. */
  readonly when?: readonly string[];
}

/** A `document` exit gate on the step's subject or its Specification, as the executor reads it. */
export interface DocumentGateDescription {
  /** Display text: the declared label, else derived (`labelOf`). */
  readonly label: string;
  readonly documentType: string;
  /** Whose document counts: the step's own subject's, or the Specification's. */
  readonly scope: 'subject' | 'specification';
  readonly requiredSections: readonly string[];
  readonly content?: 'non-baseline';
  /** Only for the finishes with these results; absent: every finish. */
  readonly when?: readonly string[];
}

/** The `document` exit gates of a step other than its `drafts` gates, in declared order. */
function documentGatesOf(step: WorkflowStep): DocumentGateDescription[] {
  return step.kind === 'work'
    ? (step.annotations.exitGates ?? []).flatMap((gate) =>
        gate.type === 'document' && gate.scope !== 'drafts'
          ? [
              {
                label: labelOf(gate),
                documentType: gate.documentType,
                scope: gate.scope,
                requiredSections: [...gate.requiredSections],
                ...(gate.content !== undefined ? { content: gate.content } : {}),
                ...(gate.when !== undefined ? { when: [...gate.when] } : {}),
              },
            ]
          : [],
      )
    : [];
}

/** The `notes` exit gates of a step, in declared order. */
function notesGatesOf(step: WorkflowStep): NotesGateDescription[] {
  return step.kind === 'work'
    ? (step.annotations.exitGates ?? []).flatMap((gate) =>
        gate.type === 'notes'
          ? [
              {
                label: labelOf(gate),
                scope: gate.scope,
                ...(gate.when !== undefined ? { when: [...gate.when] } : {}),
              },
            ]
          : [],
      )
    : [];
}

/** The `drafts` exit gates of a step, in declared order. */
function draftGatesOf(step: WorkflowStep): DraftGateDescription[] {
  return step.kind === 'work'
    ? (step.annotations.exitGates ?? []).flatMap((gate) =>
        gate.type === 'document' && gate.scope === 'drafts'
          ? [
              {
                label: labelOf(gate),
                documentType: gate.documentType,
                requiredSections: [...gate.requiredSections],
                ...(gate.content !== undefined ? { content: gate.content } : {}),
                ...(gate.when !== undefined ? { when: [...gate.when] } : {}),
              },
            ]
          : [],
      )
    : [];
}

/**
 * What the finish of a step that produces Tasks hands in (`materializeTasks`), in the one wording
 * every surface shows before the step is worked on: the step context, the CLI start.
 */
export const PRODUCED_TASKS_FINISH_RULE =
  'The finish lists every draft Task of this step, not only the changed ones: a listed draft is ' +
  'created or revised, an unlisted one is cancelled. List them all again in a later attempt, for ' +
  'example after a review sends the step back.';

/**
 * What the executor of an active attempt works with: the step contract, the results it may finish
 * with, what the previous step handed over and the bound agent archetype, and the work done before
 * it ({@link PriorWork}: what the Task's direct dependencies delivered, the step's previous attempt,
 * the earlier handoff a pass-through record did not supersede). Compiling it is read-only; it never
 * runs a gate or changes state.
 */
export interface StepContext extends PriorWork {
  readonly subject: WorkflowSubject;
  readonly workflow: WorkflowPin;
  readonly step: StepDescription;
  readonly attempt: number;
  readonly finish: {
    readonly transitions: readonly TransitionDescription[];
    /** For a step that produces Tasks: the finish needs the complete list of its draft Tasks. */
    readonly tasks?: {
      readonly rule: string;
      /**
       * The step's `drafts` exit gates, as declared: what each draft Task the finish leaves must
       * have (the finish is refused otherwise). Absent when the step declares none.
       */
      readonly draftGates?: readonly DraftGateDescription[];
    };
    /**
     * The step's `notes` exit gates, as declared: the open agent notes the finish requires to be
     * handled (the finish is refused otherwise). Absent when the step declares none.
     */
    readonly notesGates?: readonly NotesGateDescription[];
    /**
     * The step's other `document` exit gates, as declared: the documents the finish requires (it is
     * refused otherwise). Absent when the step declares none.
     */
    readonly documentGates?: readonly DocumentGateDescription[];
    /**
     * The finish may decide the status of Tasks (`taskDecisions`): a Specification work step. An
     * agent's decisions are a proposal the owner confirms. Absent: the finish is refused with one.
     */
    readonly taskDecisions?: true;
  };
  readonly handoff?: Handoff;
  /**
   * A transition hand-off as people name it, from the pinned definition: the title of the step that
   * handed over and the display label of the transition it took (when the definition gives one).
   */
  readonly handoffNames?: { readonly fromTitle: string; readonly label?: string };
  readonly archetype?: {
    readonly id: string;
    readonly title: string;
    readonly profile?: string;
    readonly instructions?: string;
    /**
     * The role's Session policy when it is not `any` (ADR 0030): an `own` or `fresh` role judges
     * independently, so a continuation brief leaves out the interrupted attempt's claims.
     */
    readonly sessionPolicy?: 'own' | 'fresh';
  };
  readonly task?: {
    readonly id: string;
    readonly title: string;
    readonly summary?: string;
    readonly type: string;
    readonly typeInstructions?: string;
  };
  /** For a step that produces Tasks: the task types the planner may use. */
  readonly taskTypes?: readonly Pick<TaskType, 'id' | 'title' | 'description' | 'useWhen'>[];
  /**
   * For a Specification work step: the Tasks that already exist, with their status and its last
   * change (for example an escalation and its feedback). A step that produces Tasks lists the
   * complete set of draft Tasks in its finish (a listed draft is revised, an unlisted one cancelled);
   * any Specification step may decide the status of these Tasks with `taskDecisions`.
   */
  readonly existingTasks?: readonly {
    readonly id: string;
    readonly title: string;
    readonly summary?: string;
    readonly type: string;
    readonly dependsOn: readonly string[];
    readonly status: TaskStatus;
    readonly statusChange?: TaskStatusChange;
    readonly state: RunPosition['state'];
    readonly readiness: TaskReadiness['kind'];
  }[];
  /**
   * For a Specification work step: the broken Tasks by id (`executionTasks`), which are not in
   * `existingTasks`. Nothing can be decided on them until their record is restored from Git.
   */
  readonly broken?: readonly string[];
  /**
   * For an agent attempt: the documents, the document types and the resolved Task context as
   * references with digests (D13).
   */
  readonly agent?: AgentStepContext;
  /**
   * The agent notes in the subject's scope (`selectStepNotes`, ADR 0032): the open ones and those an
   * earlier attempt of this run resolved or rejected. Absent when there are none, and in a context
   * compiled without reading the notes (a person's start).
   */
  readonly notes?: StepNotes;
  /**
   * The findings of the run (ADR 0040): every open one with how it was answered, the closed ones
   * counted. Absent while the run has none.
   */
  readonly findings?: StepFindings;
  /**
   * An agent attempt whose start restored set-aside or discarded work (ADR 0037): the work it starts
   * with. Set by the agent start, never by the compile.
   */
  readonly restoredWork?: RestoredWork;
}

/**
 * Set-aside or discarded work an agent attempt's start restored into the checkout (ADR 0037): the
 * attempt that left it and how that attempt ended, how the owner had secured it (`disposition`), the
 * snapshot commit it came from, the tier (`A`: on the commit it was secured on; `B`: HEAD moved
 * since, without touching its files) and its files (`removed`: the work removed it). Unfinished and
 * unverified: nobody reviewed it.
 */
export interface RestoredWork {
  readonly fromAttemptId: string;
  readonly disposition: 'set-aside' | 'discard';
  readonly step?: string;
  readonly attempt?: number;
  readonly ended: 'suspended' | 'interrupted';
  /** The agent that wrote it, as people name it (`Claude Code · Opus 5.5`), when known. */
  readonly agent?: string;
  readonly snapshot: string;
  readonly tier: 'A' | 'B';
  readonly files: readonly { readonly path: string; readonly removed?: true }[];
}

export interface StepContextInput {
  /** The agent data, read by `gatherAgentContext`; compiling does no I/O. */
  readonly agent?: AgentStepContext;
  readonly subject: WorkflowSubject;
  readonly run: WorkflowRun;
  /** The definition the run is pinned to (the titles of the steps the transitions lead to). */
  readonly definition: WorkflowDefinition;
  readonly step: WorkflowStep;
  readonly attempt: number;
  /** The owner's finding decisions of the subject's run (`findingDecisionsOf`). */
  readonly findingDecisions: readonly FindingDecision[];
  readonly catalogue: ExecutionCatalogue;
  readonly task?: ExecutionTask;
  readonly allowedTaskTypes: TaskTypes;
  /** The Tasks of the Specification that are not broken (`executionTasks`). */
  readonly tasks: readonly ExecutionTask[];
  /** The broken Tasks, in list order. */
  readonly broken: readonly string[];
}

export function compileStepContext(input: StepContextInput): StepContext {
  const { step, catalogue } = input;
  const archetype =
    step.kind === 'work' && step.annotations.archetype !== undefined
      ? catalogue.archetype(step.annotations.archetype)
      : undefined;
  const handoff = handoffOf({
    ...input.run,
    attempts: input.run.attempts.filter(
      (record) => !(record.step === step.id && record.attempt === input.attempt),
    ),
  });
  const findings = stepFindings(input.run, input.findingDecisions, step.id);
  const task = input.task;
  const type = task ? catalogue.taskType(task.type) : undefined;
  const handoffStep =
    handoff?.kind === 'transition'
      ? input.definition.steps.find((candidate) => candidate.id === handoff.from.step)
      : undefined;
  const handoffLabel =
    handoff?.kind === 'transition' && handoffStep?.kind === 'work'
      ? handoffStep.transitions.find((transition) => transition.id === handoff.transition)?.label
      : undefined;

  return {
    subject: input.subject,
    workflow: input.run.workflow,
    step: describeStep(step),
    attempt: input.attempt,
    finish: {
      transitions: describeTransitions(input.definition, step),
      ...(step.kind === 'work' && step.annotations.produces === 'tasks'
        ? {
            tasks: {
              rule: PRODUCED_TASKS_FINISH_RULE,
              ...(draftGatesOf(step).length > 0 ? { draftGates: draftGatesOf(step) } : {}),
            },
          }
        : {}),
      ...(notesGatesOf(step).length > 0 ? { notesGates: notesGatesOf(step) } : {}),
      ...(documentGatesOf(step).length > 0 ? { documentGates: documentGatesOf(step) } : {}),
      ...(step.kind === 'work' && input.subject.kind === 'specification'
        ? { taskDecisions: true as const }
        : {}),
    },
    ...(handoff ? { handoff } : {}),
    ...(handoffStep
      ? {
          handoffNames: {
            fromTitle: handoffStep.title,
            ...(handoffLabel !== undefined ? { label: handoffLabel } : {}),
          },
        }
      : {}),
    ...(findings ? { findings } : {}),
    ...(archetype
      ? {
          archetype: {
            id: archetype.id,
            title: archetype.title,
            ...(archetype.profile !== undefined ? { profile: archetype.profile } : {}),
            ...(archetype.instructions !== undefined
              ? { instructions: archetype.instructions }
              : {}),
            ...(sessionPolicyOf(archetype) !== 'any'
              ? { sessionPolicy: sessionPolicyOf(archetype) as 'own' | 'fresh' }
              : {}),
          },
        }
      : {}),
    ...(task
      ? {
          task: {
            id: task.taskId,
            title: task.title,
            type: task.type,
            ...(type?.instructions !== undefined ? { typeInstructions: type.instructions } : {}),
          },
        }
      : {}),
    ...(step.kind === 'work' && step.annotations.produces === 'tasks'
      ? {
          taskTypes: catalogue
            .taskTypes()
            .filter((candidate) => isTaskTypeAllowed(input.allowedTaskTypes, candidate.id))
            .map(({ id, title, description, useWhen }) => ({ id, title, description, useWhen })),
        }
      : {}),
    ...(step.kind === 'work' && input.subject.kind === 'specification'
      ? {
          existingTasks: input.tasks.map((existing) => ({
            id: existing.taskId,
            title: existing.title,
            type: existing.type,
            dependsOn: existing.dependsOn,
            status: existing.status,
            ...(existing.statusChange ? { statusChange: existing.statusChange } : {}),
            state: taskPosition(existing).state,
            readiness: taskReadiness(existing, input.tasks).kind,
          })),
          broken: input.broken,
        }
      : {}),
    ...compilePriorWork({
      run: input.run,
      step: step.id,
      attempt: input.attempt,
      catalogue,
      ...(task ? { task } : {}),
      tasks: input.tasks,
      broken: input.broken,
    }),
    ...(input.agent ? { agent: input.agent } : {}),
  };
}
