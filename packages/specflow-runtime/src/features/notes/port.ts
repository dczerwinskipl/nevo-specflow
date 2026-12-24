import type {
  AddAgentNoteInput,
  AgentNoteChange,
  CommitInfo,
} from '@nevo/specflow-contracts/documents';
import type {
  AddOwnerAgentNoteResult,
  AgentNoteEntry,
  ChangeAgentNoteResult,
  ChangeAgentNotesBody,
  ChangeAgentNotesResult,
} from '@nevo/specflow-contracts/notes';
import {
  DocumentError,
  addAgentNote,
  changeAgentNote,
  changeAgentNotes,
  readDocumentOperationStatus,
  type SpecFlowEngine,
  listAgentNotesForRead,
  readAgentNoteForRead,
  type AgentNoteFilter,
  type AgentNoteList,
  type OwnerActor,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';

import { toWire } from '../workflow';

/**
 * What the agent note routes read and change (ADR 0031, lifecycle ADR 0032): a Specification's notes
 * with their state, one note with its history, and the owner's changes. A port that fails throws the
 * Engine's `WorkflowError`s (`WORKFLOW_SUBJECT_NOT_FOUND` for an unknown note).
 */
export interface AgentNotesPort {
  list(specId: string, filter: AgentNoteFilter): Promise<AgentNoteList>;
  read(specId: string, noteId: string): Promise<AgentNoteEntry>;
  /** The owner's change of a note (`eventId` derived from the request); absent: changes answer 503. */
  change?(request: {
    readonly specId: string;
    readonly noteId: string;
    readonly eventId: string;
    readonly change: AgentNoteChange;
    readonly actor: OwnerActor;
  }): Promise<ChangeAgentNoteResult>;
  /** The owner's one change of several notes; absent: it answers 503. */
  changeMany?(request: {
    readonly specId: string;
    readonly body: ChangeAgentNotesBody;
    readonly actor: OwnerActor;
  }): Promise<ChangeAgentNotesResult>;
  /**
   * The owner's new note (#328 S2), an ordinary one or a decision request (`noteId` derived from the
   * request); absent: owner notes answer 503.
   */
  add?(request: {
    readonly specId: string;
    readonly noteId: string;
    readonly input: AddAgentNoteInput;
    readonly actor: OwnerActor;
  }): Promise<AddOwnerAgentNoteResult>;
}

/**
 * The port over the Engine's workflow operations, opened per request: the Project Home in a project
 * Runtime, the in-memory store in the demo Runtime. Reads are presentation reads (no Git); a change is
 * an owner write committed by the commit policy (`postActions`: the owner's commit with automatic
 * commits off). `operationCommit` reads the commit state of the change's document operation (the
 * event id) where Git records one.
 */
export function createEngineAgentNotesPort(
  openWorkflow: () => Promise<WorkflowDependencies>,
  operationCommit?: (specId: string, operationId: string) => Promise<CommitInfo | undefined>,
): AgentNotesPort {
  return {
    list: async (specId, filter) => listAgentNotesForRead(await openWorkflow(), specId, filter),
    read: async (specId, noteId) => readAgentNoteForRead(await openWorkflow(), specId, noteId),
    change: async ({ specId, noteId, eventId, change, actor }) => {
      const result = await changeAgentNote(await openWorkflow(), {
        by: { kind: 'owner', specId, actor },
        noteId,
        eventId,
        change,
      });
      const commit = await operationCommit?.(specId, result.event.id);

      return {
        noteId,
        eventId: result.event.id,
        kind: result.kind,
        state: result.entry.state,
        ...(commit !== undefined ? { commit } : {}),
        ...(result.postActions !== undefined ? { postActions: toWire(result.postActions) } : {}),
      };
    },
    changeMany: async ({ specId, body, actor }) => {
      const { operationId, notes, postActions } = await changeAgentNotes(await openWorkflow(), {
        ...body,
        by: { kind: 'owner', specId, actor },
      });
      const commit = notes.some((note) => note.kind !== 'refused')
        ? await operationCommit?.(specId, operationId)
        : undefined;

      return {
        operationId,
        notes: notes.map((note) =>
          note.kind === 'refused'
            ? note
            : {
                noteId: note.noteId,
                kind: note.kind,
                eventId: note.event.id,
                state: note.entry.state,
              },
        ),
        ...(commit !== undefined ? { commit } : {}),
        ...(postActions !== undefined ? { postActions: toWire(postActions) } : {}),
      };
    },
    add: async ({ specId, noteId, input, actor }) => {
      const workflow = await openWorkflow();
      const result = await addAgentNote(workflow, {
        turn: { kind: 'owner', specId, actor },
        noteId,
        input,
      });
      const commit = await operationCommit?.(specId, noteId);

      return {
        noteId,
        kind: result.kind,
        note: await readAgentNoteForRead(workflow, specId, noteId),
        ...(commit !== undefined ? { commit } : {}),
        ...(result.postActions !== undefined ? { postActions: toWire(result.postActions) } : {}),
      };
    },
  };
}

/**
 * The commit state of a document operation of the Engine's Project Home (a note change's id is its
 * event id), or `undefined` when none is recorded (Git off, or the record is no longer kept); a
 * corrupt record surfaces as the refusal it is.
 */
export function engineOperationCommit(
  engine: SpecFlowEngine,
): (specId: string, operationId: string) => Promise<CommitInfo | undefined> {
  return async (specId, operationId) => {
    try {
      return (await readDocumentOperationStatus(engine, operationId, { specId })).commit;
    } catch (error) {
      if (error instanceof DocumentError && error.code === 'DOCUMENT_OPERATION_NOT_FOUND') {
        return undefined;
      }

      throw error;
    }
  };
}
