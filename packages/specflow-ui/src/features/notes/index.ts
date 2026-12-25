/** Agent notes (ADR 0031): the read model others may use; the UI module is wired from its own file. */
export {
  createRuntimeAgentNotesApi,
  agentNotesReadOperation,
  type AgentNotesApi,
  useAgentNotes,
} from './read-model';
