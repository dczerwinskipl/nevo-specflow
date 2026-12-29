import { findStep } from '@nevo/workflow';

import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type {
  AttentionAction,
  AttentionItem,
  AttentionItemReason,
  HeldTaskBlocks,
} from '../attention/model';
import type { ContinuationDecision } from '../continuation/resolve';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition } from '../definitions/model';
import { findingDecisionsOf } from '../findings/fold';
import { runFindingSignals, runFindings } from '../findings/read';
import { describeFindingSignal } from '../findings/signals';
import {
  isTaskClosed,
  pendingTaskDecisions,
  taskReadiness,
  tasksOpenAtCompletion,
  type BlockingTask,
  type OpenTask,
} from '../tasks/tasks';
import {
  isTaskEscalated,
  pendingOwnerDecisionsOf,
  type ExecutionTask,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';
import type { ExecutionSnapshot, UnreadableNoteFile } from '../state/store';
import type { SpecificationAttemptCommitWait } from '../../specs/uncommitted/attempts';
import { openNotesOf, type CompletionNotes } from '../state/completion-notes';
import { unreadableNoteFilesCount, unreadableNoteFilesText } from '../state/note-files';
import { openNotesHoldCompletion } from './completion-point';
import {
  answerOf,
  awaitedAttemptOf,
  NO_RESULT_ANSWERS,
  type ResultAnswers,
} from './result-answers';
import { heldTasksAnswered, openDecisionsOf, type OpenDecision } from '../state/decision-requests';
import {
  completes,
  continuationOf,
  waitCompletionTransition,
  waitDecision,
  waitRecoveryBlockers,
} from './advance';
import { asksOwnerToCarryOut } from './decision-carrier';
import { decisionReturnsOf } from './decision-facts';
import { executionTasks, pinnedDefinitionIfUnchanged } from './loaded-execution';
import type { StartBlocker } from './start-blockers';

/**
 * The attention items of a Specification's execution that its canonical state decides, the same
 * decisions the operations return (`continuationOf`, `waitDecision`):
 *
 * - a broken Task: `task-broken`;
 * - a subject `ready` on a step: what its last event decided (a finished attempt's transition with
 *   the Session that finished it, or an owner return), when the owner has to act;
 * - a Specification active on its wait step: `task-escalated` or `tasks-stuck` (with the Tasks to
 *   resolve);
 * - a Task on hold that the user has to resume or cancel ({@link heldTaskAttention}): escalated,
 *   waited on directly by an open Task, or refusing the finish of the Specification's active step to
 *   `completed`, unless the Specification's item already names it;
 * - a subject whose agent result waits for the owner (`awaiting-confirmation`): Confirm or Reject,
 *   with the attempt (`confirmationAttempt`), unless their answer is saved and waits to be applied
 *   (ADR 0049; one that could not be applied asks again); a suspension held for the owner (`held`, #328) is one
 *   too, its attempt still active;
 * - a run that has not ended whose definition is not available (it carries none, and the loaded one
 *   is missing or changed): `definition-changed`
 *   (its next operation fails with `WORKFLOW_DEFINITION_CHANGED`);
 * - nothing for a subject that is being worked on, has not started or has ended, and for a Task
 *   that is neither `ready` nor such a hold;
 * - with `notes` (`specificationCompletionNotes`) and a run that
 *   has not ended, one decision item beside the Specification's workflow item (#328 S2):
 *   `decision-required` while a request waits for the owner, else `decision-unexecuted` while a
 *   decision is left to the owner to be carried out (its `carrier`); a wait that would settle to `completed` is then held, so `wait-ready-to-settle` gives
 *   way to it;
 * - with them too, one `notes-open` item while the step the Specification is at completes it and
 *   open notes nobody accounted for hold that (`openNotesHoldCompletion`). A wait's
 *   `wait-ready-to-settle` gives way to it;
 * - with them too, one `notes-unreadable` item while a note file does not read back, wherever the run
 *   is and also before it starts: it is a defect of its own;
 * - one item per run that has not ended whose findings repeat (`findings-repeat`, ADR 0040), beside
 *   any other item and whatever the run is doing, since the next round may start on its own.
 *
 * The start blockers of a Task that has not started need the action projection (context and gates
 * are read from the documents): {@link startBlockerAttention} adds them where the projection is
 * read (`inspectActions`, `readExecution`). Broken Tasks come first, then the Specification, then
 * its Tasks in id order. A Specification position that does not follow from its history fails with
 * `WORKFLOW_STATE_CORRUPT`.
 */
export function deriveAttention(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
  notes?: CompletionNotes,
  /**
   * The suspensions held for the owner in the checkout (`held-suspension` waits, #328): each one of
   * this Specification is an `awaiting-confirmation` item of its subject. Absent: none read.
   */
  suspensions: readonly Pick<
    SpecificationAttemptCommitWait,
    'subject' | 'step' | 'attempt' | 'stepTitle'
  >[] = [],
  /** The owner's answers that are not applied (ADR 0049): a saved one leaves nothing to do. */
  answers: ResultAnswers = NO_RESULT_ANSWERS,
): AttentionItem[] {
  const specification = snapshot.specification?.value;
  const decisions = notes?.entries;
  const unreadable =
    specification?.run.position.state === 'terminal' ? [] : (notes?.unreadable ?? []);
  const { tasks, broken } = executionTasks(catalogue, snapshot);
  const items: AttentionItem[] = broken.map((taskId) =>
    item({ kind: 'task', specId: snapshot.specId, taskId }, 'task-broken', {}),
  );
  const add = (
    subject: WorkflowSubject,
    decision: ContinuationDecision | undefined,
    definition: WorkflowDefinition,
  ) => {
    if (decision?.kind === 'attention') {
      items.push(fromDecision(subject, decision, definition));
    }
  };

  const changed = (subject: WorkflowSubject, run: WorkflowRun) => {
    if (run.position.state !== 'terminal') {
      items.push(definitionChangedItem(subject, run));
    }
  };

  // Tasks run without a Specification run, so only a started Specification adds its own item.
  let finish: HeldTaskInput['finish'];
  let decidingStep: HeldTaskInput['decidingStep'];
  let decidedByResult: HeldTaskInput['decidedByResult'];
  let decisionItem: AttentionItem | undefined;
  let notesItem: AttentionItem | undefined;
  let findingsItem: AttentionItem | undefined;
  if (specification) {
    const subject: WorkflowSubject = { kind: 'specification', specId: specification.specId };
    const run = specification.run;
    const definition = pinnedDefinitionIfUnchanged(catalogue, run);
    const position = run.position;
    const open =
      decisions !== undefined && position.state !== 'terminal' ? openDecisionsOf(decisions) : [];
    decisionItem = decisionAttention(subject, decisions ?? [], open, definition, run);
    notesItem = notesAttention(
      subject,
      decisions,
      definition !== undefined && openNotesHoldCompletion(definition, run, tasks, broken),
    );
    findingsItem = findingsAttention(snapshot, subject, definition, run);
    const step =
      definition && position.state === 'active' ? findStep(definition, position.step) : undefined;
    // A work step the Specification is at (ready or active) lists every Task in its context
    // (`existingTasks`) and decides them with `taskDecisions`: it handles an escalation.
    if (
      definition &&
      (position.state === 'ready' || position.state === 'active') &&
      findStep(definition, position.step)?.kind === 'work'
    ) {
      const attempt =
        position.state === 'active'
          ? run.attempts.find(
              (record) => record.step === position.step && record.attempt === position.attempt,
            )
          : undefined;
      decidingStep = { agentActive: attempt?.actor?.class === 'agent' };
    }

    if (!definition) {
      changed(subject, run);
    } else if (position.state === 'ready') {
      add(subject, continuationOf(run, definition, catalogue), definition);
    } else if (position.state === 'awaiting-confirmation') {
      items.push(...awaitingConfirmationItems(subject, run, definition, answers));
      decidedByResult = decidedByPendingResult(run, position, tasks);
    } else if (step?.kind === 'wait' && position.state === 'active') {
      if (waitRecoveryBlockers(tasks, broken).length === 0) {
        const transition = waitCompletionTransition(definition, position.step);
        // A wait that would settle to `completed` stays while decision requests or notes hold it:
        // their items say what to do instead.
        const completing = transition !== undefined && completes(transition.target);
        if (
          !completing ||
          (open.length === 0 && unreadable.length === 0 && notesItem === undefined)
        ) {
          items.push(
            item(subject, transition ? 'wait-ready-to-settle' : 'wait-transition-missing', {
              step: position.step,
              ...(transition
                ? { waitAttempt: { step: position.step, attempt: position.attempt } }
                : {}),
            }),
          );
        }
      } else {
        add(subject, waitDecision(position.step, tasks, broken), definition);
      }
    } else if (step?.kind === 'work') {
      // The rule the finish and the projection ask (`tasks-open`), on the current Tasks.
      const completing = step.transitions.find((transition) => completes(transition.target));
      const openTasks = completing
        ? tasksOpenAtCompletion(subject, completing.target, tasks, broken)
        : [];
      finish =
        openTasks.length > 0
          ? { step: step.id, stepTitle: step.title, open: openTasks }
          : undefined;
    }
  }

  if (decisionItem !== undefined) {
    items.push(decisionItem);
  }

  if (unreadable.length > 0) {
    items.push(unreadableNotesItem(snapshot.specId, unreadable));
  }

  if (notesItem !== undefined) {
    items.push(notesItem);
  }

  if (findingsItem !== undefined) {
    items.push(findingsItem);
  }

  const named = new Set(
    items.flatMap((entry) => (entry.subject.kind === 'specification' ? (entry.taskIds ?? []) : [])),
  );
  const held = new Map(
    heldTaskAttention({
      specId: snapshot.specId,
      tasks,
      named,
      ...(decidingStep !== undefined ? { decidingStep } : {}),
      ...(decidedByResult !== undefined ? { decidedByResult } : {}),
      answered: heldTasksAnswered(decisions ?? []),
      ...(finish ? { finish } : {}),
    }).map((entry) => [entry.subject.taskId, entry] as const),
  );

  for (const task of tasks) {
    const repeating =
      task.run && !isTaskClosed(task)
        ? findingsAttention(
            snapshot,
            { kind: 'task', specId: task.specId, taskId: task.taskId },
            pinnedDefinitionIfUnchanged(catalogue, task.run),
            task.run,
          )
        : undefined;
    if (repeating) {
      items.push(repeating);
    }

    // A held Task is never `ready`, so it has no other workflow item.
    const hold = held.get(task.taskId);
    if (hold) {
      items.push(hold);
      continue;
    }

    // A Task that has not started has no run: its start blockers come from the projection.
    const run = task.run;
    if (!run || task.status !== 'ready') {
      continue;
    }

    const subject: WorkflowSubject = { kind: 'task', specId: task.specId, taskId: task.taskId };
    const definition = pinnedDefinitionIfUnchanged(catalogue, run);
    if (!definition) {
      changed(subject, run);
    } else if (run.position.state === 'ready') {
      add(subject, continuationOf(run, definition, catalogue), definition);
    } else if (run.position.state === 'awaiting-confirmation') {
      items.push(...awaitingConfirmationItems(subject, run, definition, answers));
    }
  }

  for (const wait of suspensions) {
    if (wait.subject.specId !== snapshot.specId) {
      continue;
    }

    const { taskId } = wait.subject;
    const subject: WorkflowSubject =
      taskId !== undefined
        ? { kind: 'task', specId: snapshot.specId, taskId }
        : { kind: 'specification', specId: snapshot.specId };
    items.push(
      item(subject, 'awaiting-confirmation', {
        step: wait.step,
        stepTitle: wait.stepTitle,
        confirmationAttempt: { step: wait.step, attempt: wait.attempt },
        message: `The agent proposes to suspend ${wait.stepTitle} with unfinished work and waits for you: confirm it (the work is committed as work in progress and the step is suspended), or reject it with what to do instead.`,
      }),
    );
  }

  return items;
}

/**
 * The Specification's one decision item (#328 S2): `decision-required` with the requests that wait
 * for the owner (open the first; return the Specification when it can), else `decision-unexecuted`
 * with the decided ones the owner has to see carried out (`carrier`). None when an agent carries out
 * every decided request, or the step the run is at waits for the owner first (its own item says so), or the pinned workflow changed (no facts to judge by).
 */
function decisionAttention(
  subject: WorkflowSubject,
  entries: readonly AgentNoteEntry[],
  open: readonly OpenDecision[],
  definition: WorkflowDefinition | undefined,
  run: WorkflowRun,
): AttentionItem | undefined {
  const awaiting = open.filter((decision) => decision.phase === 'awaiting-owner');
  const notesOf = (list: readonly OpenDecision[]) =>
    list.map(({ noteId, title }) => ({ noteId, title }));
  if (awaiting.length > 0) {
    const returns = definition !== undefined ? decisionReturnsOf(definition, run) : [];

    return item(subject, 'decision-required', {
      notes: notesOf(awaiting),
      action: 'open-decision',
      ...(returns.length > 0 ? { secondaryAction: 'return-to-step' as const } : {}),
      message: `${count(awaiting.length, 'decision request waits', 'decision requests wait')} for you: ${titles(awaiting)}. Decide each, or return the specification to an earlier step.`,
    });
  }

  const decided = entries.flatMap(({ note, state }) =>
    state.decision?.phase === 'awaiting-execution' && asksOwnerToCarryOut(state.decision.carrier)
      ? [{ noteId: note.id, title: note.title }]
      : [],
  );
  if (decided.length === 0) {
    return undefined;
  }

  return item(subject, 'decision-unexecuted', {
    notes: decided,
    message: `${count(decided.length, 'decision is', 'decisions are')} not carried out and no agent will do it by itself: ${titles(decided)}. Start an agent for ${decided.length === 1 ? 'it' : 'each'}.`,
  });
}

/**
 * The Specification's one item about open notes nobody accounted for, only while they hold its
 * completion now (`holds`: `openNotesHoldCompletion`).
 */
function notesAttention(
  subject: WorkflowSubject,
  entries: readonly AgentNoteEntry[] | undefined,
  holds: boolean,
): AttentionItem | undefined {
  const notes = entries !== undefined && holds ? openNotesOf(entries) : [];

  return notes.length > 0
    ? item(subject, 'notes-open', {
        notes,
        message: `${count(notes.length, 'unaccounted note blocks', 'unaccounted notes block')} completing the specification: ${titles(notes)}. Resolve, reject or plan each one, or postpone it outside the specification.`,
      })
    : undefined;
}

/** The Specification's one item about note files that do not read back. */
const unreadableNotesItem = (specId: string, files: readonly UnreadableNoteFile[]): AttentionItem =>
  item({ kind: 'specification', specId }, 'notes-unreadable', {
    noteFiles: files,
    message: `${unreadableNoteFilesCount(files)}: ${unreadableNoteFilesText(files)}. This blocks completing the specification; restore or correct ${files.length === 1 ? 'the file' : 'the files'}.`,
  });

/**
 * The run's one item about findings that repeat or work sent back too often (ADR 0040): it says what
 * repeats and offers a return when the run may return. It holds nothing back. None for an ended run
 * or a changed definition.
 */
function findingsAttention(
  snapshot: ExecutionSnapshot,
  subject: WorkflowSubject,
  definition: WorkflowDefinition | undefined,
  run: WorkflowRun,
): AttentionItem | undefined {
  if (definition === undefined) {
    return undefined;
  }

  const decisions = findingDecisionsOf(snapshot, subject);
  const signals = runFindingSignals(definition, run, decisions);
  const [first] = signals;
  if (first === undefined) {
    return undefined;
  }

  // Work sent back too often is about the step it waits at, not the one that judged it.
  const returned = first.kind === 'returned-repeatedly';
  const step = returned && run.position.state === 'ready' ? run.position.step : first.step;
  const title = findStep(definition, step)?.title;

  return item(subject, 'findings-repeat', {
    step,
    ...(title !== undefined ? { stepTitle: title } : {}),
    findingSignals: signals,
    action: runFindings(definition, run, decisions) ? 'review-findings' : 'view-result',
    ...(decisionReturnsOf(definition, run).length > 0
      ? { secondaryAction: 'return-to-step' as const }
      : {}),
    message: `${signals.map(describeFindingSignal).join(' ')}${returned ? '' : ' Decide how to go on: reject a finding, accept its risk, return to an earlier step, or let the work continue.'}`,
  });
}

const titles = (list: readonly { readonly title: string }[]) =>
  `${list
    .slice(0, 3)
    .map(({ title }) => `"${title}"`)
    .join(', ')}${list.length > 3 ? ` (+${String(list.length - 3)})` : ''}`;

/** An agent's result that waits for the owner's Confirm or Reject (D17), on its subject. */
function awaitingConfirmationItems(
  subject: WorkflowSubject,
  run: WorkflowRun,
  definition: WorkflowDefinition,
  answers: ResultAnswers,
): AttentionItem[] {
  const record = awaitedAttemptOf(run);
  const answer = answerOf(answers, record);
  if (!record || answer?.state === 'saved') {
    return [];
  }

  const title = findStep(definition, record.step)?.title;

  return [
    item(subject, 'awaiting-confirmation', {
      step: record.step,
      ...(title !== undefined ? { stepTitle: title } : {}),
      confirmationAttempt: { step: record.step, attempt: record.attempt },
      ...(answer
        ? {
            answer: 'needs-review' as const,
            message: `Your ${answer.decision === 'confirm' ? 'Confirm' : 'Reject'} of the agent's result of ${title ?? record.step} was not applied: ${answer.reason.message} Look at the result again, then confirm or reject it.`,
          }
        : {}),
    }),
  ];
}

/** The Tasks the pending result's Task decisions settle once the owner confirms it. */
function decidedByPendingResult(
  run: WorkflowRun,
  position: Extract<WorkflowRun['position'], { state: 'awaiting-confirmation' }>,
  tasks: readonly ExecutionTask[],
): ReadonlySet<string> {
  const record = run.attempts.find(
    (attempt) => attempt.step === position.step && attempt.attempt === position.attempt,
  );
  const { open, conflicts } = pendingTaskDecisions(tasks, pendingOwnerDecisionsOf(record));
  const refused = new Set(conflicts.map((conflict) => conflict.taskId));

  return new Set(open.map((decision) => decision.taskId).filter((id) => !refused.has(id)));
}

export interface HeldTaskInput {
  readonly specId: string;
  /** The readable Tasks (`executionTasks`). */
  readonly tasks: readonly ExecutionTask[];
  /** The Tasks the Specification's own item names (`task-escalated`, `tasks-stuck`). */
  readonly named: ReadonlySet<string>;
  /**
   * The Specification work step it is at (ready or active), which decides the escalated Tasks
   * itself (its context lists them, its finish takes `taskDecisions`): no Task item for them, except
   * one whose decision request the owner answered while no agent works on the step (`agentActive`).
   */
  readonly decidingStep?: { readonly agentActive: boolean };
  /** The escalated Tasks whose own decision requests are answered (`heldTasksAnswered`). */
  readonly answered?: ReadonlySet<string>;
  /**
   * The Tasks a result that waits for the owner's Confirm decides: Confirm or Reject is their
   * action, so a Resume beside it would ask for the same twice.
   */
  readonly decidedByResult?: ReadonlySet<string>;
  /**
   * The Specification's active work step when its finish to `completed` is refused now
   * (`tasksOpenAtCompletion`): the step, its title and the open Tasks that refuse it.
   */
  readonly finish?: {
    readonly step: string;
    readonly stepTitle: string;
    readonly open: readonly OpenTask[];
  };
}

/**
 * The attention of the Tasks on hold that the user has to resume or cancel (owner decision
 * 2026-11-16: Requires attention means the user must act; the On hold status alone is never
 * enough). At most one item per held Task that no Specification item names (`named`), in Task
 * order:
 *
 * - escalated (`statusChange.source: escalation`): `task-escalated` on the Task, unless the
 *   Specification is at a work step (`decidingStep`), which decides it: the agent or the step's
 *   owner acts there, and a second item would invite a race (resumed while the step decides). Once
 *   the owner has answered the decision request of the attempt that escalated (`answered`), the item
 *   is there at a work step too, because the answer does not resume the Task; not while an agent
 *   works on the step, which may still propose the Task decision;
 * - otherwise `on-hold-blocking` with what it holds up now (`blocks`): the open Tasks that wait on it
 *   directly (`taskReadiness` names it in `waitingFor`), and the Specification's active step whose
 *   finish to `completed` it refuses (`finish`, which Close needs);
 * - nothing for a hold that nothing waits on and that blocks no finish, nor for a Task a result that
 *   waits for the owner's Confirm decides (`decidedByResult`).
 *
 * Each offers `resume-task`, with `cancel-task` as the alternative. Pure.
 */
export function heldTaskAttention(input: HeldTaskInput): HeldTaskItem[] {
  const items: HeldTaskItem[] = [];
  for (const task of input.tasks) {
    if (
      task.status !== 'on-hold' ||
      isTaskClosed(task) ||
      input.named.has(task.taskId) ||
      input.decidedByResult?.has(task.taskId)
    ) {
      continue;
    }

    const subject = { kind: 'task', specId: input.specId, taskId: task.taskId } as const;
    const resume = { action: 'resume-task', secondaryAction: 'cancel-task' } as const;
    if (isTaskEscalated(task)) {
      const answered = input.answered?.has(task.taskId) === true;
      if (input.decidingStep === undefined || (answered && !input.decidingStep.agentActive)) {
        items.push({
          ...item(subject, 'task-escalated', {
            ...resume,
            message: answered
              ? 'Its decision request is decided, but the task is still on hold: resume it, or cancel it.'
              : 'It escalated to the specification and is on hold (its hold reason is the feedback): resume it, or cancel it.',
          }),
          subject,
        });
      }

      continue;
    }

    const dependents = input.tasks
      .filter((candidate) => !isTaskClosed(candidate) && waitsOn(candidate, task, input.tasks))
      .map((candidate) => candidate.taskId)
      .sort();
    const finish = input.finish?.open.some(
      (open) => open.taskId === task.taskId && open.cause === 'on-hold',
    )
      ? input.finish
      : undefined;
    const blocks: HeldTaskBlocks | undefined =
      dependents.length > 0
        ? { taskIds: dependents, ...(finish ? { finish: finish.step } : {}) }
        : finish
          ? { finish: finish.step }
          : undefined;
    if (!blocks) {
      continue;
    }

    items.push({
      ...item(subject, 'on-hold-blocking', {
        ...(finish ? { step: finish.step, stepTitle: finish.stepTitle } : {}),
        ...resume,
        blocks,
      }),
      subject,
    });
  }

  return items;
}

/** An item {@link heldTaskAttention} derives: always about the held Task. */
export type HeldTaskItem = AttentionItem & {
  readonly subject: Extract<WorkflowSubject, { kind: 'task' }>;
};

/** `task` waits on `dependency` directly: its readiness names it among the open dependencies. */
function waitsOn(
  task: ExecutionTask,
  dependency: ExecutionTask,
  tasks: readonly ExecutionTask[],
): boolean {
  const readiness = taskReadiness(task, tasks);

  return readiness.kind === 'dependencies' && readiness.waitingFor.includes(dependency.taskId);
}

/**
 * The attention a Task that has not started needs for its start blockers, from its action
 * projection (owner decision 2A): only a `ready` (approved) Task, and only a blocker a person has
 * to fix. A draft or a Task on hold (`status`), dependencies that can all still complete and an
 * awaited process artifact are not attention, and neither is a Task that can start. An unmet entry
 * gate is attention only once no dependency it waits for can still complete: a dependency may
 * deliver the document. One item: the most fundamental blocker wins (type, then dependencies, then
 * context, then entry gates). `broken` are the broken Tasks of the Specification: a dependency on
 * one is fixed by restoring it.
 */
export function startBlockerAttention(
  subject: Extract<WorkflowSubject, { kind: 'task' }>,
  blockers: readonly StartBlocker[],
  next: { readonly step: { readonly id: string; readonly title: string } } | undefined,
  broken: readonly string[],
): AttentionItem | undefined {
  if (blockers.some((blocker) => blocker.kind === 'status' || blocker.kind === 'broken')) {
    return undefined;
  }

  const step = next ? { step: next.step.id, stepTitle: next.step.title } : {};
  for (const blocker of blockers) {
    if (blocker.kind === 'type-not-allowed' || blocker.kind === 'definition-missing') {
      return item(subject, blocker.kind, { ...step, message: blocker.message });
    }
  }

  for (const blocker of blockers) {
    if (blocker.kind === 'dependencies' && blocker.unsatisfiable.length > 0) {
      const taskIds = [...blocker.unsatisfiable].sort();
      const restorable = taskIds.filter((taskId) => broken.includes(taskId));

      return restorable.length > 0
        ? item(subject, 'dependency-unsatisfiable', {
            ...step,
            taskIds,
            brokenTaskIds: restorable,
            action: 'restore-task',
            secondaryAction: 'edit-dependencies',
          })
        : item(subject, 'dependency-unsatisfiable', { ...step, taskIds });
    }
  }

  for (const blocker of blockers) {
    if (blocker.kind === 'context-unresolved') {
      return item(subject, 'context-unresolved', {
        ...step,
        message: `${count(blocker.entries.length, 'required context entry does', 'required context entries do')} not resolve: edit the context before the task can start.`,
      });
    }
  }

  const waiting = blockers.some(
    (blocker) => blocker.kind === 'dependencies' && blocker.unsatisfiable.length === 0,
  );
  for (const blocker of blockers) {
    if (blocker.kind === 'gates-unsatisfied' && !waiting) {
      return item(subject, 'entry-gate-unsatisfied', {
        ...step,
        message: `${quoted(next?.step.title)}cannot start until ${blocker.gates.map((gate) => gate.label).join('; ')}.`,
      });
    }
  }

  return undefined;
}

/** The primary and the alternative action of each reason. */
const ACTIONS_OF: Readonly<
  Record<AttentionItemReason, readonly [AttentionAction, AttentionAction?]>
> = {
  'owner-action': ['start-step'],
  'human-step': ['start-step'],
  'session-unavailable': ['start-step'],
  'archetype-missing': ['configure-archetype'],
  'provider-not-chosen': ['configure-archetype'],
  'model-missing': ['configure-archetype'],
  'tasks-stuck': ['review-tasks'],
  'wait-ready-to-settle': ['reevaluate-wait'],
  'wait-transition-missing': ['confirm-definition'],
  'task-escalated': ['review-tasks'],
  'task-broken': ['restore-task'],
  'definition-changed': ['confirm-definition'],
  'on-hold-blocking': ['resume-task', 'cancel-task'],
  'context-unresolved': ['edit-context'],
  'dependency-unsatisfiable': ['edit-dependencies', 'cancel-task'],
  'type-not-allowed': ['open-project-settings', 'cancel-task'],
  'definition-missing': ['open-project-settings', 'cancel-task'],
  'entry-gate-unsatisfied': ['satisfy-gate'],
  'awaiting-confirmation': ['confirm-result', 'reject-result'],
  'decision-required': ['open-decision'],
  'decision-unexecuted': ['carry-out-decision'],
  'notes-open': ['review-notes'],
  'notes-unreadable': ['review-notes'],
  'findings-repeat': ['review-findings'],
};

type ItemFields = Partial<Omit<AttentionItem, 'subject' | 'reason' | 'actor'>>;

function item(
  subject: WorkflowSubject,
  reason: AttentionItemReason,
  fields: ItemFields,
): AttentionItem {
  const { message, action, secondaryAction, ...rest } = fields;
  // An item that names its own action names its alternative too (or none).
  const [primary, secondary] =
    action !== undefined ? [action, secondaryAction] : ACTIONS_OF[reason];

  return {
    subject,
    ...rest,
    reason,
    // Every item the Engine derives today waits for the owner: the gates and the steps it derives
    // them from name no other actor.
    actor: 'owner',
    action: primary,
    ...(secondary !== undefined ? { secondaryAction: secondary } : {}),
    message: message ?? messageOf(reason, rest),
  };
}

function fromDecision(
  subject: WorkflowSubject,
  decision: Extract<ContinuationDecision, { kind: 'attention' }>,
  definition: WorkflowDefinition,
): AttentionItem {
  const { kind: _kind, reason, unassigned: launch, ...fields } = decision;
  const title = findStep(definition, decision.step)?.title;
  // The archetype leaves the agent or its model empty: nothing continues on its own, but the owner
  // can run the agent from the step and choose there (#317), so the reason does not send them to
  // the definitions alone.
  const step = quoted(title ?? decision.step);
  const unassigned =
    launch === undefined
      ? {}
      : {
          message:
            launch.provider === ''
              ? `${step}cannot continue on its own: "${launch.archetype}" names no preferred agent. Run it with an agent and choose one there, or set a preferred provider for "${launch.archetype}".`
              : `${step}cannot continue on its own: "${launch.archetype}" names no model of ${launch.provider}. Run it with an agent and choose the model there, or set one for "${launch.archetype}".`,
        };

  return item(subject, reason, {
    ...fields,
    ...(title !== undefined ? { stepTitle: title } : {}),
    ...unassigned,
  });
}

function definitionChangedItem(subject: WorkflowSubject, run: WorkflowRun): AttentionItem {
  const position = run.position;
  const step =
    position.state === 'active' || position.state === 'ready' ? position.step : undefined;

  return item(subject, 'definition-changed', {
    ...(step !== undefined ? { step } : {}),
    message: `The workflow "${run.workflow.id}" (version ${String(run.workflow.version)}) this run started with cannot be found: the loaded definition is missing or another one, and the run carries no copy. Its next step cannot start or finish.`,
  });
}

const quoted = (title: string | undefined) => (title === undefined ? 'The step ' : `"${title}" `);

/** At most five ids, then how many more: the item's `blocks.taskIds` holds them all. */
const listed = (ids: readonly string[]) =>
  ids.length > 5 ? `${ids.slice(0, 5).join(', ')} (+${String(ids.length - 5)})` : ids.join(', ');

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

const CAUSE_TEXT: Readonly<Record<BlockingTask['cause'], string>> = {
  draft: 'is a draft',
  'on-hold': 'is on hold',
  broken: 'is broken',
  'dependency-unsatisfiable': 'depends on a cancelled or ended task',
};

function messageOf(reason: AttentionItemReason, fields: ItemFields): string {
  const step = quoted(fields.stepTitle ?? fields.step);
  const archetype =
    fields.archetype === undefined ? 'its agent archetype' : `"${fields.archetype}"`;
  switch (reason) {
    case 'owner-action':
      return `${step}waits for you to start it.`;
    case 'human-step':
      return `${step}is done by a person: start it.`;
    case 'session-unavailable':
      return `${step}continues the previous step's Session, but that step has no Session to continue: start it yourself or in a new Session.`;
    case 'archetype-missing':
      return `${step}cannot continue: ${archetype} is not defined.`;
    case 'provider-not-chosen':
      return `${step}cannot continue: choose a provider for ${archetype}.`;
    case 'model-missing':
      return `${step}cannot continue: choose a model of ${fields.provider ?? 'the provider'} for ${archetype}.`;
    case 'wait-ready-to-settle':
      return 'All tasks are closed. You can end the wait.';
    case 'wait-transition-missing':
      return 'The pinned workflow has no tasks-finished transition for this step; editing the definition will not update this run.';
    case 'tasks-stuck': {
      const blocking = fields.blocking ?? [];

      return `The specification cannot continue until ${count(blocking.length, 'task moves', 'tasks move')}: ${blocking.map((task) => `${task.taskId} ${CAUSE_TEXT[task.cause]}`).join(', ')}.`;
    }

    case 'task-escalated':
      return `Escalated to the specification: ${(fields.taskIds ?? []).join(', ')}. Decide each task, or return the specification to an earlier step.`;
    case 'task-broken':
      return 'The files of the task are inconsistent: restore them from Git.';
    case 'on-hold-blocking': {
      const blocks = [
        ...(fields.blocks && 'taskIds' in fields.blocks
          ? [`holds up ${listed(fields.blocks.taskIds)}`]
          : []),
        ...(fields.blocks?.finish !== undefined ? [`keeps ${step}from finishing`] : []),
      ];

      return `It is on hold and ${blocks.join(' and ')}: resume it, or cancel it.`;
    }

    case 'awaiting-confirmation':
      return `The agent finished ${step}and its result waits for you: confirm it, or reject it with what should change.`;
    case 'dependency-unsatisfiable':
      return fields.brokenTaskIds && fields.brokenTaskIds.length > 0
        ? `It depends on broken tasks: ${fields.brokenTaskIds.join(', ')}. Restore their files from Git, or edit its dependencies.`
        : `It depends on tasks that can no longer complete: ${(fields.taskIds ?? []).join(', ')}. Edit its dependencies or cancel it.`;
    default:
      // The other reasons always carry their own message.
      return `${step}needs your attention.`;
  }
}
