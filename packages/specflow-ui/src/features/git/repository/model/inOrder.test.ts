import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { message, translateMessage } from '../../../../i18n/message';
import {
  chain,
  filesOf,
  gitOf,
  previewOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  shaOf,
  statusOf,
} from '../reads.stories-support';
import { inOrder } from './inOrder';
import { modelOf, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');
const REMOTE = remoteOf();

function linesOf(
  overrides: Partial<RepositoryReads>,
  isOld = false,
  integrated?: Parameters<typeof inOrder>[1]['integrated'],
) {
  const { lines } = inOrder(modelOf(readsOf(overrides)), {
    isFetched: true,
    isOld,
    saysNothingYet: false,
    integrated,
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

  it('says that the target has all of the branch, unless files on disk still differ', () => {
    const integrated = message('git.page.branch.integrated', { target: 'main' });
    const behind = { status: statusOf(previewOf({ behind: 1 })) };

    expect(linesOf(behind, false, integrated)).toEqual([
      'Wszystko zacommitowane i wypchnięte.',
      'Wszystkie zmiany są w main.',
    ]);
    expect(linesOf({ ...behind, git: gitOf({ files: filesOf('a') }) }, false, integrated)).toEqual([
      'Wszystkie commity wypchnięte.',
    ]);
  });

  it('says apart that the target no longer has the merged work, unless something waits', () => {
    const takenBack = message('git.page.branch.takenBackAfter', {
      target: 'main',
      references: ['#80'],
      count: 2,
    });
    const said = (overrides: Partial<RepositoryReads>) => {
      const state = inOrder(modelOf(readsOf(overrides)), {
        isFetched: true,
        isOld: false,
        saysNothingYet: false,
        takenBack,
      });

      return state.takenBack && translateMessage(pl.t, state.takenBack, 'pl');
    };

    expect(said({})?.replaceAll('\u00a0', ' ')).toBe('main nie ma już zmian z #80 w 2 plikach.');
    expect(said({ git: gitOf({ files: filesOf('a') }) })).toBeUndefined();
    expect(said({ requests: requestsOf([pullOf({ headline: 'ready' })]) })).toBeUndefined();
    expect(said({ remote: remoteOf({ unpushed: chain(1) }) })).toBeUndefined();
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
