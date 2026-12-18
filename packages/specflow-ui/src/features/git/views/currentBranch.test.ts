import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';
import { operationOf, previewOf } from '../branch-update/BranchUpdate.stories-support';
import { liveCurrentBranch } from './currentBranch';

const git = (branch: string): Extract<CheckoutGitState, { git: 'on' }> => ({
  git: 'on',
  branch,
  revision: 'r1',
  files: [],
  incomplete: false,
  attempts: [],
  waits: { runWithAgent: false, close: false, confirm: false },
});

describe('liveCurrentBranch', () => {
  it('shows the live Git branch, not the branch an open update pinned when it started', () => {
    const status = {
      kind: 'operation' as const,
      canUpdate: true,
      canCompare: true,
      operation: operationOf({ branch: 'spec/pinned-at-start' }),
    };

    expect(liveCurrentBranch(status, git('spec/checked-out-now'))).toBe('spec/checked-out-now');
    // No live read yet: nothing, never the journal's branch.
    expect(liveCurrentBranch(status, undefined)).toBeUndefined();
  });

  it('takes the preview, read now, else the checkout Git state', () => {
    const preview = {
      kind: 'preview' as const,
      canUpdate: true,
      canCompare: true,
      preview: previewOf({ branch: 'spec/live' }),
    };

    expect(liveCurrentBranch(preview, git('spec/live'))).toBe('spec/live');
    expect(liveCurrentBranch(undefined, git('main'))).toBe('main');
    expect(liveCurrentBranch(undefined, undefined)).toBeUndefined();
  });
});
