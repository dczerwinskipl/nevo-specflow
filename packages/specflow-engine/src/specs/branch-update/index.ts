/**
 * Update a Specification branch from its integration branch (#264): the capability's entry point.
 * Resource coordination imports the claim source (`./claims`) directly.
 */
export {
  branchUpdateAdmitsTurn,
  branchUpdateClaims,
  assertBranchUpdateClaimsAvailable,
  type BranchUpdateTurnBinding,
} from './claims';
export {
  BRANCH_COMMITS_DEFAULT_LIMIT,
  BRANCH_COMMITS_MAX_LIMIT,
  readBranchCommits,
  type BranchCommit,
  type BranchCommitPage,
  type BranchCommitRange,
  type BranchCommitRecord,
} from './history';
export { findBranchUpdateJournal, listBranchUpdateJournals } from './journal-store';
export { parseSpecFlowTrailers, type SpecFlowTrailers, type TrailerAgent } from './message';
export {
  BRANCH_UPDATE_STAGES,
  BranchUpdateError,
  CONFLICT_KINDS,
  type BranchUpdateBase,
  type BranchUpdateErrorCode,
  type BranchUpdateJournal,
  type BranchUpdateOutcome,
  type BranchUpdatePlan,
  type BranchUpdateStage,
  type ConflictEntry,
  type ConflictKind,
  type ResolverAgent,
  type ResolverRecord,
} from './model';
export { readBranchUpdateOccupants, type BranchUpdateOccupant } from './target';
export {
  abortBranchUpdate,
  checkBranchUpdateResolver,
  continueBranchUpdate,
  readBranchUpdateStatus,
  readContinueReadiness,
  recordBranchUpdateResolver,
  readBranchUpdateTurn,
  recordBranchUpdateResolverAgentInLock,
  recoverBranchUpdate,
  resumeBranchUpdates,
  updateBranch,
  type BranchUpdateAbortReport,
  type BranchUpdateOperationView,
  type BranchUpdateReadOptions,
  type BranchUpdateRequest,
  type BranchUpdateResult,
  type BranchUpdateStatus,
  type ConflictPathState,
  type ContinueReadiness,
  type ContinueRequest,
  type OutsideChange,
  type ResolverAgentInput,
} from './operations';
export {
  previewBranchUpdate,
  type BothSides,
  type BranchUpdateBlocker,
  type BranchUpdateBlockerKind,
  type BranchUpdateConsequence,
  type BranchUpdatePreview,
  type BranchUpdateStartPoint,
  type SkippedFile,
} from './preview';
export type { BranchUpdateHooks } from './steps';
