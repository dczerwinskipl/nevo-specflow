import { isDeepStrictEqual } from 'node:util';

import { findStep } from '@nevo/workflow';

import {
  AddAgentNoteInputSchema,
  AGENT_NOTE_SCHEMA_VERSION,
  isAgentNoteRefPath,
  isSessionNoteSource,
  type AddAgentNoteInput,
  type AgentNote,
  type AgentNoteAttemptSource,
  type AgentNoteRef,
  type AgentNoteSource,
} from '@nevo/specflow-contracts/documents';
import { activeAttempt } from '@nevo/workflow';
import { Value } from 'typebox/value';

import { WorkflowError } from '../errors';
import { AGENT_NOTES_PER_SPECIFICATION_MAX } from '../limits';
import { isoNow, loadSubject, type WorkflowDependencies } from '../operations/loaded-execution';
import { agentAttemptBindingOf, type AgentActor, type WorkflowSubject } from '../state/model';
import type { ExecutionSnapshot } from '../state/store';
import { noteTasksOf } from './read';
import { notHandledBy } from './state';

/**
 * The Turn that adds a note, from the trusted host's binding (never from the agent's input): a Turn
 * of an agent attempt (its attempt, subject, Session and agent), or a Turn of a Session associated
 * with the Specification outside any attempt (`kind: 'session'`: an ad-hoc conversation, with only
 * its Session and agent).
 */
export type AgentNoteTurn =
  | {
      readonly kind?: 'attempt';
      readonly attemptId: string;
      readonly subject: WorkflowSubject;
      readonly sessionId: string;
      readonly actor: AgentActor;
    }
  | {
      readonly kind: 'session';
      readonly specId: string;
      readonly sessionId: string;
      readonly actor: AgentActor;
    };

export interface AddAgentNoteRequest {
  readonly turn: AgentNoteTurn;
  /**
   * The note's id, derived by the host from the Turn and the client's request id (the broker's
   * operation id): the same request again is the same note.
   */
  readonly noteId: string;
  readonly input: AddAgentNoteInput;
}

