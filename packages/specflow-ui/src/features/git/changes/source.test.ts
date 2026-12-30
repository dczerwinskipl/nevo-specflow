import { describe, expect, it } from 'vitest';
import { sourceKey } from './source';

describe('sourceKey', () => {
  it('tells the files a source is limited to apart, however the host passes them', () => {
    const worktree = { kind: 'worktree', specId: 'spec-1' } as const;

    expect(sourceKey(worktree)).toBe('worktree:spec-1');
    expect(sourceKey({ ...worktree, paths: ['src/a.ts'] })).toBe('worktree:spec-1:src/a.ts');
    const two = sourceKey({ ...worktree, paths: ['src/a.ts', 'src/b.ts'] });
    expect(sourceKey({ ...worktree, paths: ['src/a.ts', 'src/b.ts'] })).toBe(two);
    expect(sourceKey({ ...worktree, paths: ['src/a.ts', 'src/c.ts'] })).not.toBe(two);
  });

  it('tells the uncommitted files and the conflicts of two Specifications apart', () => {
    const worktree = { kind: 'worktree' } as const;
    const conflict = { kind: 'conflict', head: 'a', tip: 'b', paths: ['src/a.ts'] } as const;

    for (const source of [worktree, conflict]) {
      expect(sourceKey({ ...source, specId: 'spec-1' })).not.toBe(
        sourceKey({ ...source, specId: 'spec-2' }),
      );
    }
  });
});
