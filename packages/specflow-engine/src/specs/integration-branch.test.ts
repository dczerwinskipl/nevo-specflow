import { describe, expect, it, vi } from 'vitest';

import { refCommit } from '../version-control/git/ref-commit';
import { findRemoteBranch } from '../version-control/remote/branches';
import type { GitWorktreePolicy } from '../version-control/worktrees/policy';
import { resolveIntegrationBranch } from './integration-branch';

vi.mock('../version-control/remote/branches', () => ({ findRemoteBranch: vi.fn() }));
vi.mock('../version-control/git/ref-commit', () => ({ refCommit: vi.fn() }));

const policy = { integrationTargetBranch: 'main' } as GitWorktreePolicy;

describe('resolveIntegrationBranch', () => {
  it("uses the remote for the project's branch only, not for another Specification's", async () => {
    vi.mocked(findRemoteBranch).mockImplementation((_root, branch) =>
      Promise.resolve({ remote: 'origin', ref: `refs/remotes/origin/${branch}`, commit: 'theirs' }),
    );
    vi.mocked(refCommit).mockResolvedValue('ours');
    const resolve = (branch: string) =>
      resolveIntegrationBranch('/root', { branch, source: 'pinned' }, policy);

    expect(await resolve('main')).toMatchObject({ remote: 'origin', commit: 'theirs' });
    expect(await resolve('feature/a')).toEqual({
      branch: 'feature/a',
      source: 'pinned',
      commit: 'ours',
    });
  });
});
