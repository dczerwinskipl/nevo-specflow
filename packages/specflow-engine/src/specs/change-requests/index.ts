/**
 * What Git and the configuration of this computer say about the project's Git host and the branches
 * that can have change requests (ADR 0046). The host process reads the host itself.
 */
export { listChangeRequestBranches, readChangeRequestBranch, readCommitsBehind } from './branches';
export { readProjectHosting, type ProjectHosting } from './hosting';
export { readChangeRequestDraft, type ChangeRequestDraft } from './draft';
export {
  hasCodeElsewhere,
  readNewChangeRequest,
  type ChangeRequestPush,
  type NewChangeRequest,
} from './new-change-request';
export {
  NewChangeRequestError,
  publishChangeRequestBranch,
  type ChangeRequestPublication,
} from './publish';
export { changesOnlyRecords, namesRecords } from './records';
