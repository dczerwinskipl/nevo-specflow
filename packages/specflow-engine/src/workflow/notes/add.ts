import { isDeepStrictEqual } from 'node:util';

import { findStep } from '@nevo/workflow';

import {
  AddAgentNoteInputSchema,
  AGENT_NOTE_SCHEMA_VERSION,
  isAgentNoteRefPath,
  type AddAgentNoteInput,
  type AgentNote,
  type AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import { activeAttempt } from '@nevo/workflow';
import { Value } from 'typebox/value';

import { WorkflowError } from '../errors';
import { AGENT_NOTES_PER_SPECIFICATION_MAX } from '../limits';
import { isoNow, loadSubject, type WorkflowDependencies } from '../operations/loaded-execution';
import { agentAttemptBindingOf, type AgentActor, type WorkflowSubject } from '../state/model';

/**
 * The Turn of an agent attempt that adds a note, from the trusted host's binding (never from the
 * agent's input): the attempt, its subject, the Session and the agent.
 */
export interface AgentNoteTurn {
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly sessionId: string;
  readonly actor: AgentActor;
}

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
  return (
    note.kind === input.kind &&
    note.title === input.title &&
    note.body === input.body &&
    note.target.taskId === input.targetTaskId &&
    isDeepStrictEqual(note.refs, input.refs ?? []) &&
    note.source.attemptId === turn.attemptId &&
    note.source.sessionId === turn.sessionId
  );
}

/**
 * Add an agent note (ADR 0031) for the Turn's own active attempt: a non-blocking observation about
 * the Specification or one of its Tasks. Inside `serialize` (the project control lock), one store
 * change that creates `.execution/notes/<id>.yaml`; the Turn's attempt commit takes it with the rest
 * of the attempt (D15), and when the attempt ends without that commit an owner's commit does.
 *
 * - Idempotent by `noteId`: the same request again returns the stored note (`replayed`); other
 *   content under that id is refused `WORKFLOW_NOTE_EXISTS`.
 * - Only the attempt's agent, while its attempt is active (`WORKFLOW_ATTEMPT_MISMATCH`), and never
 *   for a Specification whose workflow ended (`WORKFLOW_SPECIFICATION_ENDED`).
 * - `targetTaskId` must name a registered Task; the input is bounded (title, body, refs) and a
 *   Specification holds at most `AGENT_NOTES_PER_SPECIFICATION_MAX` notes (`WORKFLOW_INPUT_INVALID`).
 * - `source` (step, attempt, attempt id, Session, Task subject) and `actor` come from the attempt
 *   and the trusted Turn, never from the input.
 */
export function addAgentNote(
  dependencies: WorkflowDependencies,
  request: AddAgentNoteRequest,
): Promise<AddAgentNoteResult> {
  const { turn, noteId } = request;
  const specId = turn.subject.specId;

  return dependencies.serialize(async () => {
    const input = normalizedInput(request.input);
    const notes = await dependencies.store.readNotes(specId);
    const existing = notes.find((note) => note.id === noteId);
    if (existing !== undefined) {
      if (sameNote(existing, turn, input)) {
        return { kind: 'replayed', note: existing };
      }

      throw new WorkflowError(
        'WORKFLOW_NOTE_EXISTS',
        `An agent note "${noteId}" exists already with other content; send the new note as another request.`,
      );
    }

    const snapshot = await dependencies.store.read(specId);
    if (snapshot.specification?.value.run.position.state === 'terminal') {
      throw new WorkflowError(
        'WORKFLOW_SPECIFICATION_ENDED',
        `The workflow of the Specification "${specId}" ended; it takes no agent notes.`,
      );
    }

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

    if (
      input.targetTaskId !== undefined &&
      !(snapshot.index?.value.tasks ?? []).some((task) => task.id === input.targetTaskId)
    ) {
      invalid(
        `The Specification has no Task "${input.targetTaskId}"; name one of its Tasks, or none for the whole Specification.`,
      );
    }

    if (notes.length >= AGENT_NOTES_PER_SPECIFICATION_MAX) {
      invalid(
        `A Specification holds at most ${String(AGENT_NOTES_PER_SPECIFICATION_MAX)} agent notes.`,
      );
    }

    const title = findStep(definition, position.step)?.title.trim().slice(0, 200);
    const stepTitle = title === '' ? undefined : title;
    const { details } = turn.actor;
    const note: AgentNote = {
      schemaVersion: AGENT_NOTE_SCHEMA_VERSION,
      id: noteId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      source: {
        step: position.step,
        ...(stepTitle !== undefined ? { stepTitle } : {}),
        attempt: position.attempt,
        attemptId: turn.attemptId,
        sessionId: turn.sessionId,
        ...(turn.subject.kind === 'task' ? { taskId: turn.subject.taskId } : {}),
      },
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
      summary: `add an agent note from ${position.step} (attempt ${String(position.attempt)})`,
      notes: [note],
    });

    return { kind: 'recorded', note };
  });
}
