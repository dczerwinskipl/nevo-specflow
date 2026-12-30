import { describe, expect, it } from 'vitest';

import { SessionCapabilities, SettingsCapabilities, SpecCapabilities } from '../src/index';
import { RepositoryCapabilities } from '../src/documents';
import { ProjectGitCapabilities } from '../src/specs';

describe('SpecFlow authorization contracts', () => {
  it('defines stable feature-owned resource and capability ids', () => {
    expect(SpecCapabilities.capabilities).toEqual({
      View: 'spec.view',
      Create: 'spec.create',
      Manage: 'spec.manage',
      CloseWorktree: 'spec.close-worktree',
      CloseSpecification: 'spec.close-specification',
      StartSession: 'spec.start-session',
      UpdateBranch: 'spec.update-branch',
      PushBranch: 'spec.push-branch',
      MergeChangeRequest: 'spec.merge-change-request',
    });
    expect(ProjectGitCapabilities.capabilities).toEqual({
      Integrate: 'project-git.integrate',
      CloseWorkspace: 'project-git.close-workspace',
    });
    expect(RepositoryCapabilities.capabilities).toEqual({
      View: 'repository.view',
      ViewWorktree: 'repository.view-worktree',
      Fetch: 'repository.fetch',
    });
    expect(SessionCapabilities.capabilities).toEqual({
      Create: 'session.create',
      View: 'session.view',
      Manage: 'session.manage',
      Delete: 'session.delete',
      ExecuteWrite: 'session.execute-write',
      ViewProviderLimits: 'session.view-provider-limits',
    });
    expect(SettingsCapabilities.capabilities).toEqual({
      View: 'settings.view',
      Manage: 'settings.manage',
    });
  });
});
