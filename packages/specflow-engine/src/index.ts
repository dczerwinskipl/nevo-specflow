// Supported application and transport boundary. Test/fixture internals live in ./testing.
export { authoringOf, initialDocumentAuthoring } from './specs/document-authoring';
export {
  admitWorkspaceExecution,
  markWorkspaceExecutionDispatched,
  markWorkspaceExecutionUnknown,
  abandonWorkspaceExecutionAdmission,
  settleWorkspaceExecution,
  WorkspaceExecutionError,
  inspectWorkspaceExecution,
  listUnsettledWorkspaceExecutions,
  holdsCheckout,
} from './execution';
export type {
  WorkspaceExecutionIntent,
  WorkspaceExecutionReceipt,
  WorkspaceExecutionJournal,
  WorkspaceExecutionTarget,
} from './execution';
export {
  specificationGitOperationOf,
  unfinishedGitOperationOf,
} from './specs/coordination/git-operation';
export {
  GIT_OPERATION_IN_PROGRESS,
  gitOperationName,
  gitOperationRemedy,
  type UnfinishedGitOperation,
} from './version-control/git/unfinished-operation';
export {
  isGitIgnored,
  areGitIgnored,
  LOCAL_CONFIG_RELATIVE_PATH,
  LOCAL_IGNORE_ENTRY,
  PROJECT_CONFIG_RELATIVE_PATH,
  resolveGitCheckoutLayout,
  type GitCheckoutLayout,
} from './project/git-checkout';

export {
  ProjectHomeError,
  resolveProjectHome,
  type ProjectHomeErrorCode,
  type ResolveProjectHomeOptions,
  type ResolvedProjectHome,
} from './project/home/home';

export {
  WorkspaceRegistryError,
  type WorkspaceRegistration,
  type WorkspaceRegistry,
  type WorkspaceRegistryErrorCode,
} from './project/workspace/registry/registry';
export {
  inspectLocalConfigCopy,
  type LocalConfigCopyState,
} from './project/workspace/local-config-copy';

export {
  inspectWorkspaceForRead,
  inspectWorkspaces,
  type InspectedWorkspace,
  type WorkspaceGitFacts,
  type WorkspaceReadInspection,
  type WorkspaceUnavailableReason,
} from './specs/workspaces/inspection';

export {
  CONTROL_LOCK_RECOVERY_COMMAND,
  ProjectControlLockError,
  releaseAbandonedProjectControlLock,
  withPatientProjectControlLock,
  type AbandonedLockRelease,
  type ProjectControlLockErrorCode,
} from './project/control-lock';
export {
  isExecutorIdentity,
  ownExecutorIdentity,
  proveExecutorState,
  setProcessStartTimeSource,
  type ExecutorIdentity,
} from './project/process/executor-identity';

export { readRegistrySnapshot, type SpecFlowEngine } from './application';
export { openSpecFlowEngine } from './engine';
export {
  bootstrapProjectHome,
  assertPrimaryGitCheckout,
  findOrphanedGitInstance,
} from './project/bootstrap';

export {
  SpecificationError,
  type SpecificationErrorCode,
  type SpecificationLocation,
  type SpecificationManifest,
} from './specs/model';

export {
  DEFAULT_BRANCH_PATTERN,
  effectiveAutoCommit,
  parseCommitsPolicy,
  parseGitWorktreePolicy,
  type AutoCommitSettings,
  type AutoCommitSource,
  type CommitCapability,
  type EffectiveAutoCommit,
  type GitIntegration,
  resolveWorktreesRoot,
  validateBranchPattern,
  type GitWorktreePolicy,
} from './version-control/worktrees/policy';
export {
  readProjectGitSettings,
  type ProjectGitSettings,
} from './version-control/worktrees/config';

export {
  BRANCH_PATTERN_MAX_ENTRIES,
  BRANCH_PATTERN_MAX_LENGTH,
  branchPatternProblem,
  matchesBranchPattern,
  type BranchPatternProblem,
} from './version-control/commits/branch-patterns';

export { ClientRead, currentClientRead, runClientRead, runSharedWork } from './git/client-read';
export { ENGINE_EMAIL } from './version-control/commits/git-adapter';
export { GitCapabilityError, type GitCapabilityErrorCode } from './git/errors';
export { runningGitProcesses } from './git/process-shared';
export { inspectLocalBranches, type LocalBranches } from './version-control/git/branches';

export {
  discoverSpecifications,
  resolveSpecification,
  resolveSpecificationForRead,
  type DiscoveredSpecification,
  type ListedSpecification,
} from './specs/discovery';

