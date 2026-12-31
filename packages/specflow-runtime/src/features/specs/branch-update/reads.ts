import type {
  BranchCommitsQuery,
  BranchComparison,
  ConflictPatches,
  ConflictPatchesRequest,
} from '@nevo/specflow-contracts/specs';
import {
  readBranchCommits,
  readBranchComparison,
  readBranchUpdateProgress,
  readBranchUpdateStatus,
  readConflictPatches,
  runBranchRead,
  type BranchCommitPage,
  type MergedChange,
  type MergedFacts,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { hiddenCommitPaths } from '../../workspaces';

type Read<T extends (engine: SpecFlowEngine, ...rest: never[]) => unknown> = T extends (
  engine: SpecFlowEngine,
  ...rest: infer Rest
) => infer Result
  ? (...rest: Rest) => Result
  : never;

/**
 * What the host says was merged from a Specification's branch; `fresh`: asked now, for the update
 * itself; `strict`: `unknown` also when the project has a remote whose host cannot be read. Never
 * rejects.
 */
export type MergedChangesOf = (
  specId: string,
  options?: { readonly fresh?: boolean; readonly strict?: boolean },
) => Promise<MergedFacts>;

/** As {@link MergedChangesOf} said last, at once: for what is only shown. Never rejects. */
export type LastMergedChangesOf = (specId: string) => Promise<readonly MergedChange[]>;

type SpecificationCommits = Extract<
  Parameters<typeof readBranchCommits>[1],
  { readonly specId: string }
>;

/** What the Repository screen reads of a branch: its status, one update's stage and its commits. */
export interface BranchReads {
  readonly status: Read<typeof readBranchUpdateStatus>;
  readonly progress: Read<typeof readBranchUpdateProgress>;
  readonly commits: (input: SpecificationCommits) => Promise<BranchCommitPage>;
  readonly comparison: (specId: string, merged: MergedFacts) => Promise<BranchComparison>;
  readonly conflictPatches: (
    specId: string,
    merged: MergedFacts,
    request: ConflictPatchesRequest,
  ) => Promise<ConflictPatches>;
}

/** What a request for a list of commits asks of the Engine, of whichever branch. */
export const commitsAsked = ({ range, q, limit, cursor }: BranchCommitsQuery) => ({
  range,
  ...(q !== undefined ? { search: q } : {}),
  ...(limit !== undefined ? { limit: Number(limit) } : {}),
  ...(cursor !== undefined ? { cursor } : {}),
});

export const engineBranchReads = (engine: SpecFlowEngine): BranchReads => ({
  status: (...input) => runBranchRead(() => readBranchUpdateStatus(engine, ...input)),
  progress: (...input) => readBranchUpdateProgress(engine, ...input),
  commits: (...input) => runBranchRead(() => readBranchCommits(engine, ...input)),
  comparison: (...input) => runBranchRead(() => readBranchComparison(engine, ...input)),
  conflictPatches: (...input) =>
    runBranchRead(() => readConflictPatches(engine, ...input, hiddenCommitPaths)),
});