export interface AddAgentNoteResult {
  /** `recorded`: a new note; `replayed`: the same request again, the stored note unchanged. */
  readonly kind: 'recorded' | 'replayed';
  readonly note: AgentNote;
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

/** The input as stored: shape checked, title and body trimmed, refs checkout-relative paths. */
function normalizedInput(input: AddAgentNoteInput): AddAgentNoteInput {
  if (!Value.Check(AddAgentNoteInputSchema, input)) {
    const [first] = [...Value.Errors(AddAgentNoteInputSchema, input)];
    invalid(
      `The agent note is not valid${first ? `: ${first.instancePath || '/'} ${first.message}` : ''}.`,
    );
  }

  const title = input.title.trim();
  const body = input.body.trim();
  if (title.length === 0 || body.length === 0) {
    invalid('An agent note needs a title and a body.');
  }

  const refs = (input.refs ?? []).map((ref): AgentNoteRef => {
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

  return {
    kind: input.kind,
    title,
    body,
    ...(input.targetTaskId !== undefined ? { targetTaskId: input.targetTaskId } : {}),
    refs,
  };
}

/** Whether a stored note is the one this request adds (its agent's input and its Turn). */
function sameNote(note: AgentNote, turn: AgentNoteTurn, input: AddAgentNoteInput): boolean {
  const sameSource = isSessionNoteSource(note.source)
    ? turn.kind === 'session' && note.source.sessionId === turn.sessionId
    : turn.kind !== 'session' &&
      note.source.attemptId === turn.attemptId &&
      note.source.sessionId === turn.sessionId;

  return (
    sameSource &&
    note.kind === input.kind &&
    note.title === input.title &&
    note.body === input.body &&
    note.target.taskId === input.targetTaskId &&
    isDeepStrictEqual(note.refs, input.refs ?? [])
  );
}

/**
 * The source of an attempt's note (and the author of an attempt's note change): its active attempt (step, attempt, Task subject), refused
 * (`WORKFLOW_ATTEMPT_MISMATCH`) unless the Turn's attempt is the run's active one with the same agent.
 */
export function attemptSource(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  turn: Extract<AgentNoteTurn, { readonly attemptId: string }>,
): AgentNoteAttemptSource {
  const { run, definition } = loadSubject(dependencies.catalogue, snapshot, turn.subject);
  const position = run.position;
  const active = activeAttempt(run);
  if (
    position.state !== 'active' ||
    agentAttemptBindingOf(active)?.attemptId !== turn.attemptId ||
    !isDeepStrictEqual(active?.actor, turn.actor)
  ) {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      "This Turn's attempt is not active any more; it takes no agent notes.",
    );
  }

  const title = findStep(definition, position.step)?.title.trim().slice(0, 200);
  const stepTitle = title === '' ? undefined : title;

  return {
    step: position.step,
    ...(stepTitle !== undefined ? { stepTitle } : {}),
    attempt: position.attempt,
    attemptId: turn.attemptId,
    sessionId: turn.sessionId,
    ...(turn.subject.kind === 'task' ? { taskId: turn.subject.taskId } : {}),
  };
}

/**
 * Add an agent note (ADR 0031): a non-blocking observation about the Specification or one of its
 * Tasks, from the Turn's own active attempt or from a Turn of a Session associated with the
 * Specification outside any attempt. Inside `serialize` (the project control lock), one store
 * change that creates `.execution/notes/<id>.yaml`, under the note id as its operation id, committed
 * like the other execution state:
 *
 * - an attempt's note: its attempt commit takes it with the rest of the attempt (D15), and when the
 *   attempt ends without that commit an owner's commit does;
 * - a Session's ad-hoc note: by the commit policy of the Specification's writes, like that Session's
 *   document writes (automatic commits on: the document queue commits it; off: it stays in the
 *   uncommitted-changes ledger and the next owner commit of execution state takes it).
 *
 * - Idempotent by `noteId`: the same request again returns the stored note (`replayed`), first
 *   finishing the note's change if it stopped midway (the store's pending journal, published and
 *   recorded once); other content under that id is refused `WORKFLOW_NOTE_EXISTS`.
 * - An attempt's note only from the attempt's agent, while its attempt is active
 *   (`WORKFLOW_ATTEMPT_MISMATCH`); never for a Specification whose workflow ended
 *   (`WORKFLOW_SPECIFICATION_ENDED`).
 * - `targetTaskId` must name a registered Task that is not cancelled; the input is bounded (title, body, refs) and a
 *   Specification holds at most `AGENT_NOTES_PER_SPECIFICATION_MAX` notes (`WORKFLOW_INPUT_INVALID`).
 * - `source` (step, attempt, attempt id, Session, Task subject; a Session's note: the Session) and
 *   `actor` come from the attempt and the trusted Turn, never from the input.
 */
export function addAgentNote(
  dependencies: WorkflowDependencies,
  request: AddAgentNoteRequest,
): Promise<AddAgentNoteResult> {
  const { turn, noteId } = request;
  const specId = turn.kind === 'session' ? turn.specId : turn.subject.specId;

  return dependencies.serialize(async () => {
    const input = normalizedInput(request.input);
    const { notes, events } = await dependencies.store.readNotes(specId);
    const existing = notes.find((note) => note.id === noteId);
    if (existing !== undefined) {
      if (sameNote(existing, turn, input)) {
        // Reads overlay a pending journal: a note whose change stopped before its files or its
        // commit record were in place is finished here, as the next change would (once, same id).
        if (await dependencies.holds.pendingExecutionChange(specId)) {
          await dependencies.store.apply(specId, {});
        }

        return { kind: 'replayed', note: existing };
      }

      throw new WorkflowError(
        'WORKFLOW_NOTE_EXISTS',
        `An agent note "${noteId}" exists already with other content; send the new note as another request.`,
      );
    }

    // An id is one operation's: a change of a note took it already.
    if (events.some((event) => event.id === noteId)) {
      throw new WorkflowError(
        'WORKFLOW_NOTE_EXISTS',
        `The id "${noteId}" names a change of an agent note already; send the new note as another request.`,
      );
    }

    const snapshot = await dependencies.store.read(specId);
    if (snapshot.specification?.value.run.position.state === 'terminal') {
      throw new WorkflowError(
        'WORKFLOW_SPECIFICATION_ENDED',
        `The workflow of the Specification "${specId}" ended; it takes no agent notes.`,
      );
    }

    const source: AgentNoteSource =
      turn.kind === 'session'
        ? { kind: 'session', sessionId: turn.sessionId }
        : attemptSource(dependencies, snapshot, turn);

    if (input.targetTaskId !== undefined) {
      const why = notHandledBy(noteTasksOf(snapshot).get(input.targetTaskId));
      if (why !== undefined) {
        // As for a retarget: a cancelled or finished Task takes no new work, so a note about it
        // would reach nobody (it would read as about the whole Specification at once).
        invalid(
          `Task "${input.targetTaskId}" ${why}, so no agent of it will handle the note; name a Task that will still handle it, or none for the whole Specification.`,
        );
      }
    }

    if (notes.length >= AGENT_NOTES_PER_SPECIFICATION_MAX) {
      invalid(
        `A Specification holds at most ${String(AGENT_NOTES_PER_SPECIFICATION_MAX)} agent notes.`,
      );
    }

    const { details } = turn.actor;
    const note: AgentNote = {
      schemaVersion: AGENT_NOTE_SCHEMA_VERSION,
      id: noteId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      source,
      target: input.targetTaskId !== undefined ? { taskId: input.targetTaskId } : {},
      refs: [...(input.refs ?? [])],
      createdAt: isoNow(dependencies),
      actor: {
        ...(details.archetype !== undefined ? { archetype: details.archetype } : {}),
        provider: details.provider,
        ...(details.model !== undefined ? { model: details.model } : {}),
      },
    };
    await dependencies.store.apply(specId, {
      summary: isSessionNoteSource(source)
        ? 'add an agent note from a Session'
        : `add an agent note from ${source.step} (attempt ${String(source.attempt)})`,
      notes: [note],
      operationId: noteId,
    });

    return { kind: 'recorded', note };
  });
}