export {
  readCanonicalSpecDocument,
  readCanonicalSpecSources,
  type CanonicalDocumentRead,
  type CanonicalSpecCheckout,
  type CanonicalSpecSource,
  type CanonicalSpecSourceReadOptions,
} from './specs/canonical-source';

export { CreateOperationError } from './specs/create';
export { DocumentError } from './specs/documents';
export {
  openSpecificationDocument,
  openTaskDocument,
  readDocumentPictures,
  readRegisteredDocumentSummaries,
  readRegisteredFiles,
  readSpecificationDocument,
  readSpecificationDocumentTree,
  readTaskDocument,
  readTaskDocumentPrefix,
  readTaskDocuments,
  type TaskDocumentListing,
  type TaskDocuments,
  readSpecificationUncommitted,
  DOCUMENT_ROW_PENDING_AFTER_MS,
  listDocumentOperationRows,
  readDocumentOperationStatus,
  type DocumentChangeListingRow,
  type OperationStatusOptions,
  type DocumentPicture,
  type OpenedDocument,
  type OpenedDocumentMetadata,
  type RegisteredDocumentSummary,
  type RegisteredFile,
  type RegisteredFiles,
} from './specs/documents/reading';
export {
  applyDocumentChange,
  applyTaskDocumentChange,
  hasPendingTaskDocumentChange,
  resumeDocumentChange,
} from './specs/documents/api';
export { normalizeDocumentOperationInput } from './specs/documents/changes/plan/request';
export {
  SECTION_REFERENCE_SEPARATOR,
  describeSectionCandidates,
  documentOutline,
  resolveDocumentSection,
  splitSectionReference,
  type DocumentSection,
  type DocumentSectionRange,
  type SectionResolution,
} from './specs/documents/sections';
export type { DocumentChangeResult, DocumentWriteOptions } from './specs/documents/write';
export type { AgentWriteActor, OwnedExecution } from './specs/durable';
export {
  DOCUMENT_SHUTDOWN_DEADLINE_MS,
  createDocumentQueueScheduler,
  disabledDocumentQueueScheduler,
  takeOverDocumentQueue,
  type DocumentQueueScheduler,
  type DocumentQueueTakeoverOptions,
  type DocumentQueueTakeoverResult,
  type SchedulerEvent,
  type SchedulerOptions,
  type SchedulerStopOptions,
  type SchedulerStopOutcome,
} from './specs/documents/scheduler';
export {
  DOCUMENT_FLUSH_WAIT_CAP_MS,
  abandonDocumentCommit,
  drainQueue,
  flushAllDocumentCommits,
  flushDocumentCommits,
  retryDocumentCommit,
  type FlushAllOutcome,
  type FlushOutcome,
  type RecoverMode,
} from './specs/documents/queue';
export type { QueueRunResult } from './specs/documents/queue';
export { commitLeftDecisions } from './specs/documents/execution-state-commit';
export {
  manualCommit,
  readUncommittedScope,
  recoverOperation,
  resolveLedgerOperation,
  type ManualCommitCommand,
  type ManualCommitCommandOptions,
  type ManualCommitCommandResult,
  type RecoverOperationResult,
  type ResolveLedgerResult,
  type UncommittedScopeEntry,
  type UncommittedScopeView,
} from './specs/documents/manual-commit';
export {
  MANUAL_COMMIT_RECOVERY_CODE,
  listManualCommitRows,
  type ManualCommitListingRow,
  type ManualCommitRecoverMode,
  type ManualCommitScope,
} from './specs/manual-commit';
export { forgetGitAnswers } from './git/ask-once';
export {
  validateSpecificationFolders,
  type SpecificationProblem,
  type SpecificationsReport,
} from './specs/validate-folders';
export { runBranchRead } from './specs/branch-read';
export { readBranchComparison, readConflictPatches } from './specs/branch-update/comparison';
export { integrationName } from './specs/integration-branch';
export {
  BranchUpdateError,
  abortBranchUpdate,
  branchUpdateAdmitsTurn,
  checkBranchUpdateResolver,
  continueBranchUpdate,
  parseSpecFlowTrailers,
  previewBranchUpdate,
  readBranchCommits,
  readBranchPreview,
  readUpdateCommits,
  readBranchUpdateOccupants,
  type BranchUpdateOccupant,
  readBranchUpdateProgress,
  readBranchUpdateStatus,
  readBranchUpdateTurn,
  readCheckoutSpecifications,
  readContinueReadiness,
  recordBranchUpdateResolver,
  recordBranchUpdateResolverAgentInLock,
  recoverBranchUpdate,
  resumeBranchUpdates,
  reviewedAsItIs,
  updateBranch,
  type BranchCommit,
  type BranchCommitPage,
  type BranchCommitRange,
  type BranchCommitRecord,
  type BranchPreview,
  type BranchRef,
  type BranchUpdateAbortReport,
  type BranchUpdateBase,
  type BranchUpdateBlocker,
  type BranchUpdateConsequence,
  type BranchUpdateErrorCode,
  type BranchUpdateFrom,
  type BranchUpdateOperationView,
  type BranchUpdatePreview,
  type BranchUpdateProgress,
  type BranchUpdateReadOptions,
  type BranchUpdateRequest,
  type BranchUpdateResult,
  type BranchUpdateStage,
  type BranchUpdateStartPoint,
  type BranchUpdateStatus,
  type ConflictEntry,
  type ConflictKind,
  type MergedChange,
  type MergedFacts,
  type ContinueReadiness,
  type ContinueRequest,
  type ResolverAgentInput,
  type ReviewedFile,
  type SkippedFile,
  readProposedWork,
  type IntegratedWork,
  type ProposedWork,
} from './specs/branch-update';
export {
  BranchRemoteError,
  fetchMergedHeads,
  fetchProjectRemote,
  moveCommitsToBranch,
  previewCommitsMove,
  previewNamedUpdate,
  pullBranch,
  pullIntegrationBranch,
  assertBranchWritable,
  assertNoSpecificationHere,
  pushBranch,
  readBranchRemoteState,
  readProjectIntegrationBranch,
  resumeCommitsMove,
  type BranchPullResult,
  type BranchPushRequest,
  type BranchPushResult,
  type BranchRemoteErrorCode,
  type BranchRemoteErrorDetails,
  type BranchRemoteState,
  type CommitsMoveObstacle,
  type CommitsMovePreview,
  type CommitsMoveRequest,
  type CommitsMoveResult,
  updateNamedBranch,
  whileNoSpecificationHere,
  type FastForward,
  type IntegrationPullResult,
  type NamedUpdatePreview,
  type NamedUpdateRequest,
  type NamedUpdateResult,
  type RepositoryRemoteState,
} from './specs/branch-remote';
export {
  readContainment,
  readProjectBranchHeads,
  readProjectRepository,
  type BranchSpecification,
  type CommitCount,
  type Containment,
  type ContainmentQuestion,
  type DetachedWork,
  type ProjectBranch,
  type ProjectBranchHeads,
  type ProjectIntegrationBranch,
  type ProjectRepository,
  type RepositoryWorktree,
} from './specs/project-repository';
export {
  changesOnlyRecords,
  namesRecords,
  listChangeRequestBranches,
  NewChangeRequestError,
  publishChangeRequestBranch,
  readChangeRequestBranch,
  readCommitsBehind,
  readChangeRequestDraft,
  readNewChangeRequest,
  readProjectHosting,
  type ChangeRequestDraft,
  type ChangeRequestPublication,
  type ChangeRequestPush,
  type NewChangeRequest,
  type ProjectHosting,
} from './specs/change-requests';
export type { GitHostingSettings } from './version-control/hosting/settings';
export type { ControlLockTakeoverResult } from './project/control-lock-takeover';
/** Windows-safe state-file primitives, for host-owned state records next to the Engine's. */
export {
  readFileWindowsSafe,
  renameWindowsSafe,
  type RenameOperations,
  type TransientRetryOptions,
} from './project/fs';
export { toArchetypeCatalogue } from './specs/archetypes';
export {
  DefinitionInstallError,
  DefinitionSeedError,
  getProjectCatalogue as loadProjectCatalogue,
  listProjectDefinitions,
  showProjectDefinition,
  validateDefinitionsFolder,
  validateProjectDefinitions,
  type DefinitionsListing,
  type DefinitionsReport,
  type ListedDefinition,
  type ShownDefinition,
  admitProjectWrite,
  assertDefinitionsCommittable,
  assertInitialDefinitionsCommittable,
  commitInstalledDefinitions,
  initialDefinitionsBranchOffer,
  INITIAL_DEFINITIONS_BRANCH,
  locateSeedDirectory,
  startInitialDefinitionsBranch,
  installProjectDefinitionFiles,
  installProjectDefinitions,
  type InstalledCommit,
  type InstallProjectResult,
  type InstallOptions,
  type InstallAction,
  type InstallItem,
  type InstallPlan,
  type InstallPlanOutcome,
  type InstallProjectOptions,
  type InstallResult,
  type ProjectCatalogue,
  type ProjectCatalogueResult,
  type ResolvedCatalogue,
  readProjectDefinitions,
  type DefinitionFile,
  type ProjectDefinitions,
} from './definitions';

