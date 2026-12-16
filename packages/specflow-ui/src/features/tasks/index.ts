/** Public API of the tasks feature: the only module other features may import. */
export { useSpecificationTask } from './useSpecificationTask';
export { invalidateAfterTaskChange, taskAuthoringKeys } from './authoring/queries';
export {
  SpecificationWorkflowProvider,
  useSpecificationExitActions,
  useSpecificationNowVisible,
} from './execution/specification/SpecificationWorkflow';
export { useSpecificationWorkflowTimeline } from './execution/agent/useSpecificationWorkflowTimeline';
export { WorkflowHistoryEntry } from './execution/agent/WorkflowHistoryEntry';
export type { WorkflowTimelineEntry } from './execution/agent/workflowTimeline';
export { historyDay } from './execution/agent/AgentAttemptHistory';
export { SpecificationNow } from './execution/specification/SpecificationNow';
export { NOW_STALE_REASON_ID } from './execution/now/nowStale';
export type { AttemptRef } from './execution/StartBlockerLines';
export type { FeedbackRef } from './execution/feedback/feedbackRef';
export { feedbackStack } from './execution/feedback/feedbackStack';
export {
  SpecificationInspectorHistory,
  specificationInspectorStack,
} from './execution/inspector/specificationInspectorStack';
export type { PushSecondaryStack } from './execution/inspector/workflowInspectorScreen';
export {
  SpecificationSituation,
  taskWorkOf,
  type SituationAttention,
} from './execution/progress/SpecificationSituation';
export { NowTaskProgress, TaskProgress } from './execution/progress/TaskProgress';
// Run with agent (workflow-execution.md): the agent and model picker of a fresh Session, the dialog
// and the blocker explanation, also used by Create with an agent.
export {
  AgentSession,
  type AgentCatalogue,
  type FreshChoice,
} from './execution/agent/AgentSession';
export { AgentStartDialog } from './execution/agent/AgentStartDialog';
export type { AgentStartOutcome } from './execution/agent/useAgentStart';
export { useStartedSessionIntent } from './execution/agent/startedSessionIntent';
export { AgentBlocker } from './execution/agent/AgentBlocker';
export { agentUnavailableWhy, unavailableAgentOf } from './execution/agent/agentBlockerKey';
export type { UnavailableAgent } from './execution/agent/agentOption';
/** The Task screen's extension point: sections other features add to its Secondary. */
export {
  taskWorkSections,
  type TaskWorkSectionContext,
  type TaskWorkSectionContribution,
} from './extensions/taskWorkSections';
export { OPEN_UP_TO, SupportSection } from './authoring/SupportSection';
/** A changed path as the app shows it: file name, folder muted (also the branch update's lists). */
export { PathLine, pathParts } from './execution/agent/AttemptChanges';
/** The provider catalogue's titles of a Specification's agents (also the branch update's lines). */
export { useAgentCatalogue } from './execution/agent/modelTitles';
