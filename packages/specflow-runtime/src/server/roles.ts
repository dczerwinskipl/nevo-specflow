import type { CapabilityId } from '@nevo/authorization';

import type { SpecFlowRoleId } from '../features/auth';
import { DocsCapabilities } from '../features/docs';
import { RepositoryCapabilities } from '../features/git';
import { SessionCapabilities } from '../features/sessions';
import { SettingsCapabilities } from '../features/settings';
import { SpecCapabilities, ProjectGitCapabilities } from '../features/specs';
import { WorkspaceCapabilities } from '../features/workspaces';

/**
 * The built-in product role policy. Capabilities stay granular: none implies another, so a role is
 * only the set it lists. `spec.start-session` associates a new Session with a Specification and
 * implies no Session capability. `repository.view` (any commit of a Specification's branch, ADR
 * 0039), `repository.view-worktree` (what uncommitted files hold) and `repository.fetch` are the
 * developer's and the admin's, never the viewer's.
 */
export function specFlowRoleCapabilities(): Readonly<
  Record<SpecFlowRoleId, readonly CapabilityId[]>
> {
  const viewer = [
    SpecCapabilities.capabilities.View,
    SessionCapabilities.capabilities.View,
    DocsCapabilities.capabilities.View,
    WorkspaceCapabilities.capabilities.View,
  ] as const;

  const developer = [
    ...viewer,
    SpecCapabilities.capabilities.Create,
    SpecCapabilities.capabilities.Manage,
    SpecCapabilities.capabilities.CloseWorktree,
    SpecCapabilities.capabilities.CloseSpecification,
    SpecCapabilities.capabilities.StartSession,
    SpecCapabilities.capabilities.UpdateBranch,
    SpecCapabilities.capabilities.PushBranch,
    SpecCapabilities.capabilities.MergeChangeRequest,
    SessionCapabilities.capabilities.Create,
    SessionCapabilities.capabilities.Manage,
    SessionCapabilities.capabilities.Delete,
    SessionCapabilities.capabilities.ExecuteWrite,
    RepositoryCapabilities.capabilities.View,
    RepositoryCapabilities.capabilities.ViewWorktree,
    RepositoryCapabilities.capabilities.Fetch,
  ] as const;

  return {
    viewer,
    developer,
    admin: [
      ...developer,
      SessionCapabilities.capabilities.ViewProviderLimits,
      SettingsCapabilities.capabilities.View,
      SettingsCapabilities.capabilities.Manage,
      ProjectGitCapabilities.capabilities.Integrate,
      ProjectGitCapabilities.capabilities.CloseWorkspace,
    ],
  };
}
