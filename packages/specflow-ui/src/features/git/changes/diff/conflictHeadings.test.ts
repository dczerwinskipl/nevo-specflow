import { describe, expect, it } from 'vitest';
import { withConflictHeadings } from './conflictHeadings';

const NAMES = { ours: 'Your branch', base: 'Merge base', theirs: 'main' };

const patchOf = (...lines: string[]) =>
  ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -10,3 +10,8 @@', ...lines].join(
    '\n',
  );

describe('withConflictHeadings', () => {
  it('names each version over it, and marks the lines by their number in the new file', () => {
    const conflict = withConflictHeadings(
      patchOf(
        ' before',
        '-gone',
        '+<<<<<<< HEAD',
        ' ours',
        '+||||||| 1a2b3c4',
        '+base',
        '+=======',
        '+theirs',
        '+>>>>>>> origin/main',
        ' after',
      ),
      NAMES,
    );

    expect(conflict?.patch.split('\n').slice(4)).toEqual([
      ' before',
      '-gone',
      '+Your branch',
      ' ours',
      '+Merge base',
      '+base',
      '+main',
      '+theirs',
      '+',
      ' after',
    ]);
    expect([...(conflict?.rows ?? [])]).toEqual([
      [11, 'heading'],
      [12, 'version'],
      [13, 'heading'],
      [14, 'version'],
      [15, 'heading'],
      [16, 'version'],
      [17, 'end'],
    ]);
  });

  it('keeps a line of seven = that belongs to a version', () => {
    const heading = '+=======';
    const conflict = withConflictHeadings(
      patchOf(
        '+<<<<<<< HEAD',
        ' Ours',
        ' =======',
        heading,
        '+Theirs',
        heading,
        '+text',
        '+>>>>>>> origin/main',
      ),
      NAMES,
    );

    expect(conflict?.patch.split('\n').slice(4)).toEqual([
      '+Your branch',
      ' Ours',
      ' =======',
      '+main',
      '+Theirs',
      '+=======',
      '+text',
      '+',
    ]);
    expect(conflict?.rows.get(15)).toBe('version');
  });

  it('leaves text that only looks like a marker, and a conflict without its end', () => {
    expect(withConflictHeadings(patchOf('+Title', '+=======', '+text'), NAMES)).toBeUndefined();
    expect(
      withConflictHeadings(patchOf('+<<<<<<< HEAD', '+a', '+=======', '+b'), NAMES),
    ).toBeUndefined();
  });
});
