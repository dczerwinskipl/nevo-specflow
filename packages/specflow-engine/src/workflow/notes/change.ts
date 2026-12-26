import { isDeepStrictEqual } from 'node:util';

import { activeAttempt } from '@nevo/workflow';

import {
  AGENT_NOTE_TASK_RESOLUTIONS,
  AgentNoteChangeSchema,
  DELEGATED_DECISION_INSTRUCTION,
  isAgentNoteRefPath,
  type AgentNote,
  type AgentNoteChange,
  type AgentNoteEvent,
  type AgentNoteEventChange,
  type AgentNoteEventAuthor,
  type AgentNoteDecisionState,
  type AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';

import { waitWhileRefused } from '../../specs/manual-commit/wait';
import { SpecificationBusyError, WorkflowError } from '../errors';
import { isoNow, type WorkflowDependencies } from '../operations/loaded-execution';
import type { PostActionResult } from '../operations/post-actions';
import { openNotesHoldCompletionOf } from '../operations/completion-point';
import { decidableWhileAgentWorks } from '../operations/decision-carrier';
import { assertDecisionReturn, carrierContextOf } from '../operations/decision-facts';
import { planReturn, readReturnNotes } from '../operations/return';
import { agentAttemptBindingOf, type OwnerActor } from '../state/model';
import {
  ownOperationIds,
  type AppliedExecutionChange,
  type ExecutionChange,
  type ExecutionSnapshot,
} from '../state/store';
import { agentNoteEventSchemaVersion } from '../state/note-codec';
import { attemptSource, type AgentNoteOwner, type AgentNoteTurn } from './add';
import { attentionContextOf, withAttention } from './attention';
import { normalizedRecommendation } from './recommendation';
import {
  eventsByNote,
  everyTaskEnded,
  FALLBACK_WORDS,
  foldAgentNote,
  noteHeads,
  noteTasksOf,
  notHandledBy,
  onlyDraftsLeft,
  statedByTask,
  type AgentNoteTasks,
} from '../state/note-fold';
import { assertNoteReadable } from '../state/note-files';

/**
 * Who changes a note: an agent Turn (an attempt's, or a Session's ad-hoc Turn, from the trusted
 * host's binding, as for `notes add`), or the owner in person (the Runtime's authenticated subject,
 * the CLI's local OS user).
 */
export type AgentNoteChanger = AgentNoteTurn | AgentNoteOwner;

export interface ChangeAgentNoteRequest {
  readonly by: AgentNoteChanger;
  readonly noteId: string;
  /**
   * The event's id: the broker operation id of an agent's request, a derived id of the owner's
   * request (HTTP), a new one per CLI command. The same id again is the same change (`replayed`).
   */
  readonly eventId: string;
  readonly change: AgentNoteChange;
}

export interface ChangeAgentNoteResult {
  /** `recorded`: a new event; `replayed`: the same request again, the stored event unchanged. */
  readonly kind: 'recorded' | 'replayed';
  readonly event: AgentNoteEvent;
  /** The note with its state and history after the change. */
  readonly entry: AgentNoteEntry;
  /** The owner's commit of an owner's recorded change (`afterOwnerChange`), where the host runs it. */
  readonly postActions?: readonly PostActionResult[];
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

function stateInvalid(message: string): never {
  throw new WorkflowError('WORKFLOW_NOTE_STATE_INVALID', message);
}

const specIdOf = (by: AgentNoteChanger): string =>
  by.kind === 'session' || by.kind === 'owner' ? by.specId : by.subject.specId;

function normalizedRefs(refs: readonly AgentNoteRef[] | undefined): AgentNoteRef[] | undefined {
  if (refs === undefined || refs.length === 0) {
    return undefined;
  }

  return refs.map((ref) => {
    if (!isAgentNoteRefPath(ref.path)) {
      invalid(
        `The reference "${ref.path.slice(0, 80)}" is not a path relative to the checkout (forward slashes, no "..").`,
      );
    }

    if (ref.endLine !== undefined && (ref.line === undefined || ref.endLine < ref.line)) {
      invalid(`The reference "${ref.path.slice(0, 80)}" ends before it starts.`);
    }

    return ref;
  });
}

function requiredReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    invalid('Give the reason for the change.');
  }

  return trimmed;
}

function optionalReason(reason: string | undefined): { reason?: string } {
  const trimmed = reason?.trim();

  return trimmed ? { reason: trimmed } : {};
}

/**
 * The change as stored: shape checked, reasons trimmed (required for resolve, reject, reopen and
 * a postponement outside the Specification),
 * refs checkout-relative paths, a Task named exactly for a resolution that references one.
 */