// Pure document rules (no I/O). The demo Runtime builds its in-memory Specifications with them, so
// its document answers (catalogue, scaffold, ids, paths, kinds, titles, tree) match the Engine's.
export { renderTemplate, templateValues } from './specs/archetypes';
// Builds a catalogue from definitions already in memory (the demo Runtime's copy of the seeds).
export { resolveCatalogue } from './definitions';
export {
  OVERVIEW_DOCUMENT_ID,
  OVERVIEW_DOCUMENT_TYPE,
  TEXT_CONTENT_MAX_BYTES,
  allocateDocumentId,
  classifyContent,
  deriveDocumentTitle,
  deriveUnclassifiedDocumentId,
  extensionOf,
  isEditable,
  validateDocumentPath,
  validateFolderPath,
} from './specs/documents';
export {
  projectDocumentTree,
  type ObservedFile,
  type PolicyReason,
} from './specs/documents/reading';
export {
  ScaffoldValidationError,
  createSpecificationScaffold,
  documentErrorOf,
} from './specs/scaffold';

export {
  resolveCreateArchetype,
  createSpecificationFromRequest,
  resumeInterruptedCreateOperation,
  type ResumeCreateOptions,
  type CreateSpecificationRequest,
  type CreateSpecificationRequestOptions,
} from './specs/create';
export type { CreateStageObservation, CreateStageObserver } from './specs/create';

