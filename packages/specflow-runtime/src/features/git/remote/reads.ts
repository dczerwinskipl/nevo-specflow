import type { RepositoryFetchRequest } from '@nevo/specflow-contracts/specs';
import {
  fetchProjectRemote,
  readBranchRemoteState,
  runBranchRead,
  type BranchRemoteState,
  type MergedChange,
  type RepositoryRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/** What is asked of the project's remote without sending anything to it. */
export interface RemoteReads {
  /** `commits`: whether to list the commits of each side, for who may read them. */
  state(specId: string, options: { readonly commits: boolean }): Promise<BranchRemoteState>;
  fetch(request: RepositoryFetchRequest): Promise<RepositoryRemoteState>;
}

export const engineRemoteReads = (
  engine: SpecFlowEngine,
  mergedOf: (specId: string) => Promise<readonly MergedChange[]>,
): RemoteReads => ({
  state: (specId, { commits }) =>
    runBranchRead(async () =>
      readBranchRemoteState(engine, specId, { commits, merged: await mergedOf(specId) }),
    ),
  fetch: (request) => fetchProjectRemote(engine, request),
});
