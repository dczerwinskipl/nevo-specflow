import type { ContinuationDecision } from '../continuation/resolve';
import { activeAttempt, decide, findStep, type RunPosition } from '@nevo/workflow';
import { WorkflowError } from '../errors';
import { exitGatesFor } from '../gates/evaluate';
import { planFindings } from '../findings/apply';
import { findingDecisionsOf } from '../findings/fold';
import type { AttemptFindings } from '../findings/model';
import { gateDraftsOf } from '../gates/drafts';
import { gateNotesOf } from '../gates/notes';
import { assertGatesSatisfied, type DraftsAdvice } from '../gates/read';
import {
  assertActorShape,
  assertFinishInput,
  assertFinishInputShape,
  type FinishInput,
} from '../input-schema';
import {
  applyTaskDecisions,
  materializeTasks,
  type TaskDecision,
  type TaskProposal,
  taskDecisionRefusal,
  putOnHold,
} from '../tasks/tasks';
import { requiresOwnerConfirmation } from '../definitions/effect-authority';
import { finishResultOf } from '../definitions/finish-result';
import type { WorkStep, WorkflowDefinition, WorkflowTransition } from '../definitions/model';
import {
  agentAttemptBindingOf,
  type PendingOwnerDecisions,
  type WorkflowActor,
  type WorkflowSubject,
} from '../state/model';
import {
  ownOperationIds,
  recoveredOperationIds,
  type ExecutionChange,
  type ExecutionSnapshot,
} from '../state/store';
import { assertAgentAuthority, assertSameSession, finishDigest } from './actors';
import {
  advance,
  applyEffects,
  assertNoNotesHoldCompletion,
  notesLeftOpen,
  assertNoOpenTasksAtCompletion,
  assertTasksDecidedAtWaitEntry,
  readCompletionNotes,
  continuationOf,
  settleWait,
  waitDecision,
  type AdvanceContext,
  type Decision,
} from './advance';
import {
  isoNow,
  loadSubject,
  ofSubject,
  type LoadedSubject,
  type WorkflowDependencies,
} from './loaded-execution';
import { assertNoHeldSuspensionOfTasks } from './held-suspension';
import { NO_POST_ACTIONS, type PostActionResult } from './post-actions';
import { ExecutionWorkingSet } from './working-set';

export interface FinishStepInput {
  readonly subject: WorkflowSubject;
  /** The attempt the caller worked on; a stale caller never completes a newer attempt. */
  readonly step: string;
  readonly attempt: number;
  readonly input: FinishInput & {
    /**
     * Required by, and only allowed for, a step that produces Tasks: the complete list of the
     * Specification's draft Tasks after this finish (`materializeTasks`).
     */
    readonly tasks?: readonly TaskProposal[];
    /**
     * Only for a Specification step: explicit status decisions on its Tasks, applied after `tasks`
     * and before the transition's effects. One decision that is not allowed rejects the finish.
     */
    readonly taskDecisions?: readonly TaskDecision[];
  };
  /**
   * Who finished, from trusted Runtime/CLI context (never an agent-supplied value). Its class must be
   * one the step allows and the class of the attempt's actor (a person never finishes an agent's
   * attempt), and an agent attempt started in a Session is finished by that Session only.
   */
  readonly actor: WorkflowActor;
}

export interface FinishStepResult {
  readonly subject: WorkflowSubject;
  readonly transition: string;
  readonly position: RunPosition;
  readonly continuation: ContinuationDecision;
  /** The Tasks the finish drafted (created or revised). */
  readonly createdTasks: readonly string[];
  /**
   * After a Task's finish, what the Specification needs: what it does next when the
   * finish completed its wait step or took its `task-escalated` transition, `tasks-stuck`, or
   * `task-escalated` (listing every escalated Task).
   */
  readonly specification?: ContinuationDecision;
  /** The finish completed the Specification, whose workflow allows it, with this many notes open. */
  readonly openNotesLeft?: number;
  /**
   * The request repeated the subject's last finish (same attempt, input and actor), for example after
   * a lost response: nothing changed, and the result is read from the recorded state.
   */
  readonly replayed?: true;
  /** What the host's post actions did after the finish (absent when it has none). */
  readonly postActions?: readonly PostActionResult[];
}