export function normalizedChange(change: AgentNoteChange, owner: boolean): AgentNoteChange {
  if (!Value.Check(AgentNoteChangeSchema, change)) {
    const [first] = [...Value.Errors(AgentNoteChangeSchema, change)];
    invalid(
      `The change of the agent note is not valid${first ? `: ${first.instancePath || '/'} ${first.message}` : ''}.`,
    );
  }

  switch (change.kind) {
    case 'resolve': {
      const needsTask = AGENT_NOTE_TASK_RESOLUTIONS.includes(change.resolution);
      if (needsTask && change.taskId === undefined) {
        invalid(`A note resolved as ${change.resolution} names the Task (--task <task-id>).`);
      }

      if (!needsTask && change.taskId !== undefined) {
        invalid(
          `A note resolved as ${change.resolution} names no Task; use task-created or task-updated for a Task.`,
        );
      }

      const refs = normalizedRefs(change.refs);

      return {
        kind: 'resolve',
        resolution: change.resolution,
        reason: requiredReason(change.reason),
        ...(change.taskId !== undefined ? { taskId: change.taskId } : {}),
        ...(refs !== undefined ? { refs } : {}),
        ...(change.decision !== undefined ? { decision: change.decision } : {}),
      };
    }

    case 'reject': {
      const refs = normalizedRefs(change.refs);

      return {
        kind: 'reject',
        reason: requiredReason(change.reason),
        ...(refs !== undefined ? { refs } : {}),
      };
    }

    case 'reopen':
      return { kind: 'reopen', reason: requiredReason(change.reason) };
    case 'retarget':
      return {
        kind: 'retarget',
        targetTaskId: change.targetTaskId,
        ...optionalReason(change.reason),
      };

    case 'escalate':
      return {
        kind: 'escalate',
        reason: requiredReason(change.reason),
        ...normalizedRecommendation(change, owner),
        ...(change.decision !== undefined ? { decision: change.decision } : {}),
      };
    case 'decide': {
      if ('answer' in change) {
        return { kind: 'decide', answer: change.answer, escalation: change.escalation };
      }

      const instruction = change.instruction.trim();
      if (instruction.length === 0) {
        invalid(
          'Give the instruction of the decision: what the agent that carries it out is to do.',
        );
      }

      return {
        kind: 'decide',
        instruction,
        route:
          change.route.kind === 'return'
            ? { kind: 'return', step: change.route.step }
            : { kind: 'in-place' },
      };
    }

    case 'plan':
      return { kind: 'plan', taskIds: [...change.taskIds], ...optionalReason(change.reason) };
    case 'postpone':
      return {
        kind: 'postpone',
        until: change.until,
        ...(change.until === 'outside'
          ? { reason: requiredReason(change.reason ?? '') }
          : optionalReason(change.reason)),
      };
  }
}

/**
 * The change as requested: a stored change without the Engine's title snapshots, and an answer
 * without what the Engine completed it with.
 */
export function requestedChange(change: AgentNoteEventChange): AgentNoteChange {
  switch (change.kind) {
    case 'resolve': {
      const { taskTitle: _title, ...given } = change;

      return given;
    }

    case 'escalate': {
      const { stepTitle: _title, ...given } = change;

      return given;
    }

    case 'decide': {
      const { stepTitle: _title, answer, escalation, instruction, route } = change;

      return answer !== undefined && escalation !== undefined
        ? { kind: 'decide', answer, escalation }
        : { kind: 'decide', instruction, route };
    }

    case 'plan': {
      const { taskTitles: _titles, ...given } = change;

      return given;
    }

    default:
      return change;
  }
}

/** Whether a stored event is this request's (its changer and its change). */
export function sameChange(
  event: AgentNoteEvent,
  by: AgentNoteChanger,
  change: AgentNoteChange,
): boolean {
  const author = event.author;
  const sameAuthor =
    author.kind === 'owner'
      ? by.kind === 'owner' && author.actorId === by.actor.details.actorId
      : author.kind === 'session'
        ? by.kind === 'session' && author.sessionId === by.sessionId
        : by.kind !== 'session' &&
          by.kind !== 'owner' &&
          author.attemptId === by.attemptId &&
          author.sessionId === by.sessionId;

  // The Task and step titles a change stored are the Engine's snapshots, not part of the request.
  return sameAuthor && isDeepStrictEqual(requestedChange(event.change), change);
}

const SUMMARIES: Readonly<Record<AgentNoteChange['kind'], string>> = {
  resolve: 'resolve an agent note',
  reject: 'reject an agent note',
  reopen: 'reopen an agent note',
  retarget: 'change the target of an agent note',
  escalate: 'escalate an agent note to the owner',
  decide: 'decide on an agent note',
  plan: 'give an agent note to its Tasks',
  postpone: 'postpone an agent note',
};

/** The commit subject of an owner's change (a decision with a return names the step). */
function ownerPhrase(change: AgentNoteEventChange): string {
  return change.kind === 'decide' && change.route.kind === 'return'
    ? `decide on an agent note and return to step ${change.route.step}`
    : SUMMARIES[change.kind];
}

const statusWords = {
  open: 'open',
  done: 'resolved',
  rejected: 'rejected',
  outside: 'postponed outside the Specification',
} as const;

