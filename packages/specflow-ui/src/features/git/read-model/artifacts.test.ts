import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { expect, it } from 'vitest';
import { uncommittedArtifacts } from './artifacts';

it('names an artifact nobody commits, never one SpecFlow is still committing', () => {
  const file = { status: 'M', kind: 'saved' } as const;
  const state: Extract<CheckoutGitState, { git: 'on' }> = {
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: 'feature/sso',
    revision: 'r1',
    files: [
      { ...file, path: 'specs/active/sso/design.md' },
      { ...file, path: 'specs/active/sso/overview.md', locked: 'document-save-pending' },
    ],
    attempts: [],
    waits: { close: 'uncommitted-files' },
  };

  expect(uncommittedArtifacts(state, ['design.md', 'overview.md', 'other.md'])).toEqual([
    'design.md',
  ]);
});
