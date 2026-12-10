import type { AgentNote } from '@nevo/specflow-contracts/documents';
import {
  listAgentNotesForRead,
  readAgentNoteForRead,
  type AgentNoteFilter,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';

/**
 * What the agent note routes read (ADR 0031): a Specification's notes and one note, in the Engine's
 * shapes. A port that fails throws the Engine's `WorkflowError`s (`WORKFLOW_SUBJECT_NOT_FOUND` for
 * an unknown note).
 */
export interface AgentNotesPort {
  list(specId: string, filter: AgentNoteFilter): Promise<readonly AgentNote[]>;
  read(specId: string, noteId: string): Promise<AgentNote>;
}

/**
 * The port over the Engine's workflow operations, opened per request: the Project Home in a project
 * Runtime, the in-memory store in the demo Runtime. Presentation reads (no Git).
 */
export function createEngineAgentNotesPort(
  openWorkflow: () => Promise<WorkflowDependencies>,
): AgentNotesPort {
  return {
    list: async (specId, filter) => listAgentNotesForRead(await openWorkflow(), specId, filter),
    read: async (specId, noteId) => readAgentNoteForRead(await openWorkflow(), specId, noteId),
  };
}