/**
 * Change an agent note's lifecycle (ADR 0032): resolve, reject, reopen or retarget it, as one
 * create-only event file `.execution/notes/<noteId>.<eventId>.yaml`, inside `serialize`, one store
 * change under the event id as its operation id. Never the note file or another event: a change
 * never touches another author's work, so it is committed with its own author's work only (an
 * attempt's with its attempt commit; an ad-hoc Turn's by the commit policy like its `notes add`; the
 * owner's by the commit policy and, with automatic commits off, the owner's commit right after it).
 *
 * - Idempotent by `eventId`: the same request again returns the stored event (`replayed`), first
 *   finishing its store change if it stopped midway; another change or note under that id is
 *   `WORKFLOW_NOTE_EXISTS`.
 * - Judged on the EFFECTIVE status (derived reopen included, ADR 0032): resolve and reject only an
 *   open note (one reopened because its Task is gone is resolved again directly), reopen only a
 *   resolved or rejected one, retarget any note to another registered Task that will still handle it (not cancelled, run not finished) or
 *   the whole Specification (it keeps its status); `WORKFLOW_NOTE_STATE_INVALID` otherwise. A
 *   planned or postponed note is open; "reopen" also takes back its plan or postponement.
 * - `plan` and `postpone` are the owner's only, on an open note that is no decision request; only
 *   the owner reopens or moves a postponed note, and moves or rejects one several Tasks have a part
 *   of. An agent resolves a postponed note into a Task or escalates it only once it came back.
 * - `task-created`/`task-updated` name a registered Task that will still handle the note (a draft
 *   counts, also one this attempt drafted), and never the Task whose attempt makes the change: that
 *   would say nothing about the note. A retarget ends such a resolution.
 * - An attempt's Turn only while its attempt is active (`WORKFLOW_ATTEMPT_MISMATCH`); a Task subject
 *   only notes whose effective target is its Task (`WORKFLOW_NOTE_OUT_OF_SCOPE`; it may retarget
 *   them away), and to reopen one also a note whose outcome an agent of that Task stated: it is the
 *   Task's work again. A note that fell back to the Specification from a removed, cancelled or finished
 *   Task is a Specification-level note here too. Never for a Specification whose workflow ended (`WORKFLOW_SPECIFICATION_ENDED`).
 * - The author (and an agent's actor) come from the changer, never from the input. A change grants
 *   nothing else: no Task status, approval or document changes with it.
 */
export function changeAgentNote(
  dependencies: WorkflowDependencies,
  request: ChangeAgentNoteRequest,
): Promise<ChangeAgentNoteResult> {
  const operation = dependencies.operation ?? ((work) => work());

  return operation(async () => {
    const record = () => dependencies.serialize(() => recordChange(dependencies, request));
    // An owner's decision made as an agent's Turn ends waits for that attempt's commit.
    const result =
      request.by.kind === 'owner' && request.change.kind === 'decide'
        ? await waitWhileRefused(record, (error) =>
            attemptCommitRuns(dependencies, request.by, error),
          )
        : await record();
    if (result.kind === 'recorded' && request.by.kind === 'owner') {
      const postActions = await dependencies.postActions?.afterOwnerChange?.({
        subject: { kind: 'specification', specId: request.by.specId },
        operationIds: result.operationIds,
        phrase: ownerPhrase(result.event.change),
        ...(result.agentWorking ? { agentWorking: true as const } : {}),
      });

      return {
        kind: result.kind,
        event: result.event,
        entry: result.entry,
        ...(postActions !== undefined ? { postActions } : {}),
      };
    }

    return { kind: result.kind, event: result.event, entry: result.entry };
  });
}

/** The refusal passes by itself: an ended attempt's own commit has not run yet, and did not fail. */
const attemptCommitRuns = async (
  { holds }: WorkflowDependencies,
  by: AgentNoteChanger,
  error: unknown,
): Promise<boolean> =>
  error instanceof WorkflowError &&
  error.code === 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED' &&
  (await holds.attemptCommit?.(specIdOf(by)))?.reason === 'attempt-commit-pending';

