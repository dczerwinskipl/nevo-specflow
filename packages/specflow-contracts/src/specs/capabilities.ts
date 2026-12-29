import { defineResource } from '@nevo/authorization';

export const SpecCapabilities = defineResource({
  name: 'spec',
  actions: {
    View: 'view',
    Create: 'create',
    Manage: 'manage',
    CloseWorktree: 'close-worktree',
    CloseSpecification: 'close-specification',
    /** Associate a new Session with this Specification; implies no Session capability. */
    StartSession: 'start-session',
    /** Update the Specification's branch from its integration branch, resolve, continue, abort. */
    UpdateBranch: 'update-branch',
    /** Push the Specification's branch to the project's Git remote: publishing cannot be undone. */
    PushBranch: 'push-branch',
    /** Merge a pull request of the branch on the Git host: it changes the integration branch for all. */
    MergeChangeRequest: 'merge-change-request',
  },
});
