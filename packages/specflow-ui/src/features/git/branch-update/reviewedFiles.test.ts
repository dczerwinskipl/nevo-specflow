import { describe, expect, it } from 'vitest';
import { readinessOf } from './BranchUpdate.stories-support';
import { filesOfReadiness, isSameFiles, shownOf } from './reviewedFiles';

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
      included === undefined
        ? []
        : [{ path: 'src/b.ts', change: 'modified', present: true, content: included }],
  });
};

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

describe('what the page showed of a file', () => {
  const listed = (content?: string) => new Map([['src/a.ts', content]]);

  it.each([
    ['is the content of its list', { content: ONE }, listed(ONE), ONE],
    ['is never the content of the merge', { content: TWO }, listed(ONE), ONE],
    ['is that it was deleted', { isThere: false }, listed(), 'absent'],
    // `git rm --cached`: the file is still on disk, so the list has a content for it.
    ['is that the merge deletes it', { isThere: false }, listed(ONE), 'absent'],
    ['is no change, when the list does not name it', { content: ONE }, new Map(), 'unchanged'],
    ['is nothing, when nobody names its content', {}, listed(), 'not-shown'],
    ['is nothing without the right to read it', {}, 'unreadable', 'not-shown'],
    [
      'is nothing to confirm, when the list could not open it',
      { content: ONE },
      listed(),
      undefined,
    ],
  ] as const)('%s', (_what, file, list, shown) => {
    expect(shownOf('src/a.ts', { content: undefined, isThere: true, ...file }, list)).toBe(shown);
  });
});
