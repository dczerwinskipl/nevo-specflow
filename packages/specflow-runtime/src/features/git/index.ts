export { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
export { createDemoGit } from './demo/sources';
export { createGitFeature, type GitFeatureDependencies } from './feature';
export { closingHost, localClosingPort } from './hosting/closing-host';
export { createMergedChanges, type MergedChanges } from './hosting/merged-changes';
export { createEngineChangeRequestSource } from './hosting/source';
export type { ProgramRunner } from './hosting/credentials';
export { readHostingFacts, type HostingFacts } from './hosting/settings';
export type { CheckoutGitSource } from './source';
