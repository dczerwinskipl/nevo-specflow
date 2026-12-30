import { describe, expect, it } from 'vitest';
import { sourceKey } from './source';

describe('sourceKey', () => {
  it('tells the files a source is limited to apart, however the host passes them', () => {
    const worktree = { kind: 'worktree', specId: 'spec-1' } as const;

    expect(sourceKey(worktree)).toBe('worktree:current');
    expect(sourceKey({ ...worktree, paths: ['src/a.ts'] })).toBe('worktree:current:src/a.ts');
    const two = sourceKey({ ...worktree, paths: ['src/a.ts', 'src/b.ts'] });
    expect(sourceKey({ ...worktree, paths: ['src/a.ts', 'src/b.ts'] })).toBe(two);
    expect(sourceKey({ ...worktree, paths: ['src/a.ts', 'src/c.ts'] })).not.toBe(two);
  });
});