export { inspectPublicCreateOperation, type PublicCreateInspection } from './specs/create';

export {
  listPublicCreateOperations,
  readPublicCreateOperationRow,
  type PublicCreateListingRow,
  type PublicCreateListingState,
} from './specs/create';
export { createStepForStage, type PublicCreateStepId } from './specs/create';

export {
  inspectCreateOptions,
  type InspectCreateOptionsOptions,
  willCommitCreatedScaffold,
  type PublicCreateOptions,
  type CreateWorkspaceOption,
  type CreateBaseRefOption,
} from './specs/create';

// Supported operation endpoints project the Engine's durable state to stable DTOs.
export {
  CloseOperationError,
  KEEP_ONLY,
  type CloseFilesChoice,
  type CloseStanding,
  type PendingCleanup,
  type WorktreeFiles,
  type CloseRepositoryBlocker,
  type CloseCheckoutRole,
  type CloseMergeFacts,
  type IntegrationBranchCandidate,
  type IntegrationBranchFact,
  closePreviewCheckoutBlocker,
  withCheckoutQuiescence,
  advanceClosing,
  cancelClosing,
  withClosing,
  type AdvanceOptions,
  type ArchiveMergeInput,
  type ArchiveRequestInput,
  type Closing,
  type ClosingAdvance,
  type ClosingHost,
  type ClosingPort,
  type ClosingRequest,
  type Creation,
  type HostAnswer,
  type MergeBlockerKind,
  type Merging,
  type NotIntegrated,
  type NotIntegratedReason,
  type CheckoutQuiescence,
  type CheckoutQuiescenceVerdict,
  type CloseCheckout,
} from './specs/lifecycle';
export {
  closeWorktreeOperation,
  closeWorkspaceOperation,
  previewPublicWorkspaceCloseOperation,
  resumeCloseOperation,
  cancelCloseOperation,
  planPublicWorkspaceCloseOperation,
  inspectPublicWorkspaceCloseOperation,
  closeSpecificationOperation,
  inspectPublicCloseOperation,
  previewPublicCloseOperation,
  planPublicCloseOperation,
  pendingCloseOperation,
  inspectCloseWithoutGitOperation,
  resumeCloseWithoutGitOperation,
  type PlanPublicCloseOptions,
  type PublicCloseInspection,
} from './specs/operations/api';

export {
  listClosings,
  projectClosing,
  readClosings,
  readClosingsOf,
  type ClosedSpecification,
  type ClosingStep,
  type PublicBranchRequest,
  type PublicClosing,
  type SpecificationClosings,
} from './specs/operations/closing';

export {
  describeCloseRefusal,
  type CloseRefusal,
  type CloseRefusalReason,
} from './specs/operations/refusal';

// Stable, transport-neutral operation summaries. Durable journals stay diagnostic.
export { projectCreatedSpecification, type PublicCreateOperation } from './specs/create';
export {
  type PublicCloseOperation,
  type PublicCloseMerge,
  type PublicClosePlan,
  type PublicClosePreview,
  type PublicCloseSourceWorkspace,
  type PublicCloseStatus,
  type PublicWorkspaceClosePreview,
  type PublicWorkspaceCloseOperation,
} from './specs/operations/projection';

// Deterministic workflow execution (Specification and Task entry points over one core).
export * from './workflow';

// Agent definitions and the skills built from them (`nevo-specflow agents`, Settings).
export * from './agent-skills';
