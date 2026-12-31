/** The project's Git remote (ADR 0044): fetch, push, pull, and a branch against the remote. */
export {
  BranchRemoteError,
  type BranchRemoteErrorCode,
  type BranchRemoteErrorDetails,
} from './errors';
export {
  moveCommitsToBranch,
  previewCommitsMove,
  resumeCommitsMove,
  type CommitsMoveObstacle,
  type CommitsMovePreview,
  type CommitsMoveRequest,
  type CommitsMoveResult,
} from './commits-move';
export { fetchProjectRemote, type RemoteFetchView, type RepositoryRemoteState } from './fetch';
export {
  levelMain,
  type LevelMove,
  type LevelObstacle,
  type LevelRequest,
  type LevelResult,
} from './level';
export { fetchMergedHeads } from './merged-heads';
export {
  assertBranchWritable,
  assertNoSpecificationHere,
  isOffLimits,
  whileNoSpecificationHere,
} from './named-branch';
export {
  pullBranch,
  pullIntegrationBranch,
  readProjectIntegrationBranch,
  type BranchPullRequest,
  type BranchPullResult,
  type FastForward,
  type IntegrationPullRequest,
  type IntegrationPullResult,
} from './pull';
export { pushBranch, type BranchPushRequest, type BranchPushResult } from './push';
export {
  previewNamedUpdate,
  updateNamedBranch,
  type NamedUpdatePreview,
  type NamedUpdateRequest,
  type NamedUpdateResult,
} from './update';
export {
  readBranchRemoteState,
  readTargetRemoteState,
  type BranchRemoteReadOptions,
  type BranchRemoteRelation,
  type BranchRemoteState,
  type IntegrationAgainstRemote,
  type PublishedBranch,
} from './state';
