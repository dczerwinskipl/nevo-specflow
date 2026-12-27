import {
  readBranchCommits,
  readBranchUpdateStatus,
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

/** What the Repository screen reads of a branch: its status and its commits. */
export interface BranchReads {
  readonly status: Read<typeof readBranchUpdateStatus>;
  readonly commits: Read<typeof readBranchCommits>;
}

export const engineBranchReads = (engine: SpecFlowEngine): BranchReads => ({
  status: (...input) => readBranchUpdateStatus(engine, ...input),
  commits: (...input) => readBranchCommits(engine, ...input),
});
