// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createAuthStore } from '../../../auth/store';
import { markState, savedMarksOf, type ReviewMark, type SavedMark } from './reviewMarks';

const ONE = '1'.repeat(64);
const TWO = '2'.repeat(64);

describe('a file that was read', () => {
  const NOW = 'now';
  const mark = (overrides: Partial<ReviewMark> = {}): ReviewMark => ({
    shown: ONE,
    content: ONE,
    fingerprint: NOW,
    ...overrides,
  });
  const held = (content?: string, isThere = true) => ({ content, isThere });

  it.each([
    ['is the same', mark(), held(ONE), 'holds'],
    ['is the same while another file changed', mark({ fingerprint: 'before' }), held(ONE), 'holds'],
    ['was written', mark(), held(TWO), 'changed'],
    ['was deleted', mark(), held(undefined, false), 'changed'],
    [
      'is deleted, as it was',
      mark({ shown: 'absent', content: undefined }),
      held(undefined, false),
      'holds',
    ],
    ['is there again', mark({ shown: 'absent', content: undefined }), held(ONE), 'changed'],
    ['was as in the last commit, and is not', mark({ shown: 'unchanged' }), held(TWO), 'changed'],
    [
      'has a content that nobody names',
      mark({ shown: 'not-shown', content: undefined }),
      held(),
      'holds',
    ],
    [
      'has none, and something of the merge changed',
      mark({ shown: 'not-shown', content: undefined, fingerprint: 'before' }),
      held(),
      'unknown',
    ],
    ['cannot be seen any more', mark(), held(), 'unknown'],
    ['is no part of the merge now', mark(), undefined, 'gone'],
  ] as const)('%s', (_what, given, file, state) => {
    expect(markState(given, file, NOW)).toBe(state);
  });
});

describe('the marks that a tab keeps', () => {
  const storeOf = (id: string) => {
    const session = {
      authenticationRequired: false,
      authenticated: false,
      user: { id, name: id },
      loginMethods: { password: { enabled: false }, oidc: [] },
    } as const;
    const never = () => Promise.reject(new Error('Not in this test'));

    return createAuthStore(
      {
        getSession: () =>
          Promise.resolve({ ...session, loginMethods: { ...session.loginMethods, oidc: [] } }),
        loginWithPassword: never,
        startOidc: never,
        logout: never,
      },
      { ...session, loginMethods: { ...session.loginMethods, oidc: [] } },
    );
  };

  const marks: readonly SavedMark[] = [
    { path: 'src/a.ts', shown: ONE, content: ONE, fingerprint: 'f' },
    { path: 'src/b.png', shown: 'absent', fingerprint: 'f', chosen: 'accepted' },
  ];
  beforeEach(() => sessionStorage.clear());

  it('are those of one merge and one person', () => {
    savedMarksOf(storeOf('anna')).save('update-1', marks);
    expect(savedMarksOf(storeOf('anna')).load('update-1')).toEqual(marks);
    expect(savedMarksOf(storeOf('anna')).load('update-2')).toEqual([]);
    expect(savedMarksOf(storeOf('jan')).load('update-1')).toEqual([]);
  });

  it('are none where the entry is not one of them', () => {
    const saved = savedMarksOf(storeOf('anna'));
    saved.save('update-1', marks);
    const [key] = Object.keys(sessionStorage);
    for (const broken of ['{', '{"path":"a"}', '[{"path":"a","shown":"x","fingerprint":"f"}]']) {
      sessionStorage.setItem(key!, broken);
      expect(saved.load('update-1')).toEqual([]);
    }

    saved.save('update-1', []);
    expect(sessionStorage).toHaveLength(0);
  });
});
