import { describe, expect, it } from 'vitest';

import type { WorkspaceRegistration } from '../../project/workspace/registry/types';
import { parseGitWorktreePolicy } from '../../version-control/worktrees/policy';
import { closeIntegration } from './close-integration';

const policy = (integration?: string) =>
  parseGitWorktreePolicy({
    git: { enabled: true, integrationTargetBranch: 'main', integration },
  });
const mainFolder = { kind: 'primary' } as WorkspaceRegistration;
const worktree = (branch?: string) =>
  ({
    kind: 'linked',
    ...(branch !== undefined ? { integrationDestination: { branch } } : {}),
  }) as WorkspaceRegistration;

describe('closeIntegration', () => {
  it.each([
    [undefined, false, 'local'],
    [undefined, true, 'pull-request'],
    ['pull-request', false, 'no-remote'],
    ['pull-request', true, 'pull-request'],
    ['local', false, 'local'],
    ['local', true, 'local'],
  ])('with the setting %s and a remote %s is %s', (setting, hasRemote, expected) => {
    expect(closeIntegration(policy(setting), worktree(), hasRemote)).toBe(expected);
    expect(closeIntegration(policy(setting), worktree('main'), hasRemote)).toBe(expected);
  });

  it('without a target branch in the project is local only for a pinned worktree', () => {
    const noTarget = parseGitWorktreePolicy({ git: { enabled: true } });
    expect(closeIntegration(noTarget, worktree('main'), true)).toBe('local');
    // Close refuses the missing target itself.
    expect(closeIntegration(noTarget, worktree(), true)).toBe('pull-request');
  });

  it.each([true, false])(
    'is local for work in the main folder and for another destination, with a remote %s',
    (hasRemote) => {
      for (const setting of [undefined, 'pull-request', 'local']) {
        expect(closeIntegration(policy(setting), mainFolder, hasRemote)).toBe('local');
        expect(closeIntegration(policy(setting), worktree('feature/other'), hasRemote)).toBe(
          'local',
        );
      }
    },
  );
});