/**
 * Finish the active attempt of a subject and decide what follows. Finish never starts the next step
 * (except entering a wait step, which has no work); it records whether the Runtime may continue on
 * its own or the owner has to act.
 *
 * A Task transition that escalates puts the Task on hold with the feedback as its reason; a
 * Specification waiting for its Tasks takes its `task-escalated` transition, or needs the owner's
 * attention (`task-escalated`) when it declares none. The finish itself succeeds. A Specification finish
 * that would enter a wait step while a Task is `draft` or escalated is refused (`advance`), and so is
 * one that would end the run `terminal completed` while a Task is open (`WORKFLOW_TASKS_OPEN`, owner
 * decision A: a draft, one not started, a running, waiting or held one, or a broken one). A Task
 * that is not `ready` after its finish gets no continuation (`none {on-hold}`) and no attention.
 *
 * The findings of the input (`../findings`, ADR 0040) are recorded with the result. A result that
 * passes the judged work is refused while a blocking finding the step raised stays open
 * (`WORKFLOW_FINDINGS_OPEN`).
 *
 * The exit gates of the step that apply to the taken transition (`when`) must hold
 * (`WORKFLOW_GATE_UNSATISFIED` otherwise), checked inside the lock before anything is written.
 *
 * The attempt records the digest of the request: repeating the same finish returns the recorded
 * result without a change (its gates are not evaluated again), and any other finish of that attempt
 * is `WORKFLOW_ATTEMPT_MISMATCH`.
 *
 * Once the change is published (outside the lock) the host's post actions run (`./post-actions.ts`,
 * for a repeated finish too); their results are `postActions`. A failed post action does not fail
 * the finish.
 */
export async function finishStep(
  dependencies: WorkflowDependencies,
  request: FinishStepInput,
): Promise<FinishStepResult> {
  const operation = dependencies.operation ?? ((work) => work());

  return operation(async () => {
    const { result, stepTitle, operationIds } = await recordFinish(dependencies, request);
    const postActions = await (dependencies.postActions ?? NO_POST_ACTIONS).afterStepFinished({
      subject: request.subject,
      step: request.step,
      stepTitle,
      attempt: request.attempt,
      actor: request.actor,
      replayed: result.replayed === true,
      operationIds,
    });

    return postActions.length > 0 ? { ...result, postActions } : result;
  });
}

/** The recorded finish, and the title of the finished step (the post actions word their work with it). */
interface RecordedFinish {
  readonly result: FinishStepResult;
  readonly stepTitle: string;
}

function recordFinish(
  dependencies: WorkflowDependencies,
  request: FinishStepInput,
): Promise<RecordedFinish & { readonly operationIds: readonly string[] }> {
  return dependencies.serialize(async () => {
    const plan = await planFinish(
      dependencies,
      await dependencies.store.read(request.subject.specId),
      request,
    );
    // A replay publishes an empty change: the read showed the finish through a pending journal when
    // its publication crashed, and the empty change publishes that journal, so the files are complete.
    // A replay names the id it recovered only when that journal provably was this finish's own change
    // (its summary names this finish); a finish published before, or another operation's pending
    // change, names none (#259: nothing is committed in its name).
    const applied = await dependencies.store.apply(
      request.subject.specId,
      plan.kind === 'replayed' ? {} : plan.change,
    );
    const operationIds =
      plan.kind === 'replayed'
        ? recoveredOperationIds(applied, finishSummaries(request))
        : ownOperationIds(applied);

    return { result: plan.result, stepTitle: plan.stepTitle, operationIds };
  });
}

/** The summary of a finish held for the owner's confirmation. */
const heldFinishSummary = (summary: string): string => `${summary}, for the owner's confirmation`;

/** The summaries a finish's change is recorded with: the finish, and the finish held for the owner. */
function finishSummaries(
  request: Pick<FinishStepInput, 'subject' | 'step' | 'attempt'>,
): [string, string] {
  const summary = `finish step ${request.step}${ofSubject(request.subject)} (attempt ${request.attempt})`;

  return [summary, heldFinishSummary(summary)];
}

/**
 * A finish planned on a snapshot, nothing written: `planned` with the one change that records it,
 * or `replayed` when the request repeats the subject's last finish (nothing to change).
 */