async function recordChange(
  dependencies: WorkflowDependencies,
  request: ChangeAgentNoteRequest,
): Promise<{
  kind: 'recorded' | 'replayed';
  event: AgentNoteEvent;
  entry: AgentNoteEntry;
  operationIds: readonly string[];
  agentWorking?: true;
}> {
  const { by, noteId, eventId } = request;
  const specId = specIdOf(by);
  const change = normalizedChange(request.change, by.kind === 'owner');
  const files = await dependencies.store.readNotes(specId);
  const { notes, events } = files;
  assertNoteReadable(files, noteId);
  const note = notes.find((candidate) => candidate.id === noteId);
  if (note === undefined) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The Specification has no agent note "${noteId.slice(0, 80)}".`,
    );
  }

  const own = eventsByNote(events).get(noteId) ?? [];
  const existing = events.find((event) => event.id === eventId);
  if (existing !== undefined || notes.some((candidate) => candidate.id === eventId)) {
    if (existing?.noteId === noteId && sameChange(existing, by, change)) {
      // Reads overlay a pending journal: a change that stopped before its file or its commit record
      // were in place is finished here, as the next change would (once, same id).
      if (await dependencies.holds.pendingExecutionChange(specId)) {
        await dependencies.store.apply(specId, {});
      }

      const snapshot = await dependencies.store.read(specId);

      return {
        kind: 'replayed',
        event: existing,
        entry: withAttention(
          foldAgentNote(note, own, noteTasksOf(snapshot)),
          await attentionContextOf(dependencies, snapshot),
        ),
        operationIds: [],
      };
    }

    throw new WorkflowError(
      'WORKFLOW_NOTE_EXISTS',
      `The id "${eventId}" names another change or note already; send this change as another request.`,
    );
  }

  const snapshot = await dependencies.store.read(specId);
  if (snapshot.specification?.value.run.position.state === 'terminal') {
    throw new WorkflowError(
      'WORKFLOW_SPECIFICATION_ENDED',
      `The workflow of the Specification "${specId}" ended; its agent notes do not change any more.`,
    );
  }

  const tasks = noteTasksOf(snapshot);
  const event = judgedEvent(dependencies, snapshot, tasks, { by, note, own, eventId, change });
  const { author } = event;
  const decided = event.change.kind === 'decide' ? event.change : undefined;
  const summary =
    author.kind === 'attempt'
      ? `${SUMMARIES[change.kind]} from ${author.step} (attempt ${String(author.attempt)})`
      : author.kind === 'session'
        ? `${SUMMARIES[change.kind]} from a Session`
        : ownerPhrase(event.change);
  const storeChange: ExecutionChange =
    decided?.route.kind === 'return' && by.kind === 'owner'
      ? await decisionReturnChange(dependencies, snapshot, {
          specId,
          note: { id: noteId, title: note.title },
          event,
          step: decided.route.step,
          instruction: decided.instruction,
          actor: by.actor,
        })
      : { noteEvents: [event] };
  const { applied, agentWorking } = await applyOwnersFirst(
    dependencies,
    specId,
    { ...storeChange, summary, operationId: eventId },
    async () =>
      by.kind === 'owner' &&
      decided?.route.kind === 'in-place' &&
      decidableWhileAgentWorks(
        foldAgentNote(note, own, tasks).state,
        await carrierContextOf(dependencies, snapshot),
      ),
  );

  return {
    kind: 'recorded',
    event,
    entry: withAttention(
      foldAgentNote(note, [...own, event], tasks),
      await attentionContextOf(dependencies, snapshot),
    ),
    operationIds: ownOperationIds(applied),
    ...(agentWorking ? { agentWorking } : {}),
  };
}

/**
 * Applies the change as any other. Where only a running agent Turn refuses it and `mayPass`, it is
 * written beside that Turn: the one change a working agent does not hold up (ADR 0034), in the same
 * section, so no agent starts on the decision meanwhile. Never over an unfinished change, which may be
 * that agent's.
 */
async function applyOwnersFirst(
  { store, storeBesideAgent, holds }: WorkflowDependencies,
  specId: string,
  change: ExecutionChange,
  mayPass: () => Promise<boolean>,
): Promise<{ readonly applied: AppliedExecutionChange; readonly agentWorking?: true }> {
  try {
    return { applied: await store.apply(specId, change) };
  } catch (error) {
    if (
      !(error instanceof SpecificationBusyError) ||
      error.busy.cause !== 'agent-turn' ||
      error.claim === undefined ||
      storeBesideAgent === undefined ||
      (await holds.pendingExecutionChange(specId)) ||
      !(await mayPass())
    ) {
      throw error;
    }

    const applied = await storeBesideAgent(error.claim.operationId).apply(specId, change);

    return { applied, agentWorking: true };
  }
}

/**
 * The event of a change of one note, judged against the note's state now (every rule of
 * {@link changeAgentNote}); throws the refusal. Writes nothing.
 */
export function judgedEvent(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  tasks: AgentNoteTasks,
  request: {
    readonly by: AgentNoteChanger;
    readonly note: AgentNote;
    /** The note's events. */
    readonly own: readonly AgentNoteEvent[];
    readonly eventId: string;
    /** As {@link normalizedChange} returns it. */
    readonly change: AgentNoteChange;
  },
): AgentNoteEvent {
  const { by, note, own, eventId, change } = request;
  const noteId = note.id;
  const author: AgentNoteEventAuthor =
    by.kind === 'owner'
      ? { kind: 'owner', actorId: by.actor.details.actorId, trust: by.actor.details.trust }
      : by.kind === 'session'
        ? { kind: 'session', sessionId: by.sessionId }
        : { kind: 'attempt', ...attemptSource(dependencies, snapshot, by) };
  const { state } = foldAgentNote(note, own, tasks);
  // The Task whose attempt makes the change, and whether it takes back what that Task's agents said.
  const byTask =
    by.kind !== 'owner' && by.kind !== 'session' && by.subject.kind === 'task'
      ? by.subject.taskId
      : undefined;
  const takesBack =
    change.kind === 'reopen' && byTask !== undefined && statedByTask(note, own, byTask);
  const partOf = state.plan?.by === 'plan' ? state.plan.tasks.filter((task) => !task.handled) : [];

  if (byTask !== undefined && !takesBack && !concernsTask(state, own, byTask)) {
    throw new WorkflowError(
      'WORKFLOW_NOTE_OUT_OF_SCOPE',
      `This Turn works on Task ${byTask}; the agent note "${noteId}" is about ${
        state.target.taskId !== undefined
          ? `Task ${state.target.taskId}`
          : state.fallback !== undefined
            ? `the whole Specification now (it was recorded about Task ${state.fallback.taskId}, which ${FALLBACK_WORDS[state.fallback.reason]})`
            : 'the whole Specification'
      }, so its agents or the owner handle it.`,
    );
  }

  const decision = state.decision;
  const owner = by.kind === 'owner';
  const ownersPlan = (what: string): never => {
    throw new WorkflowError(
      'WORKFLOW_OWNER_DECISION_REQUIRED',
      `Only the owner ${what} (the agent note "${noteId}"). Leave it as it is and finish your step normally.`,
    );
  };

  // One put off for later that has not come back yet. A Task the agent drafts for a note that came
  // back does not put the note off again.
  const putOff = state.postponed !== undefined && !onlyDraftsLeft(tasks);

  const ownerOnly = (what: string): never => {
    throw new WorkflowError(
      'WORKFLOW_OWNER_DECISION_REQUIRED',
      `The agent note "${noteId}" is a decision request; only the owner ${what}. Leave it as it is and finish your step normally.`,
    );
  };

  if (decision !== undefined && !owner && !takesBack) {
    const handedTo = handedToTask(state, own);
    if (!mayAnswer(decision, handedTo, byTask)) {
      ownerOnly(
        handedTo !== undefined
          ? `takes it from Task ${handedTo}, which it was handed to`
          : decision.conflict !== undefined
            ? `settles it: it holds conflicting decisions (${decision.conflict.decisions.join(', ')}), so do not carry out either one`
            : 'settles, changes or moves it while it waits for them',
      );
    }
  }

  switch (change.kind) {
    case 'resolve':
    case 'reject':
      if (state.status !== 'open') {
        stateInvalid(
          `The agent note "${noteId}" is ${statusWords[state.status]} already; reopen it first (with the reason) to change how it was handled.`,
        );
      }

      if (change.kind === 'reject' && decision !== undefined && !owner) {
        ownerOnly('rejects it (declines the request)');
      }

      if (
        !owner &&
        partOf.length > 1 &&
        (change.kind === 'reject' || change.taskId !== undefined)
      ) {
        invalid(
          `Other Tasks have a part of the agent note "${noteId}" too; resolve your Task's part as implemented or already-addressed.`,
        );
      }

      if (change.kind === 'resolve') {
        if (change.taskId !== undefined) {
          if (!owner && putOff) {
            ownersPlan('gives a note they postponed to a Task');
          }

          const why = notHandledBy(tasks.get(change.taskId));
          if (why !== undefined) {
            invalid(
              `Task "${change.taskId}" ${why}, so no agent of it will handle the note; name a Task that will still handle it, or resolve the note as implemented or already-addressed when the work is done.`,
            );
          }

          if (change.taskId === byTask) {
            invalid(
              `This Turn works on Task ${byTask}, so naming it says nothing about the agent note "${noteId}"; resolve it as implemented or already-addressed when the work is done.`,
            );
          }
        }

        // Whoever a decision was handed to carries it out or gives it back to the owner: an agent of
        // a Task never passes it on to another one, decided or not.
        if (byTask !== undefined && decision !== undefined && change.taskId !== undefined) {
          throw new WorkflowError(
            'WORKFLOW_OWNER_DECISION_REQUIRED',
            `The agent note "${noteId}" is a decision request given to this Task; only the owner gives it to another one. Resolve it with what you decided and why, or give it back to the owner (notes reopen ${specIdOf(by)} ${noteId} --reason <why>).`,
          );
        }

        assertDecisionNamed(noteId, decision, change.decision, owner, 'carried-out');
      }

      break;
    case 'reopen':
      // A planned note (but one only about its Task) and a postponed one are open: reopening them
      // takes the plan or the postponement back.
      if (
        state.status === 'open' &&
        state.postponed === undefined &&
        (state.plan === undefined || state.plan.by === 'target')
      ) {
        stateInvalid(`The agent note "${noteId}" is open already.`);
      }

      if (!owner && !takesBack && (state.postponed !== undefined || state.plan?.by === 'plan')) {
        ownersPlan('brings back a note they planned or postponed');
      }

      break;
    case 'retarget':
      if (decision !== undefined) {
        stateInvalid(
          `The agent note "${noteId}" is a decision request: it is always about the whole Specification and is never moved to a Task.`,
        );
      }

      if (state.status === 'outside') {
        stateInvalid(
          `The agent note "${noteId}" is ${statusWords.outside}; reopen it first (with the reason).`,
        );
      }

      if (!owner && state.postponed !== undefined) {
        ownersPlan('moves a note they postponed');
      }

      // An agent of one of several planned Tasks may say its Task does not do its part (the whole
      // note comes back to the owner), never give the owner's plan to another Task.
      if (!owner && partOf.length > 1 && change.targetTaskId !== null) {
        ownersPlan('moves a note they gave to several Tasks to another one');
      }

      if (
        byTask !== undefined &&
        change.targetTaskId === null &&
        state.plan !== undefined &&
        change.reason === undefined
      ) {
        invalid(
          `Say why this Task does not do the agent note "${noteId}" (--reason): it goes back to the owner with it.`,
        );
      }

      // Against the recorded target: a note that fell back to the Specification from its Task may
      // be moved to the Specification explicitly, or to another Task, never back to that Task.
      if (state.fallback?.taskId === change.targetTaskId && state.fallback) {
        invalid(
          `The agent note "${noteId}" was recorded about Task ${state.fallback.taskId}, which ${FALLBACK_WORDS[state.fallback.reason]}, so no agent of it will handle the note; move it to a Task that will still handle it or to the whole Specification, or resolve or reject it.`,
        );
      }

      if (
        state.postponed === undefined &&
        (state.plan === undefined || state.plan.by === 'target') &&
        (change.targetTaskId ?? undefined) === (state.fallback?.taskId ?? state.target.taskId)
      ) {
        stateInvalid(
          `The agent note "${noteId}" is about ${
            change.targetTaskId === null ? 'the whole Specification' : `Task ${change.targetTaskId}`
          } already.`,
        );
      }

      if (change.targetTaskId !== null) {
        const why = notHandledBy(tasks.get(change.targetTaskId));
        if (why !== undefined) {
          invalid(
            `Task "${change.targetTaskId}" ${why}, so no agent of it will handle the note; name a Task that will still handle it, or the whole Specification.`,
          );
        }
      }

      break;
    case 'escalate':
      if (state.status !== 'open') {
        stateInvalid(
          `The agent note "${noteId}" is ${statusWords[state.status]}; only an open note becomes a decision request.`,
        );
      }

      // An agent of the Specification may give a decided request back, with why: it waits for the
      // owner again. One given to a Task is that Task's to give back (`reopen`).
      if (
        decision !== undefined &&
        (owner || decision.current === undefined || state.plan !== undefined)
      ) {
        stateInvalid(`The agent note "${noteId}" is a decision request already.`);
      }

      assertDecisionNamed(noteId, decision, change.decision, owner, 'back');

      if (!owner && putOff) {
        ownersPlan('brings back a note they postponed to decide on it');
      }

      break;
    case 'decide':
      if (!owner) {
        throw new WorkflowError(
          'WORKFLOW_OWNER_DECISION_REQUIRED',
          `Only the owner decides on the agent note "${noteId}".`,
        );
      }

      if (state.status !== 'open') {
        stateInvalid(
          `The agent note "${noteId}" is ${statusWords[state.status]}; reopen it first to decide on it again.`,
        );
      }

      break;
    case 'plan':
    case 'postpone':
      if (!owner) {
        ownersPlan('gives a note to Tasks or postpones it');
      }

      if (decision !== undefined) {
        stateInvalid(
          `The agent note "${noteId}" is a decision request; decide on it or reject it instead.`,
        );
      }

      if (state.status !== 'open') {
        stateInvalid(
          `The agent note "${noteId}" is ${statusWords[state.status]}; reopen it first (with the reason).`,
        );
      }

      if (change.kind === 'plan') {
        assertTasksTakeNotes(change.taskIds, tasks);
        const planned = state.plan?.tasks.map((task) => task.taskId);
        if (planned !== undefined && isDeepStrictEqual(planned, change.taskIds)) {
          stateInvalid(
            `The agent note "${noteId}" is planned in ${change.taskIds.join(', ')} already.`,
          );
        }
      } else if (change.until === 'later') {
        const why = everyTaskEnded(tasks)
          ? 'No Task of the Specification has work left'
          : openNotesHoldCompletionOf(dependencies.catalogue, snapshot)
            ? 'The Specification is at the step that completes it'
            : undefined;
        if (why !== undefined) {
          stateInvalid(
            `${why}, so the agent note "${noteId}" would come back at once; give it to a Task, resolve or reject it, or postpone it outside the Specification.`,
          );
        }

        if (state.postponed !== undefined) {
          stateInvalid(`The agent note "${noteId}" is postponed already.`);
        }
      }

      break;
  }

  const heads = noteHeads(own);
  const previous = heads.at(-1)?.id ?? null;
  const supersedes = heads.slice(0, -1).map((head) => head.id);
  const actor =
    by.kind === 'owner'
      ? undefined
      : {
          ...(by.actor.details.archetype !== undefined
            ? { archetype: by.actor.details.archetype }
            : {}),
          provider: by.actor.details.provider,
          ...(by.actor.details.model !== undefined ? { model: by.actor.details.model } : {}),
        };
  const stored = storedChange(dependencies, snapshot, change, { note, decision, tasks });

  return {
    schemaVersion: agentNoteEventSchemaVersion({ change: stored }),
    id: eventId,
    noteId,
    previous,
    ...(supersedes.length > 0 ? { supersedes } : {}),
    at: isoNow(dependencies),
    author,
    ...(actor !== undefined ? { actor } : {}),
    change: stored,
  };
}

