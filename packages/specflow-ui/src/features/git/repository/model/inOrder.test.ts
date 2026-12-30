import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import { chain, filesOf, gitOf, readsOf, remoteOf, shaOf } from '../reads.stories-support';
import { inOrder } from './inOrder';
import { modelOf, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');
const REMOTE = remoteOf();

function linesOf(overrides: Partial<RepositoryReads>, isOld = false) {
  const { lines } = inOrder(modelOf(readsOf(overrides)), {
    isFetched: true,
    isOld,
    saysNothingYet: false,
  });

  return lines.map((line) => translateMessage(pl.t, line, 'pl'));
}

const branch = (more: Partial<NonNullable<typeof REMOTE.branch>>) => ({
  remote: { ...REMOTE, branch: { ...REMOTE.branch!, ...more } },
});
const NOTHING = { code: 0, records: 0, commits: [] };

describe('what the page says is in order', () => {
  it('says it when it knows it', () => {
    expect(linesOf({})).toEqual([
      'Wszystko zacommitowane i wypchnięte.',
      'Branch jest aktualny względem main.',
    ]);
    expect(linesOf({ git: gitOf({ files: filesOf('a') }) })[0]).toBe(
      'Wszystkie commity wypchnięte.',
    );
    expect(linesOf({ remote: { remote: null } })[0]).toBe('Wszystko zacommitowane.');
  });

  it('says nothing while the files could not be read, or are of before an operation', () => {
    expect(linesOf({ git: undefined, areFilesRead: false })).toEqual([]);
    expect(linesOf({ areFilesRead: false })).toEqual([]);
    expect(linesOf({}, true)).toEqual([]);
  });

  // A commit that another branch of the remote has is not counted as one to push.
  it.each([
    ['to-push', { state: 'to-push' as const, ahead: 3, outgoing: NOTHING }],
    ['diverged', { state: 'diverged' as const, ahead: 3, outgoing: NOTHING }],
    ['unpublished', { state: 'unpublished' as const, ahead: undefined, outgoing: NOTHING }],
  ])('does not call a branch pushed that the remote does not have: %s', (_state, more) => {
    expect(linesOf(branch(more))[0]).toBe('Wszystko zacommitowane.');
  });

  it('does not call it pushed when the remote could not be read, or was read for another commit', () => {
    expect(linesOf({ remote: undefined, isRemoteRead: false })[0]).toBe('Wszystko zacommitowane.');
    expect(linesOf({ isRemoteRead: false })[0]).toBe('Wszystko zacommitowane.');
    expect(linesOf({ git: gitOf({ head: shaOf('newer') }) })[0]).toBe('Wszystko zacommitowane.');
  });

  it('calls a branch pushed of which the remote has more', () => {
    const origin = chain(2, { head: shaOf('origin/branch') });

    expect(linesOf({ remote: remoteOf({ origin }) })[0]).toBe(
      'Wszystko zacommitowane i wypchnięte.',
    );
  });
});