export type FinishPlan =
  | ({ readonly kind: 'replayed' } & RecordedFinish)
  | ({
      readonly kind: 'planned';
      readonly change: ExecutionChange;
      /** The transition the finish takes. */
      readonly transition: string;
    } & RecordedFinish);

export interface FinishPlanOptions {
  /**
   * The finish is an agent's proposal of an agent step execution attempt, or its finalize: the only path that
   * finishes such an attempt for its agent. A proposal that takes a decision only the owner takes
   * (D17) is planned held for the owner's confirmation (`awaiting-confirmation`); any other agent
   * finish taking one is refused with `WORKFLOW_OWNER_DECISION_REQUIRED`.
   */
  readonly agentProposal?: boolean;
  /** The finalize of a proposal: its `taskHolds`, recorded with the Task decisions held for the owner. */
  readonly taskHolds?: Readonly<Record<string, number>>;
}

/**
 * An attempt started by agent step execution advances only through its proposal and finalize (the agent's own
 * Turn never finishes it directly); an owner finishes it only by taking it over.
 */
function assertNotBoundAttempt(
  run: LoadedSubject['run'],
  request: FinishStepInput,
  options: FinishPlanOptions,
): void {
  if (
    request.actor.class === 'agent' &&
    !options.agentProposal &&
    agentAttemptBindingOf(activeAttempt(run)) !== undefined
  ) {
    throw new WorkflowError(
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      `The attempt ${request.step}#${String(request.attempt)} was started with Run with agent: its agent submits a finish proposal, which is applied when its Turn ends.`,
    );
  }
}

/**
 * Every rule of a finish, judged on `snapshot` without writing anything: the input, the actor, the
 * coordinator's decision, the produced drafts and Task decisions, the effects, open Tasks and the
 * exit gates. The caller holds the `serialize` section the snapshot was read in; an owner's finish
 * applies the change at once, an agent's proposal records it and is applied when it is finalized.
 */
export async function planFinish(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  request: FinishStepInput,
  options: FinishPlanOptions = {},
): Promise<FinishPlan> {
  assertFinishInputShape(request.input);
  const { subject } = request;
  const loaded = loadSubject(dependencies.catalogue, snapshot, subject);
  assertFinishInput(request.input);
  assertActorShape(request.actor);
  // Only the active attempt has a Session to match; a finish of an ended attempt is a retry (or
  // a stale request) that the coordinator decides by its digest and actor.
  const position = loaded.run.position;
  if (
    position.state === 'active' &&
    position.step === request.step &&
    position.attempt === request.attempt
  ) {
    assertSameSession(loaded.run, request.actor);
    assertNotBoundAttempt(loaded.run, request, options);
  }

  const completionNotes = await readCompletionNotes(
    dependencies.store,
    dependencies.catalogue,
    snapshot,
  );
  const context: AdvanceContext = {
    set: new ExecutionWorkingSet(snapshot, dependencies.catalogue),
    catalogue: dependencies.catalogue,
    at: isoNow(dependencies),
    ...(completionNotes !== undefined ? { completionNotes } : {}),
  };
  const command = finishCommand(loaded.definition, request, context.at);
  const taking = decide(loaded.definition, loaded.run, command);
  if (taking.replayed) {
    return {
      kind: 'replayed',
      result: replayedFinish(context, loaded, taking),
      stepTitle: findStep(loaded.definition, request.step)?.title ?? request.step,
    };
  }

  const [taken] = taking.declaredEffects;
  const step = findStep(loaded.definition, request.step);
  if (taken?.source !== 'transition' || step?.kind !== 'work') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A finish took no transition.');
  }

  const transition = taken.transition;
  const produces = step.annotations.produces === 'tasks';
  if (produces !== (request.input.tasks !== undefined)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      produces
        ? `The step "${step.id}" finishes with the list of Tasks it produced.`
        : `The step "${step.id}" does not produce Tasks.`,
    );
  }

  if (subject.kind === 'task' && request.input.taskDecisions !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Only a Specification step decides the status of Tasks.',
    );
  }

  // The findings are recorded with the result, so they take effect exactly when it does.
  const findings = planFindings({
    run: loaded.run,
    decisions: findingDecisionsOf(snapshot, subject),
    step,
    actorClass: request.actor.class,
    entries: request.input.findings,
    transition,
  });
  const decision = findings
    ? decide(loaded.definition, loaded.run, { ...command, hostData: findings })
    : taking;

  // No agent takes a decision only the owner takes (D17). An agent attempt's proposal taking one is
  // held for the owner's confirmation; any other agent finish is refused, judged before anything is
  // planned, so the agent learns it before the drafts, Tasks and gates.
  const taskDecisions = request.input.taskDecisions ?? [];
  const forOwner =
    request.actor.class === 'agent' && needsOwnerConfirmation(transition, taskDecisions);
  if (forOwner && !options.agentProposal) {
    assertAgentAuthority(transition, taskDecisions);
  }

  context.set.setRun(subject, decision.nextRun);
  const createdTasks = produces ? draftTasks(context, request) : [];
  // Every rule of the finish as if the owner took it, so a held proposal is one the owner can
  // confirm as it stands (the confirmation judges it again then).
  const { continuation, specification } = await completeFinish(dependencies, context, {
    loaded,
    step,
    transition,
    decision,
    taskDecisions,
    ...(request.input.feedback !== undefined ? { feedback: request.input.feedback } : {}),
    advice: request.actor.class === 'agent' ? 'agent' : 'owner',
  });
  const openNotesLeft = notesLeftOpen(context);
  const [summary] = finishSummaries(request);
  if (forOwner) {
    return planHeldFinish(dependencies, snapshot, request, {
      loaded,
      taskDecisions,
      findings,
      taskHolds: options.taskHolds,
      summary,
      stepTitle: step.title,
    });
  }

  return {
    kind: 'planned',
    change: { ...context.set.change(), summary },
    transition: transition.id,
    result: {
      subject,
      transition: transition.id,
      position: context.set.run(subject).position,
      continuation,
      createdTasks,
      ...(specification && specification.kind !== 'none' ? { specification } : {}),
      ...(openNotesLeft !== undefined ? { openNotesLeft } : {}),
    },
    stepTitle: step.title,
  };
}

