/**
 * Read model of the tasks feature: the task shapes and mappers other features may depend on, and the
 * one status presentation model (a status's mark, tone and label; the attention overlay). A leaf
 * entry (it imports no other feature), so a feature that only needs task data does not depend on
 * the task screens.
 */
export { mapFullTaskResponse } from './model';
export { taskAuthoringKeys } from './queries';
export { specificationActionsKey, useSpecificationActions } from './specificationActions';
export { useIsBeingClosed, useIsClosed, whileClosing } from './whileClosing';
export {
  taskStepPositionOf,
  taskStepTitlesOf,
  useTaskStepTitles,
  type TaskStepPosition,
  type TaskStepTitle,
} from './taskStepTitles';
export {
  TASK_STATUS_IDS,
  activeWorkLook,
  shownWorkState,
  changesRequestedMark,
  getTaskStatePresentation,
  readyToContinueMark,
  activeWorkText,
  resolveInProgressWorkState,
  type ShownWork,
  runningMark,
  taskStatusSupporting,
  taskToneText,
  type InProgressWorkPresentation,
  type TaskMark,
  type TaskStatePresentation,
  type TaskStatusId,
} from './statusPresentation';
export {
  taskAttentionOverlay,
  taskRequiresAttention,
  type TaskAttentionFacts,
  type TaskAttentionOverlay,
  type TaskAttentionSource,
} from './attentionOverlay';
export type {
  FullTaskData,
  TaskEvidence,
  TaskGroup,
  TaskItem,
  TaskLifecycle,
  TaskRelatedSession,
} from './model';
