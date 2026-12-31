/** The owner's Git of a Specification's checkout (ADR 0029): the Repository block and the Commit panel. */
export { RepositoryBlock } from './repository/RepositoryBlock';
export { CommitPanel } from './commit/CommitPanel';
export { CheckoutRepository } from './repository/CheckoutRepository';
/** What stands in place of an action while a Git operation in the checkout holds it. */
export { GitOperationLine, UnlessGitOperation } from './repository/UnlessGitOperation';
export { GitOperationText } from './read-model';
/** The commit of a finished agent attempt while it is not made: its texts, cause and retry. */
export {
  COMMIT_STALLED_MS,
  FailedAttemptCommit,
  PendingAttemptCommit,
  RetryAttemptCommit,
  commitReason,
  useStalled,
} from './commit/AttemptCommit';
/** The commit of the owner's Confirm or Reject that failed. */
export { uncommittedDecision } from './commit/decisionCommit';
/** The integration branch on the remote, fetched before a dialog reads it. */
export { useFreshIntegration, type IntegrationPull } from './remote/useFreshIntegration';
/** The pull request of a Specification in a list of Specifications. */
export { ListedPullRequest, useListedPullRequests } from './change-requests/ListedPullRequest';
/** The next action of finished work, up to its Close: one rule for every place that names it. */
export {
  ClosingProgress,
  NextActionButton,
  NextLine,
  NextStepButton,
  RefusedCloseAction,
  RefusedCloseStatus,
  closingAction,
  isClosingStopped,
  mainNotLevelHelp,
  useMergesThroughRequests,
  useNextAction,
  type ClosingCommands,
} from './next-action';
/** A page of the host, in a new tab. */
export { ExternalLink } from './change-requests/ExternalLink';
/** Whether the person may see the Repository of the project. */
export { useOffersRepository } from './read-model';
/** The merged pull requests of a closed Specification. */
export { useWorkRequest } from './change-requests/useWorkRequest';
export { useMergedPullRequests } from './change-requests/useMergedPullRequests';
export { MergedPullRequestLinks } from './change-requests/MergedPullRequestLinks';
/** The pull request in Now once the Tasks are finished, while the workflow has steps left. */
export { PullRequestInNow } from './change-requests/CurrentPullRequest';
/** One file's difference, from its patch. */
export { DiffPane } from './changes/diff/DiffPane';
/** The Changes viewer of a commit (#418): the viewer, its Secondary stack and their inputs. */
export { ChangesViewer, type ChangesViewerProps } from './changes/ChangesViewer';
export { changesStack, type ChangesStackParams } from './changes/changesStack';
export type { ChangesSource, CommitChangesSource } from './changes/source';
export { changesTitle, type ChangesIdentity } from './changes/identity/identity';
export { ViewChangesAction, useChangesViewerOffered } from './changes/ViewChangesAction';
