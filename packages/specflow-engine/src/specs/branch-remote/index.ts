/** The project's Git remote (ADR 0044): fetch, and a Specification's branch against it. */
export { fetchProjectRemote, type RemoteFetchView, type RepositoryRemoteState } from './fetch';
export {
  readBranchRemoteState,
  type BranchRemoteReadOptions,
  type BranchRemoteRelation,
  type BranchRemoteState,
  type IntegrationAgainstRemote,
  type PublishedBranch,
} from './state';