/**
 * Whether a note is a Task attempt's to change: it is about its Task, its Task still has a part of
 * it, or an agent of that Task gave it to another Task (`task-created`/`task-updated`).
 */
function concernsTask(
  state: AgentNoteEntry['state'],
  own: readonly AgentNoteEvent[],
  taskId: string,
): boolean {
  if (state.target.taskId === taskId) {
    return true;
  }

  if (state.plan?.by === 'plan') {
    return state.plan.tasks.some((task) => task.taskId === taskId && !task.handled);
  }

  const decided = own.find((event) => event.id === state.statusEventId)?.author;

  return (
    state.plan?.by === 'resolution' && decided?.kind === 'attempt' && decided.taskId === taskId
  );
}

/** Refuse Tasks whose agents would not handle a note given to them (`WORKFLOW_INPUT_INVALID`). */
export function assertTasksTakeNotes(taskIds: readonly string[], tasks: AgentNoteTasks): void {
  for (const taskId of taskIds) {
    const why = notHandledBy(tasks.get(taskId));
    if (why !== undefined) {
      invalid(
        `Task "${taskId}" ${why}, so no agent of it will handle the note; name a Task that will still handle it.`,
      );
    }
  }
}

/**
 * The Task a decision request was handed to: the one it is given to now, or the one whose agent
 * answered it, until the owner takes it back or the Task gives it back.
 */
