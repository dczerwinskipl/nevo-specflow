// Lifecycle (Close/Archive) capability entry point. Resource coordination imports the lower-level
// claim source directly, and the Engine application imports the host quiescence port directly.
// Sub-folders: close/ (use cases), git/ (integration evidence and publication),
// journal/ (durable close journal).
export { previewCloseOperation, inspectCleanGitWorkspace, type CloseRequest } from './preflight';
export {
  anotherOperation,
  reserveCloseOperation,
  inspectCloseOperation,
  previewWithDocumentFlush,
  previewWithDocumentHold,
} from './reservation';
export {
  CloseOperationError,
  isCleanupPending,
  isCloseEffective,
  isLevelPending,
  resourcesForClosePlan,
  type CloseRepositoryBlocker,
  type NotIntegrated,
  type NotIntegratedReason,
  type IntegrationBranchCandidate,
  type IntegrationBranchFact,
  type CloseCheckoutRole,
  type UnfinishedMerge,
  type CloseArchiveRequest,
  type CloseBranchRequest,
  type CloseJournal,
  type CloseStanding,
  type ClosePlan,
  type GitClosePlan,
  type GitOffClosePlan,
  type CloseOutcome,
  type CloseKind,
} from './model';
export { findPendingClose } from './pending';
export { readCloseMergeFacts, type CloseMergeFacts } from './merge-facts';
export { readCloseMergeState, type CloseMergeState } from './merge-state';
export { deriveIntegrationCandidates } from './integration-candidates';
export type { SpecificationExitBlocker, SpecificationExitGuard } from './exit-guard';
export { assertNoAgentInTarget, assertResourcesAvailable, resourcesForCreate } from './resources';
export { listCloseJournals, closeJournalPath } from './journal/store';
export { inspectCloseGitIntegration, type GitIntegrationInspection } from './git/integration';
export { prepareCloseGitIntegration } from './git/preparation';
export {
  publishCloseGitFastForward,
  reconcileCloseGitPublication,
  requireVerifiedCloseIntegration,
  proveAlreadyIntegratedClose,
  publishDivergentCloseCandidate,
} from './git/publication';
export {
  prepareDivergentCloseCandidate,
  verifyDivergentCloseCandidate,
  disabledIntegrationHooksDirectory,
} from './git/scratch';
export {
  archiveSpecificationWithCommit,
  reconcileArchiveCommit,
  inspectArchiveRecovery,
  inspectArchivePhysicalRecovery,
} from './archive-effects';
export { rebindVerifiedClose } from './close/rebind';
export { cleanUpClosedWorktree, type FinishedClose, type PendingCleanup } from './cleanup/resume';
export { KEEP_ONLY, previewWorktreeFiles } from './cleanup/decision';
export type { CloseFilesChoice, WorktreeFiles } from './cleanup/model';
export { withCheckoutQuiescence } from './checkout-quiescence';
export { withClosing } from './closing/admission';
export { firstCheckUntil } from './closing/merge-gate';
export {
  advanceClosing,
  cancelClosing,
  type AdvanceOptions,
  type ClosingAdvance,
} from './closing/advance';
export type {
  ArchiveMergeInput,
  ArchiveRequestInput,
  Closing,
  ClosingHost,
  ClosingPort,
  ClosingRequest,
  Creation,
  HostAnswer,
  MergeBlockerKind,
  Merging,
} from './closing/host';
export type {
  CheckoutQuiescence,
  CheckoutQuiescenceVerdict,
  CloseCheckout,
} from './checkout-quiescence-port';
export { closePreviewCheckoutBlocker } from './close-preview-occupancy';
export { closeWorktree, closeWorkspace } from './close/worktree';
export { closeSpecification, type CloseSpecificationResult } from './close/specification';
export { resumeClose } from './close/resume';
export {
  finishCloseWithoutGit,
  inspectCloseWithoutGit,
  resumeCloseWithoutGit,
  type CloseWithoutGitRecovery,
} from './close/without-git';
export { inspectArchiveMove, type ArchiveMoveState } from './archive-effects';
