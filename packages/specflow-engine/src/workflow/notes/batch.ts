import {
  AGENT_NOTE_BATCH_MAX,
  type AgentNoteChange,
  type AgentNoteEntry,
  type AgentNoteEvent,
} from '@nevo/specflow-contracts/documents';

import { WorkflowError, type WorkflowErrorCode } from '../errors';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import type { PostActionResult } from '../operations/post-actions';
import { assertNoteReadable } from '../state/note-files';
import { eventsByNote, foldAgentNote, noteTasksOf } from '../state/note-fold';
import { ownOperationIds } from '../state/store';
import type { AgentNoteOwner } from './add';
import { attentionContextOf, withAttention } from './attention';
import { assertTasksTakeNotes, judgedEvent, normalizedChange, sameChange } from './change';
import { ownerNoteEventId, ownerNotesOperationId } from './owner-ids';

/** A change that means the same for every note. */
export type SharedNoteChange = Extract<
  AgentNoteChange,
  { kind: 'plan' | 'postpone' | 'resolve' | 'reject' }
>;

/** The owner's one change of several notes ({@link changeAgentNotes}). */
export interface ChangeAgentNotesRequest {
  readonly by: AgentNoteOwner;
  /** The client's id of the request: repeating it changes nothing more. */
  readonly requestId: string;
  /** The notes, each with the `state.revision` the caller saw. */
  readonly notes: readonly { readonly noteId: string; readonly revision: string }[];
  readonly change: SharedNoteChange;
}

/** What happened to one note of the batch; nothing of a `refused` one changed. */
export type ChangedAgentNote =
  | {
      readonly noteId: string;
      readonly kind: 'recorded' | 'replayed';
      readonly event: AgentNoteEvent;
      readonly entry: AgentNoteEntry;
    }
  | {
      readonly noteId: string;
      readonly kind: 'refused';
      readonly code: WorkflowErrorCode;
      readonly message: string;
    };

export interface ChangeAgentNotesResult {
  /** The one document operation of the batch (its commit), derived from the request id. */
  readonly operationId: string;
  /** One entry per requested note, in the request's order. */
  readonly notes: readonly ChangedAgentNote[];
  readonly postActions?: readonly PostActionResult[];
}

const PHRASES: Readonly<Record<SharedNoteChange['kind'], string>> = {
  plan: 'to Tasks',
  postpone: 'postponed',
  resolve: 'resolved',
  reject: 'rejected',
};

const phraseOf = (kind: SharedNoteChange['kind'], count: number): string =>
  `${kind === 'plan' ? 'give' : 'mark'} ${String(count)} agent notes ${PHRASES[kind]}`;

/**
 * The owner's one change of up to {@link AGENT_NOTE_BATCH_MAX} notes, without an agent: every rule of
 * a single change (`judgedEvent`) for each note, one event per note, and one store change under one
 * operation id, so one commit.
 *
 * - A note that changed since the caller read it (`revision`) is refused alone
 *   (`WORKFLOW_NOTE_CHANGED`), and so is one its own state refuses; the others go through. The notes
 *   are independent and the change is the same for each.
 * - Refused as a whole, with nothing written: an invalid change, a Task that will not handle the
 *   notes, an ended Specification, a checkout an agent holds.
 * - Idempotent by `requestId`: once it recorded anything, the same request writes nothing more and
 *   answers `replayed` for the notes it changed. Another change under it is `WORKFLOW_NOTE_EXISTS`.
 */
export function changeAgentNotes(
  dependencies: WorkflowDependencies,
  request: ChangeAgentNotesRequest,
): Promise<ChangeAgentNotesResult> {
  const operation = dependencies.operation ?? ((work) => work());

  return operation(async () => {
    const { operationIds, ...result } = await dependencies.serialize(() =>
      recordChanges(dependencies, request),
    );
    const recorded = result.notes.filter((note) => note.kind === 'recorded').length;
    const postActions =
      recorded > 0
        ? await dependencies.postActions?.afterOwnerChange?.({
            subject: { kind: 'specification', specId: request.by.specId },
            operationIds,
            phrase: phraseOf(request.change.kind, recorded),
          })
        : undefined;

    return { ...result, ...(postActions !== undefined ? { postActions } : {}) };
  });
}