function handedToTask(
  state: AgentNoteEntry['state'],
  own: readonly AgentNoteEvent[],
): string | undefined {
  if (state.plan?.by === 'resolution') {
    return state.target.taskId;
  }

  const author = own.find((event) => event.id === state.statusEventId)?.author;

  return state.status !== 'open' && author?.kind === 'attempt' ? author.taskId : undefined;
}

/**
 * Whether an agent (of the Task `byTask`, else of the Specification) may settle, change or move a
 * decision request. It follows from whom the owner handed it to: a request handed to a Task is only
 * that Task's agents', whether decided or not. Otherwise it is the owner's until they decide, and
 * then the Specification's agents carry the decision out or give it back. The owner always may.
 */
const mayAnswer = (
  decision: AgentNoteDecisionState,
  handedTo: string | undefined,
  byTask: string | undefined,
): boolean =>
  handedTo !== undefined
    ? byTask === handedTo
    : byTask === undefined && decision.current !== undefined;

/**
 * An agent that resolves a decision request, or gives a decided one back, names the owner's decision it
 * acts on (#328 S2): the current one, never a replaced or conflicting one. The owner may name it, and it
 * is checked the same way. An ordinary note, and a request the owner did not decide, has none.
 */
function assertDecisionNamed(
  noteId: string,
  decision: AgentNoteDecisionState | undefined,
  named: string | undefined,
  owner: boolean,
  what: 'carried-out' | 'back',
): void {
  if (decision === undefined) {
    if (named !== undefined) {
      invalid(`The agent note "${noteId}" is not a decision request; name no decision.`);
    }

    return;
  }

  const current = decision.current;
  if (current === undefined) {
    if (named !== undefined) {
      stateInvalid(
        `The decision "${named}" is not the current decision of the agent note "${noteId}": it has none now.`,
      );
    }

    return;
  }

  if (named === undefined) {
    if (!owner) {
      invalid(
        `Name the decision you ${what === 'back' ? 'give back' : 'carried out'} (--decision ${current.eventId}): the agent note "${noteId}" is a decision request.`,
      );
    }

    return;
  }

  if (named !== current.eventId) {
    stateInvalid(
      `The decision "${named}" is not the current decision of the agent note "${noteId}" (the current one is "${current.eventId}"): it was replaced. ${what === 'back' ? 'Read the note again before you do anything more.' : 'Carry out the current decision, then resolve the note naming it.'}`,
    );
  }
}

