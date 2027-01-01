export {
  createSpecsFeature,
  type CreateSpecsFeatureOptions,
  type SpecsFeatureDependencies,
} from './feature';

export {
  defaultSpecsFeatureConfig,
  parseSpecsFeatureConfig,
  type SpecsFeatureConfig,
} from './configuration';

export { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
export { specScope, type ProjectIdSource } from './scope';
export { canViewWorktree, requireViewWorktree } from './worktree-access';
export { authorizeCheckout } from './branch-update/authorize-checkout';
export { answerOfBranch, BRANCH_ERRORS } from './branch-update/answer';
export { branchUpdateRefusal } from './branch-update/errors';
export { commitsAsked } from './branch-update/reads';
export type { FirstStepStarter } from './create/first-step';
export { readRecordFile, writeRecordFile } from './create/record-file';
export { composeWorkspaceActivity } from './workspace/activity';
export { OVERVIEW_SUMMARY_PREFIX_BYTES, summarizeOverview } from './workspace/overview-summary';
export { releaseAfterQuiescence } from './close/release-workspace';

export type { CurrentSpecRecord } from './overview/repository/model';
export { createDemoSpecsRepositories, type DemoSpecsRepositoriesDeps } from './demo/repositories';
export { createDemoSpecs, type DemoSpecs } from './demo/operations';
export { registerDemoSpecRoutes } from './demo/endpoints';
export { createDemoBranchReads } from './demo/branch';
export type { DemoCommit, DemoFile } from './demo/branch-contents';
export {
  demoBranch,
  demoBranchOf,
  demoCommitId,
  shownDemoCommits,
  type DemoBranch,
  type DemoFileChange,
} from './demo/branch-history';
export { demoSpecCheckout, type DemoSpecCheckout } from './demo/checkout';
export { seededSpecWorkspace } from './demo/seed';
export { createDemoWorkspaceList } from './demo/workspace-list';
