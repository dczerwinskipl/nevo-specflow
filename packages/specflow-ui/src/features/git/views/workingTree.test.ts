import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';
import { checkoutWorkingTree } from './workingTree';

const git: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  branch: 'feature/sign-in',
  revision: 'r1',
  files: [],
  incomplete: false,
  attempts: [],
  waits: { runWithAgent: false, close: false, confirm: false },
};
const file = { path: 'src/a.ts', status: 'M', kind: 'outside' } as const;

describe('checkoutWorkingTree', () => {
  it('names a merge started in Git before the files it changed', () => {
    expect(checkoutWorkingTree({ ...git, files: [file], merging: true })).toEqual({
      state: 'merge',
      count: 1,
      startedInGit: true,
    });
    expect(checkoutWorkingTree({ ...git, merging: true })?.state).toBe('merge');
    expect(checkoutWorkingTree({ ...git, files: [file] })).toEqual({ state: 'dirty', count: 1 });
    expect(checkoutWorkingTree(git)).toEqual({ state: 'clean', count: 0 });
    expect(checkoutWorkingTree(undefined)).toBeUndefined();
  });
});