async function recordChanges(
  dependencies: WorkflowDependencies,
  request: ChangeAgentNotesRequest,
): Promise<ChangeAgentNotesResult & { readonly operationIds: readonly string[] }> {
  const { by, requestId } = request;
  const { specId } = by;
  const noteIds = request.notes.map((note) => note.noteId);
  if (
    noteIds.length === 0 ||
    noteIds.length > AGENT_NOTE_BATCH_MAX ||
    new Set(noteIds).size !== noteIds.length
  ) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `Name 1 to ${String(AGENT_NOTE_BATCH_MAX)} different notes.`,
    );
  }

  const change = normalizedChange(request.change, true);
  const operationId = ownerNotesOperationId(specId, requestId);
  const files = await dependencies.store.readNotes(specId);
  const grouped = eventsByNote(files.events);
  const eventIds = new Map(noteIds.map((id) => [id, ownerNoteEventId(id, requestId)]));
  const earlier = new Map(
    noteIds.flatMap((id) => {
      const event = grouped.get(id)?.find((candidate) => candidate.id === eventIds.get(id));

      return event !== undefined ? [[id, event] as const] : [];
    }),
  );
  if ([...earlier.values()].some((event) => !sameChange(event, by, change))) {
    throw new WorkflowError(
      'WORKFLOW_NOTE_EXISTS',
      'This request id names another change already; send this change as another request.',
    );
  }

  if (earlier.size > 0 && (await dependencies.holds.pendingExecutionChange(specId))) {
    // Finish the change that stopped midway, as for a single one.
    await dependencies.store.apply(specId, {});
  }

  const snapshot = await dependencies.store.read(specId);
  if (earlier.size === 0 && snapshot.specification?.value.run.position.state === 'terminal') {
    throw new WorkflowError(
      'WORKFLOW_SPECIFICATION_ENDED',
      `The workflow of the Specification "${specId}" ended; its agent notes do not change any more.`,
    );
  }

  const tasks = noteTasksOf(snapshot);
  if (earlier.size === 0 && change.kind === 'plan') {
    assertTasksTakeNotes(change.taskIds, tasks);
  }

  const context = await attentionContextOf(dependencies, snapshot);
  const events: AgentNoteEvent[] = [];
  const notes = request.notes.map(({ noteId, revision }): ChangedAgentNote => {
    const note = files.notes.find((candidate) => candidate.id === noteId);
    if (note === undefined) {
      try {
        assertNoteReadable(files, noteId);
      } catch (error) {
        if (error instanceof WorkflowError) {
          return { noteId, kind: 'refused', code: error.code, message: error.message };
        }

        throw error;
      }

      return {
        noteId,
        kind: 'refused',
        code: 'WORKFLOW_SUBJECT_NOT_FOUND',
        message: `The Specification has no agent note "${noteId}".`,
      };
    }

    const own = grouped.get(noteId) ?? [];
    const done = earlier.get(noteId);
    if (done !== undefined) {
      return {
        noteId,
        kind: 'replayed',
        event: done,
        entry: withAttention(foldAgentNote(note, own, tasks), context),
      };
    }

    if (earlier.size > 0 || foldAgentNote(note, own, tasks).state.revision !== revision) {
      return {
        noteId,
        kind: 'refused',
        code: 'WORKFLOW_NOTE_CHANGED',
        message:
          earlier.size > 0
            ? `This request did not change the agent note "${noteId}"; send its change as a new request.`
            : `The agent note "${noteId}" changed since it was read; read it again, then repeat the change.`,
      };
    }

    try {
      const event = judgedEvent(dependencies, snapshot, tasks, {
        by,
        note,
        own,
        eventId: eventIds.get(noteId)!,
        change,
      });
      events.push(event);

      return {
        noteId,
        kind: 'recorded',
        event,
        entry: withAttention(foldAgentNote(note, [...own, event], tasks), context),
      };
    } catch (error) {
      if (error instanceof WorkflowError) {
        return { noteId, kind: 'refused', code: error.code, message: error.message };
      }

      throw error;
    }
  });
  if (events.length === 0) {
    return { operationId, notes, operationIds: [] };
  }

  const applied = await dependencies.store.apply(specId, {
    noteEvents: events,
    summary: phraseOf(request.change.kind, events.length),
    operationId,
  });

  return { operationId, notes, operationIds: ownOperationIds(applied) };
}
