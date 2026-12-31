import { fetchView, localView, type FetchView } from './fetchView';
import { useFetchFromRemote, useRemoteState } from './queries';
import type { RemoteState } from './remoteView';
import type { LocalIntegration } from './useRemoteActions';
import type { BranchRef } from '../read-model';

/** What a page that only reads a branch does with the remote: it fetches when it opens and on focus. */
export function useBranchFetch(ref: BranchRef):
  | {
      readonly state: RemoteState;
      readonly fetch: FetchView;
      readonly local: LocalIntegration | undefined;
    }
  | undefined {
  const state = useRemoteState(ref);
  const remote = useFetchFromRemote(ref, state, { paused: false, onFetched: () => undefined });
  if (state === undefined) {
    return undefined;
  }

  const local = localView(state);

  return {
    state,
    fetch: fetchView(state, remote),
    local: local && {
      branch: local.branch,
      behind: local.behind,
      hasOwn: local.hasOwn,
      isPulling: false,
    },
  };
}
