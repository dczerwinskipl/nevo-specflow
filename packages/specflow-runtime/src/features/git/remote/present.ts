import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type { BranchRemoteState, RepositoryRemoteState } from '@nevo/specflow-engine';

import type { RequestAuthorization } from '../../auth';
import { ProjectGitCapabilities } from '../../specs';

/** What Git printed can name paths of the workstation: only who may fetch reads it. */
export function withoutFailureDetail<T extends RepositoryRemoteState>(state: T) {
  return state.remote === null || state.fetch?.failure === undefined
    ? state
    : { ...state, fetch: { ...state.fetch, failure: { kind: state.fetch.failure.kind } } };
}

/**
 * A branch's state with what this caller may do, and without what they may not read. `ofBranch`: what
 * they may do with the branch itself; the rest is asked at the project, never at a narrower scope.
 */
export function presentRemote(
  authz: RequestAuthorization,
  projectId: string | undefined,
  state: BranchRemoteState,
  ofBranch: { readonly push: boolean; readonly pull: boolean },
) {
  if (state.remote === null) {
    return state;
  }

  const scope = { projectId: projectId ?? '' };
  const fetch =
    projectId !== undefined &&
    authz.can({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.Fetch,
      scope,
    });

  return {
    ...(fetch ? state : withoutFailureDetail(state)),
    can: {
      fetch,
      ...ofBranch,
      pullIntegration:
        state.integration?.pinned !== true &&
        projectId !== undefined &&
        authz.can({
          resource: ProjectGitCapabilities,
          capability: ProjectGitCapabilities.capabilities.Integrate,
          scope,
        }),
    },
  };
}