/**
 * Whether an agent's finish takes a decision only the owner takes (D17): a transition that needs
 * the owner's confirmation (`requiresOwnerConfirmation`) or status decisions on Tasks.
 */
export function needsOwnerConfirmation(
  transition: WorkflowTransition,
  taskDecisions: readonly unknown[],
): boolean {
  return requiresOwnerConfirmation(transition) || taskDecisions.length > 0;
}

/**
 * The change of an agent's finish held for the owner's confirmation (D17): the attempt ends with its
 * transition and the run waits there (`awaiting-confirmation`); the Task drafts the finish produced
 * are written (the owner confirms what they see), its Task decisions are kept with the pending
 * confirmation, and nothing else is applied: no effect, no decision, no next step.
 */
function planHeldFinish(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  request: FinishStepInput,
  held: {
    readonly loaded: LoadedSubject;
    readonly taskDecisions: readonly TaskDecision[];
    readonly findings: AttemptFindings | undefined;
    readonly taskHolds: FinishPlanOptions['taskHolds'];
    readonly summary: string;
    readonly stepTitle: string;
  },
): FinishPlan {
  const { subject } = request;
  const context: AdvanceContext = {
    set: new ExecutionWorkingSet(snapshot, dependencies.catalogue),
    catalogue: dependencies.catalogue,
    at: isoNow(dependencies),
  };
  const decisions: PendingOwnerDecisions | undefined =
    held.taskDecisions.length > 0
      ? {
          kind: 'owner-decisions',
          taskDecisions: held.taskDecisions.map((entry) => ({
            taskId: entry.taskId,
            status: entry.status,
            ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
            ...(held.taskHolds?.[entry.taskId] !== undefined
              ? { hold: held.taskHolds[entry.taskId] }
              : {}),
          })),
        }
      : undefined;
  const decision = decide(held.loaded.definition, held.loaded.run, {
    ...finishCommand(held.loaded.definition, request, context.at),
    ...(held.findings ? { hostData: held.findings } : {}),
    confirmation: decisions ? { hostData: decisions } : {},
  });
  const outcome = decision.finished?.outcome;
  if (outcome?.kind !== 'transition') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A held finish took no transition.');
  }

  context.set.setRun(subject, decision.nextRun);
  const createdTasks = request.input.tasks !== undefined ? draftTasks(context, request) : [];

  return {
    kind: 'planned',
    change: { ...context.set.change(), summary: heldFinishSummary(held.summary) },
    transition: outcome.transition,
    result: {
      subject,
      transition: outcome.transition,
      position: decision.nextRun.position,
      continuation: { kind: 'none', reason: 'awaiting-confirmation' },
      createdTasks,
    },
    stepTitle: held.stepTitle,
  };
}

