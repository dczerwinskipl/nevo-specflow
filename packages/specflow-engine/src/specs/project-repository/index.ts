/** The Repository of the project: all its branches, whoever made them. Reads only. */
export type { CommitCount } from './commit-graph';
export {
  readContainment,
  readProjectBranchHeads,
  type Containment,
  type ContainmentQuestion,
  type ProjectBranchHeads,
} from './containment';
export {
  readProjectRepository,
  REPOSITORY_BRANCHES_MAX,
  type DetachedWork,
  type ProjectBranch,
  type ProjectIntegrationBranch,
  type ProjectRepository,
} from './read';
export type { BranchSpecification } from './specifications';
export type { RepositoryWorktree } from './worktrees';
