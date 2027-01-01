/**
 * Read model of the specs feature: the specification workspace data, its query keys and hook. A
 * leaf entry: it imports other features' read models only, never their screens, so documents,
 * sessions and git can use it without depending on the specification workspace UI.
 */
export { type SpecificationApi, createRuntimeSpecificationApi } from './api';
export { invalidateSpecificationWorkspace, specificationKeys, specsOverviewKeys } from './queries';
export { mapAttentionItem } from './mapWorkspaceResponse';
export { sessionActivityLabel } from './status-labels';
export {
  CLOSING_REFRESH_MS,
  closingRefresh,
  hasClosingEnded,
  isClosingUnderWay,
  isRemovedLater,
} from './closing';
export { useSpecificationWorkspace } from './useSpecificationWorkspace';
export { useRefreshFailed } from './staleness';
export type { UseSpecificationWorkspaceResult } from './useSpecificationWorkspace';
export type {
  ActivityEvent,
  AttentionItem,
  DocumentItem,
  FeatureAttentionSource,
  RepoContext,
  SessionSummary,
  SpecificationSectionId,
  SpecificationSectionState,
  SpecificationWorkspaceData,
  StartSessionAction,
  TaskProgressData,
} from './model';
export { specificationOperationsUrl } from './operations';
