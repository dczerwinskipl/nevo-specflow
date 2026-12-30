import { describe, expect, it } from 'vitest';
import { readinessOf } from './BranchUpdate.stories-support';
import { changedSince, filesOfReadiness, isSameFiles } from './reviewedFiles';

const ONE = '1'.repeat(64);
const TWO = '2'.repeat(64);

/** The reviewed files of a merge with one conflict and one file taken in. */
const files = (conflict: { content?: string; present?: boolean }, included?: string) => {
  const readiness = readinessOf([{ path: 'src/a.ts', kind: 'content' }], 'all');

  return filesOfReadiness({
    conflicts: readiness.conflicts.map(({ content: _content, ...state }) => ({
      ...state,
      ...conflict,
    })),
    outsideChanges: [],
    included:
      included === undefined ? [] : [{ path: 'src/b.ts', change: 'modified', content: included }],
  });
};

describe('the files that changed since the review', () => {
  it.each([
    ['none', files({ content: ONE }), files({ content: ONE }), []],
    ['another content', files({ content: ONE }), files({ content: TWO }), ['src/a.ts']],
    ['deleted since', files({ content: ONE }), files({ present: false }), ['src/a.ts']],
    ['a file taken in since', files({}), files({}, ONE), ['src/b.ts']],
    ['a file taken in, changed', files({}, ONE), files({}, TWO), ['src/b.ts']],
  ])('%s', (_what, before, now, changed) => {
    expect(changedSince(before, now)).toEqual(changed);
  });

  // A hidden file, one behind a linked folder, or without the right to see it.
  it('does not take a content that nobody names for a change or for a deletion', () => {
    expect(changedSince(files({ content: ONE }), files({}))).toEqual([]);
    expect(changedSince(files({}), files({ content: ONE }))).toEqual([]);
  });
});

describe('two readings of one merge', () => {
  it.each([
    ['the same', files({ content: ONE }, ONE), files({ content: ONE }, ONE), true],
    ['another content', files({ content: ONE }), files({ content: TWO }), false],
    ['another content of a file taken in', files({}, ONE), files({}, TWO), false],
    ['a content only one names', files({ content: ONE }), files({}), false],
    ['deleted between them', files({}), files({ present: false }), false],
    ['a file only one names', files({}, ONE), files({}), false],
  ])('%s', (_what, one, other, isSame) => {
    expect(isSameFiles(one, other)).toBe(isSame);
    expect(isSameFiles(other, one)).toBe(isSame);
  });
});
