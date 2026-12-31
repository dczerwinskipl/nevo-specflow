import type {
  CommitPatchesRequest,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';
import type { BranchUpdateFrom, ConflictPatchesRequest } from '@nevo/specflow-contracts/specs';
import {
  readBranchCommits,
  readBranchComparison,
  previewNamedUpdate,
  readBranchPreview,
  readBranchRemoteState,
  readBranchWorktree,
  readCheckoutSpecifications,
  readCommitChanges,
  readCommitPatches,
  readConflictPatches,
  readRangeChanges,
  readRangePatches,
  readWorktreeChanges,
  readWorktreePatches,
  runBranchRead,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { commitsAsked } from '../../specs';
import { hiddenCommitPaths } from '../../workspaces';
import type { MergedChanges } from '../hosting/merged-changes';
import type { NamedBranch } from '../hosting/source';

/** What the Runtime reads of a branch by its name. */
export type RepositoryBranchReads = ReturnType<typeof engineRepositoryBranchReads>;

/**
 * The Engine's reads of a Specification's branch, for one by its name. Its commits are read with the
 * access of `repository.view`, which every route of them asks for.
 */
export const engineRepositoryBranchReads = (
  engine: SpecFlowEngine,
  merged: MergedChanges<NamedBranch>,
) => {
  /** An answer that would be wrong if something was merged says instead that it is not known. */
  const strictly = (ref: NamedBranch) => merged.read(ref, { fresh: false, strict: true });

  return {
    remote: (ref: NamedBranch) =>
      runBranchRead(async () =>
        readBranchRemoteState(engine, ref, { commits: true, merged: await merged.last(ref) }),
      ),
    /** The branch's own counterpart on the remote knows nothing of merges into another branch. */
    preview: (ref: NamedBranch, from: BranchUpdateFrom | undefined) =>
      runBranchRead(() =>
        from === 'upstream'
          ? readBranchPreview(engine, ref, from)
          : previewNamedUpdate(engine, ref, () => merged.read(ref, { fresh: false })),
      ),
    commits: (ref: NamedBranch, asked: ReturnType<typeof commitsAsked>) =>
      runBranchRead(async () =>
        readBranchCommits(engine, {
          ...ref,
          ...asked,
          ...(asked.range === 'outgoing' ? { merged: await merged.last(ref) } : {}),
        }),
      ),
    comparison: (ref: NamedBranch) =>
      runBranchRead(async () => readBranchComparison(engine, ref, await strictly(ref))),
    conflictPatches: (ref: NamedBranch, request: ConflictPatchesRequest) =>
      runBranchRead(async () =>
        readConflictPatches(engine, ref, await strictly(ref), request, hiddenCommitPaths),
      ),
    commitChanges: (ref: NamedBranch, sha: string) =>
      readCommitChanges(engine, undefined, ref, sha, hiddenCommitPaths, 'branch'),
    commitPatches: (ref: NamedBranch, sha: string, request: CommitPatchesRequest) =>
      readCommitPatches(engine, undefined, ref, sha, request, hiddenCommitPaths, 'branch'),
    rangeChanges: (ref: NamedBranch, base: string, head: string) =>
      readRangeChanges(engine, ref, base, head, hiddenCommitPaths, 'branch'),
    rangePatches: (ref: NamedBranch, base: string, head: string, request: CommitPatchesRequest) =>
      readRangePatches(engine, ref, base, head, request, hiddenCommitPaths, 'branch'),
    worktree: (ref: NamedBranch) => readBranchWorktree(engine, ref),
    /** Whose uncommitted work the checkout of the branch can hold, as far as SpecFlow knows. */
    specifications: (ref: NamedBranch) => readCheckoutSpecifications(engine, ref),
    worktreeChanges: (ref: NamedBranch) => readWorktreeChanges(engine, ref, hiddenCommitPaths),
    worktreePatches: (ref: NamedBranch, request: WorktreePatchesRequest) =>
      readWorktreePatches(engine, ref, request, hiddenCommitPaths),
  };
};
