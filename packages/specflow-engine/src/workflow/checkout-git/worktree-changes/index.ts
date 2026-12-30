/**
 * The uncommitted files of a Specification's checkout compared with its last commit, read for the
 * owner (ADR 0039): their manifest, and the unified patches of a batch of them. Who may read them is
 * decided by the caller. Reads only.
 */
import type {
  WorktreeChanges,
  WorktreePatches,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';

import type { SpecFlowEngine } from '../../../application';
import type { HiddenCommitPaths } from '../commit-changes';
import { assertPatchesRequest } from '../commit-changes/request';
import { openCheckout, readingRepository } from '../repository-read';
import { readWorktreeManifest } from './manifest';
import { readWorktreeFilePatches } from './patches';

export { readHiddenWorktreeFiles } from './hidden';

/**
 * Every uncommitted file of the checkout of the Specification `specId` (`WorktreeChanges`), however
 * many there are. Errors: `SPEC_NOT_FOUND`, `SPEC_SOURCE_UNAVAILABLE`. A file `hidden` names on
 * either path is listed `hidden`.
 */
export async function readWorktreeChanges(
  engine: SpecFlowEngine,
  specId: string,
  hidden: HiddenCommitPaths,
): Promise<WorktreeChanges> {
  const { found } = await openCheckout(engine, specId);
  const root = found.workspaceRoot;
  const manifest = found.specification.relativeManifestPath;

  return readingRepository(async () =>
    readWorktreeManifest(root, manifest.slice(0, manifest.lastIndexOf('/')), await hidden(root)),
  );
}

/**
 * The patches of a batch of uncommitted files of the checkout of the Specification `specId`
 * (`WorktreePatches`). The errors of {@link readWorktreeChanges}; `DOCUMENT_OPERATION_INVALID` for a
 * request outside its rules (those of a commit's patches), and `COMMIT_READ_STALE` when the last
 * commit or the diff settings are no longer the manifest's.
 */
export async function readWorktreePatches(
  engine: SpecFlowEngine,
  specId: string,
  request: WorktreePatchesRequest,
  hidden: HiddenCommitPaths,
): Promise<WorktreePatches> {
  assertPatchesRequest(request);
  const { found } = await openCheckout(engine, specId);
  const root = found.workspaceRoot;

  return readingRepository(async () => readWorktreeFilePatches(root, request, await hidden(root)));
}
