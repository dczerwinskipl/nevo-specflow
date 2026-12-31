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
  listCommits,
  OUTSIDE_RECORDS,
  outgoingRevisions,
  readBranchCommits,
  readUpdateCommits,
  type BranchCommit,
  type BranchCommitPage,
  type BranchCommitRange,
  type BranchCommitRecord,
} from './history';
export {
  aheadBehind,
  attachedBranch,
  currentBranch,
  gitOperationState,
  gitRead,
  containsCommit,
  isAncestor,
  isObjectId,
  keepCommit,
  mergeBase,
  resolveCommit,
  stageExactly,
  statusEntries,
} from './git';
export {
  findBranchUpdateJournal,
  listBranchUpdateJournals,
  openBranchUpdateOf,
} from './journal-store';
export { compareOnce, mergeWithoutCheckout } from './comparison';
export { COMPARED_PATHS_MAX } from './comparison-model';
export { settingsOfCheckoutMerges } from './merge-settings';
export {
  branchUpdateMessage,
  parseSpecFlowTrailers,
  type SpecFlowTrailers,
  type TrailerAgent,
} from './message';
export {
  BRANCH_UPDATE_STAGES,
  BranchUpdateError,
  branchUpdateError,
  CONFLICT_KINDS,
  resourcesForBranchUpdate,
  type BranchUpdateBase,
  type BranchUpdateErrorCode,
  type BranchUpdateFrom,
  type BranchUpdateJournal,
  type BranchUpdateOutcome,
  type BranchUpdatePlan,
  type BranchUpdateStage,
  type ConflictEntry,
  type ConflictKind,
  type ResolverAgent,
  type ResolverRecord,
  type TakenBackChoice,
} from './model';
export {
  attachedBranchOf,
  currentBranchOf,
  readBranchUpdateOccupants,
  readCheckoutSpecifications,
  resolveBranchUpdateTarget,
  resourcesOf,
  type BranchRef,
  type BranchTarget,
  type BranchUpdateOccupant,
  type BranchUpdateTarget,
  type NamedBranchTarget,
} from './target';
export { abortBranchUpdate, type BranchUpdateAbortReport } from './abort';
export { continueBranchUpdate, type ContinueRequest } from './continue';
export {
  changeSameFile,
  hasHead,
  partHere,
  sharedPart,
  wasHere,
  type MergedChange,
  type MergedFacts,
} from './merged-changes';
export { type BranchUpdateOperationView } from './operation-view';
export {
  readContinueReadiness,
  reviewedAsItIs,
  type ConflictPathState,
  type ContinueReadiness,
  type OutsideChange,
  type ReviewedFile,
} from './readiness';
export { recoverBranchUpdate, resumeBranchUpdates } from './recover';
export {
  checkBranchUpdateResolver,
  readBranchUpdateTurn,
  recordBranchUpdateResolver,
  recordBranchUpdateResolverAgentInLock,
  type ResolverAgentInput,
} from './resolver';
export { readBranchPreview, type BranchPreview } from './named-preview';
export { readProposedWork, type IntegratedWork, type ProposedWork } from './proposed-work';
export {
  readBranchUpdateStatus,
  type BranchUpdateReadOptions,
  type BranchUpdateStatus,
} from './status';
export { readBranchUpdateProgress, type BranchUpdateProgress } from './stage';
export {
  bridgeOf,
  readChosenUpdate,
  updateBranch,
  type BranchUpdateRequest,
  type BranchUpdateResult,
} from './update';
export {
  claimBlocker,
  withoutHolder,
  previewBranchUpdate,
  type BothSides,
  type BranchUpdateBlocker,
  type BranchUpdateBlockerKind,
  type BranchUpdateConsequence,
  type BranchUpdatePreview,
  type BranchUpdateStartPoint,
  type MergedPreview,
  type SkippedFile,
} from './preview';
export type { BranchUpdateHooks } from './steps';