/**
 * The decision an answer stands for: the recommendation with its route as they are in the request the
 * owner saw, or that the agent decides itself. Refused once another request replaced that one.
 */
function answeredDecision(
  noteId: string,
  decision: AgentNoteDecisionState | undefined,
  { answer, escalation }: Extract<AgentNoteChange, { kind: 'decide'; answer: unknown }>,
): Pick<
  Extract<AgentNoteEventChange, { kind: 'decide' }>,
  'instruction' | 'route' | 'answer' | 'escalation'
> {
  const asked = decision?.escalation;
  if (asked?.eventId !== escalation) {
    stateInvalid(
      asked === undefined
        ? `The agent note "${noteId}" asks for no decision; decide on it in your own words.`
        : `The agent note "${noteId}" asks something else by now; read it again, then decide.`,
    );
  }

  if (answer === 'delegated') {
    return {
      instruction: DELEGATED_DECISION_INSTRUCTION,
      route: { kind: 'in-place' },
      answer,
      escalation,
    };
  }

  const { recommendation, recommendedReturn } = asked;
  if (recommendation === undefined || recommendation === 'none') {
    stateInvalid(
      `The request of the agent note "${noteId}" has no recommendation to accept; decide in your own words, or leave it to the agent.`,
    );
  }

  return {
    instruction: recommendation.text,
    route:
      recommendedReturn !== undefined
        ? { kind: 'return', step: recommendedReturn.step }
        : { kind: 'in-place' },
    answer,
    escalation,
  };
}

