import {
  readBranchCommits,
  readBranchUpdateProgress,
  readBranchUpdateStatus,
  runBranchRead,
  type MergedChange,
  type MergedFacts,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

type Read<T extends (engine: SpecFlowEngine, ...rest: never[]) => unknown> = T extends (
  engine: SpecFlowEngine,
  ...rest: infer Rest
) => infer Result
  ? (...rest: Rest) => Result
  : never;

/**
 * What the host says was merged from a Specification's branch; `fresh`: asked now, for the update
 * itself. Never rejects.
 */
export type MergedChangesOf = (
  specId: string,
  options?: { readonly fresh?: boolean },
) => Promise<MergedFacts>;

/** As {@link MergedChangesOf} said last, at once: for what is only shown. Never rejects. */
export type LastMergedChangesOf = (specId: string) => Promise<readonly MergedChange[]>;

/** What the Repository screen reads of a branch: its status, one update's stage and its commits. */
export interface BranchReads {
  readonly status: Read<typeof readBranchUpdateStatus>;
  readonly progress: Read<typeof readBranchUpdateProgress>;
  readonly commits: Read<typeof readBranchCommits>;
}

export const engineBranchReads = (engine: SpecFlowEngine): BranchReads => ({
  status: (...input) => runBranchRead(() => readBranchUpdateStatus(engine, ...input)),
  progress: (...input) => readBranchUpdateProgress(engine, ...input),
  commits: (...input) => runBranchRead(() => readBranchCommits(engine, ...input)),
});