/** What a finish (or the owner's confirmation of a held one) applies once its transition is taken. */
export interface FinishCompletion {
  readonly loaded: LoadedSubject;
  readonly step: WorkStep;
  readonly transition: WorkflowTransition;
  /** The coordinator's decision that took the transition, already set as the subject's run. */
  readonly decision: Decision;
  readonly taskDecisions: readonly TaskDecision[];
  readonly feedback?: string;
  /** Whose fix a refused `drafts` gate describes: an agent planner's or the owner's. */
  readonly advice: DraftsAdvice;
}

/**
 * The consequences of a taken transition, planned in `context` (whose run is the decision's): the
 * Task decisions, the transition's effects, a Task's escalation, then the rules on the planned state
 * (open Tasks at a completion, the exit gates) and what follows. Nothing is written.
 */
export async function completeFinish(
  dependencies: WorkflowDependencies,
  context: AdvanceContext,
  completion: FinishCompletion,
): Promise<{
  readonly continuation: ContinuationDecision;
  readonly specification?: ContinuationDecision;
}> {
  const { loaded, step, transition, decision } = completion;
  const { subject } = loaded;
  // The drafts as the finish's own Task list leaves them, before its decisions and effects (an
  // effect that approves drafts does not exempt them from a `drafts` gate).
  const drafted = step.annotations.produces === 'tasks' ? context.set.tasks() : [];
  await assertNoHeldSuspensionOfTasks(
    dependencies.holds,
    subject.specId,
    completion.taskDecisions.filter((entry) => {
      const decided = context.set.tasks().find((task) => task.taskId === entry.taskId);

      return (
        decided !== undefined && taskDecisionRefusal(decided, entry.status) === 'active-attempt'
      );
    }),
  );
  for (const task of applyTaskDecisions(
    context.set.tasks(),
    completion.taskDecisions,
    context.at,
  )) {
    context.set.setTask(task);
  }

  applyEffects(context, decision.declaredEffects);
  if (subject.kind === 'task' && transition.annotations.escalate) {
    const feedback = completion.feedback?.trim();
    context.set.setTask({
      ...context.set.task(subject.taskId),
      ...putOnHold(context.set.task(subject.taskId)),
      statusChange: {
        source: 'escalation',
        at: context.at,
        ...(feedback ? { reason: feedback } : {}),
      },
    });
  }

  // Open Tasks refuse a completion first (no gate would help), judged on the planned Tasks: the
  // finish's own drafts, decisions and effects count. `advance` asks the same rule again. Open
  // decision requests next (#328 S2), on the same planned Tasks (a cancelled Task reopens a request
  // carried out as that Task).
  assertNoOpenTasksAtCompletion(context, subject, transition.target);
  assertNoNotesHoldCompletion(context, subject, transition.target);
  // The same for a wait step entered while a Task is undecided: no gate would help either.
  assertTasksDecidedAtWaitEntry(context, subject, loaded.definition, transition.target);

  // The authoritative check of the exit gates, after every input rule, on nothing written yet (the
  // change above is only planned). A repeated finish never evaluates them again.
  // A `drafts` gate judges the drafts as this finish leaves them: its own new drafts (their
  // generated task.md only planned), revised ones (their task.md on disk), none it cancels.
  // A `notes` gate judges the notes in the state this finish leaves: a draft it cancels reopens a
  // note resolved with it, a Task whose run it ends lets its open notes fall back to the
  // Specification (ADR 0032). A refusal writes nothing.
  await assertGatesSatisfied(
    dependencies.references,
    subject,
    'exit',
    step,
    exitGatesFor(step, transition.result),
    {
      ...(step.annotations.produces === 'tasks'
        ? {
            drafts: gateDraftsOf({
              documents: dependencies.references,
              specId: subject.specId,
              step: step.id,
              tasks: drafted.filter((task) => context.set.task(task.taskId).status !== 'cancelled'),
              planned: (taskId) => context.set.plannedTaskDocument(taskId),
            }),
          }
        : {}),
      notes: gateNotesOf(dependencies.store, context.set.base(), context.set.tasks()),
    },
    completion.advice,
  );

  const held =
    subject.kind === 'task' &&
    transition.target.kind !== 'terminal' &&
    context.set.task(subject.taskId).status !== 'ready';
  const continuation: ContinuationDecision = held
    ? { kind: 'none', reason: 'on-hold' }
    : advance(context, subject, loaded.definition, decision.intent);
  const specification = subject.kind === 'task' ? settleWait(context) : undefined;

  return { continuation, ...(specification ? { specification } : {}) };
}