/** The change as stored: an answer completed, with the Engine's Task and step title snapshots. */
function storedChange(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  change: AgentNoteChange,
  {
    note,
    decision,
    tasks,
  }: {
    readonly note: AgentNote;
    readonly decision: AgentNoteDecisionState | undefined;
    readonly tasks: AgentNoteTasks;
  },
): AgentNoteEventChange {
  switch (change.kind) {
    case 'resolve':
      return change.taskId !== undefined
        ? { ...change, taskTitle: tasks.get(change.taskId)!.title }
        : change;
    case 'escalate':
      return change.recommendedReturn !== undefined
        ? {
            ...change,
            stepTitle: assertDecisionReturn(
              dependencies.catalogue,
              snapshot,
              change.recommendedReturn,
            ).slice(0, 200),
          }
        : change;
    case 'decide': {
      const made =
        'answer' in change
          ? { kind: change.kind, ...answeredDecision(note.id, decision, change) }
          : change;

      return made.route.kind === 'return'
        ? {
            ...made,
            stepTitle: assertDecisionReturn(
              dependencies.catalogue,
              snapshot,
              made.route.step,
            ).slice(0, 200),
          }
        : made;
    }

    case 'plan':
      return { ...change, taskTitles: change.taskIds.map((id) => tasks.get(id)!.title) };
    default:
      return change;
  }
}

/** The return feedback of a decision: the next agent of the step receives the instruction. */
export function decisionFeedback(
  note: { readonly id: string; readonly title: string },
  instruction: string,
): string {
  // An agent may have written the title: on one line it cannot pose as the owner's words.
  const title = note.title.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();

  return `Owner decision on note ${note.id} "${title}": ${instruction}`;
}

/**
 * The owner's decision with a return (#328 S2): the planned return (every rule of `planReturn`) and
 * the `decide` event, in one change, so both apply or neither does. Refused while a result waits for
 * confirmation (`WORKFLOW_POSITION_INVALID`: Confirm or reject it first) and while an agent attempt
 * is active on the Specification: a Turn still running refuses the write (`WORKFLOW_SPECIFICATION_BUSY`,
 * naming its Session); without one, the owner takes the attempt over or returns it first, so its
 * journal records the return (`WORKFLOW_POSITION_INVALID`). Nothing is deferred.
 */
async function decisionReturnChange(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  request: {
    readonly specId: string;
    readonly note: { readonly id: string; readonly title: string };
    readonly event: AgentNoteEvent;
    readonly step: string;
    readonly instruction: string;
    readonly actor: OwnerActor;
  },
): Promise<ExecutionChange> {
  const run = snapshot.specification?.value.run;
  if (run?.position.state === 'awaiting-confirmation') {
    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `A result of step "${run.position.step}" waits for confirmation; confirm or reject it first, then decide with a return.`,
    );
  }

  const binding = agentAttemptBindingOf(run !== undefined ? activeAttempt(run) : undefined);
  if (binding !== undefined) {
    // A Turn still running holds the checkout: the store's claim admission names its Session.
    await dependencies.store.apply(request.specId, {});

    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `An agent attempt is active on step "${run?.position.state === 'active' ? run.position.step : ''}"; take it over or return it first, then decide with a return (or decide in place).`,
    );
  }

  const subject = { kind: 'specification', specId: request.specId } as const;
  const returnRequest = {
    subject,
    step: request.step,
    feedback: decisionFeedback(request.note, request.instruction),
    actor: request.actor,
  };
  const files = await readReturnNotes(dependencies, snapshot, returnRequest);
  const plan = planReturn(
    dependencies,
    snapshot,
    returnRequest,
    // The decision is part of the change: the return judges completion with it in place.
    files !== undefined ? { ...files, events: [...files.events, request.event] } : undefined,
  );

  return { ...plan.change, noteEvents: [request.event] };
}
