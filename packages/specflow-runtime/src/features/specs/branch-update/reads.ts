import {
  readBranchCommits,
  readBranchUpdateStatus,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

type Read<T extends (engine: SpecFlowEngine, ...rest: never[]) => unknown> = T extends (
  engine: SpecFlowEngine,
  ...rest: infer Rest
) => infer Result
  ? (...rest: Rest) => Result
  : never;

/** What the Repository screen reads of a branch: its status and its commits. */
export interface BranchReads {
  readonly status: Read<typeof readBranchUpdateStatus>;
  readonly commits: Read<typeof readBranchCommits>;
}

export const engineBranchReads = (engine: SpecFlowEngine): BranchReads => ({
  status: (...input) => readBranchUpdateStatus(engine, ...input),
  commits: (...input) => readBranchCommits(engine, ...input),
});
