/** Agent notes (ADR 0031): the read model others may use; the UI module is wired from its own file. */
export {
  createRuntimeAgentNotesApi,
  agentNotesReadOperation,
  type AgentNotesApi,
} from './read-model';
/** The Task screen's Notes: the notes about one Task. */
export { TaskNotesSection } from './contributions/task-work/TaskNotesSection';
