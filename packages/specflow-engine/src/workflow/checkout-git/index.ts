/**
 * The owner's view and commit of a Specification checkout's Git state (ADR 0029): what is
 * uncommitted, of which kind, which actions wait, and the commit of chosen files, linked to the
 * failed agent attempt whose work it completes; the changes of an agent attempt commit,
 * and those of the uncommitted files.
 */
export {
  readCheckoutChangesDigest,
  readCheckoutGitState,
  type CheckoutAgent,
  type CheckoutAttempt,
  type CheckoutFile,
  type CheckoutFileKind,
  type CheckoutGitDependencies,
  type CheckoutGitState,
  type CheckoutWaitReason,
  type CheckoutWaits,
} from './state';
export { commitCheckoutFiles, type CheckoutCommitInput, type CheckoutCommitResult } from './commit';
export {
  readCommitChanges,
  readCommitPatches,
  readCommittedFile,
  readProposedRanges,
  readRangeChanges,
  readRangePatches,
  type CommitRange,
  type CommitReadAccess,
  type HiddenCommitPaths,
} from './commit-changes';
export {
  readBranchWorktree,
  readHiddenWorktreeFiles,
  readWorktreeChanges,
  readWorktreePatches,
  type BranchWorktree,
} from './worktree-changes';