/** The coordinator's finish command of a request. */
/**
 * The coordinator's finish command. Without a result it carries rule B's (`finishResultOf`); the
 * digest stays the one of the request as it was sent, so a retry is matched as it was made.
 */
function finishCommand(definition: WorkflowDefinition, request: FinishStepInput, at: string) {
  const step = findStep(definition, request.step);
  const result = step ? finishResultOf(step, request.input.result) : request.input.result;

  return {
    kind: 'finish' as const,
    at,
    step: request.step,
    attempt: request.attempt,
    actor: request.actor,
    ...(result !== undefined ? { result } : {}),
    ...(request.input.feedback !== undefined ? { feedback: request.input.feedback } : {}),
    ...(request.input.artifacts !== undefined ? { artifacts: request.input.artifacts } : {}),
    requestDigest: finishDigest(request),
  };
}

/**
 * The result of a repeated finish, read from the state as it is now (the Engine may have settled
 * the wait the finish entered since): nothing is planned.
 */
function replayedFinish(
  context: AdvanceContext,
  loaded: LoadedSubject,
  decision: Decision,
): FinishStepResult {
  const { subject } = loaded;
  const finished = decision.finished;
  if (finished?.outcome?.kind !== 'transition') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A repeated finish names no transition.');
  }

  return {
    subject,
    transition: finished.outcome.transition,
    position: decision.nextRun.position,
    continuation: recordedContinuation(context, loaded, decision),
    createdTasks: context.set
      .tasks()
      .filter(
        (candidate) =>
          candidate.origin.kind === 'produced' &&
          candidate.origin.step === finished.step &&
          candidate.origin.attempt === finished.attempt,
      )
      .map((candidate) => candidate.taskId),
    replayed: true,
  };
}

/**
 * What follows a decision that changed nothing (a repeated request), read from the state as it is
 * now: nothing is planned.
 */
export function recordedContinuation(
  context: AdvanceContext,
  loaded: LoadedSubject,
  decision: Decision,
): ContinuationDecision {
  const { subject, definition } = loaded;
  const run = decision.nextRun;
  const task = subject.kind === 'task' ? context.set.task(subject.taskId) : undefined;

  return decision.intent.kind === 'await-event'
    ? waitDecision(decision.intent.step, context.set.tasks(), context.set.brokenTasks())
    : decision.intent.kind === 'await-confirmation'
      ? { kind: 'none', reason: 'awaiting-confirmation' }
      : task && run.position.state !== 'terminal' && task.status !== 'ready'
        ? { kind: 'none', reason: 'on-hold' }
        : continuationOf(run, definition, context.catalogue);
}

function draftTasks(context: AdvanceContext, request: FinishStepInput): readonly string[] {
  const specification = context.set.specification();
  const drafted = materializeTasks({
    specId: specification.specId,
    proposals: request.input.tasks ?? [],
    existing: context.set.tasks(),
    allowedTypes: specification.taskTypes,
    taskType: (id) => context.catalogue.taskType(id),
    workflow: (id) => context.catalogue.workflow(id),
    origin: { kind: 'produced', step: request.step, attempt: request.attempt },
    at: context.at,
  });
  for (const task of drafted.changed) {
    context.set.setTask(task);
  }

  return drafted.created;
}
