import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { openOf, operationOf, readinessOf } from '../../branch-update/BranchUpdate.stories-support';
import { TAKEN_BACK, type Selection } from '../address';
import {
  BASE,
  HEAD,
  SPEC,
  TIP,
  chain,
  comparisonOf,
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
import { modelOf, type RepositoryReads } from './model';
import {
  selectionOf,
  shownFor,
  withoutFileList,
  type SelectionReads,
  type Shown,
} from './selection';

const READ: SelectionReads = {
  unread: new Set(),
  texts: { unpushed: 'Unpushed', origin: 'On origin', commitDetail: ({ author }) => author.name },
};

const select = (
  asked: Selection,
  overrides: Partial<RepositoryReads> = {},
  unread: SelectionReads['unread'] = new Set(),
) => selectionOf(asked, modelOf(readsOf(overrides)), unread);

function show(
  asked: Selection,
  overrides: Partial<RepositoryReads> = {},
  more: Partial<SelectionReads> = {},
) {
  const model = modelOf(readsOf(overrides));
  const reads = { ...READ, ...more };

  return shownFor(selectionOf(asked, model, reads.unread), model, reads);
}

const sourceOf = (shown: Shown) => (shown.kind === 'changes' ? shown.params.source : undefined);

const dirty = { git: gitOf({ files: filesOf('src/a.ts', 'src/b.ts') }) };
const toPush = { remote: remoteOf({ unpushed: chain(3) }) };

describe('without the right to see changes', () => {
  const status = { ...statusOf(previewOf({ behind: 3 })), canCompare: false };
  const pulls = { requests: requestsOf([pullOf()]) };

  it('opens with the commits, which are their names alone', () => {
    expect(select({}, { ...dirty, ...pulls, status })).toEqual({ show: 'history' });
    expect(select({ list: 'incoming' }, { status })).toEqual({ show: 'history', list: 'incoming' });
    expect(show({}, { status })).toEqual({ kind: 'history' });
  });

  it('asks for no changes, whatever an address names', () => {
    for (const asked of [
      { show: 'uncommitted', item: 'src/a.ts' },
      { show: 'commit', item: HEAD },
      { show: 'pull', item: '80' },
      { show: 'branch' },
      { show: 'incoming' },
    ] as const) {
      expect(show(asked, { ...dirty, ...pulls, status })).toEqual({
        kind: 'no-right',
        what: 'repository',
      });
    }
  });
});

describe('without the right to read uncommitted files', () => {
  const closed = {
    git: gitOf({ files: filesOf('src/a.ts', 'src/b.ts'), canViewWorktree: false }),
  };

  it('opens with the next thing that can be read', () => {
    expect(select({}, { ...closed, ...toPush })).toEqual({ show: 'unpushed' });
    expect(select({}, { ...closed, requests: requestsOf([pullOf()]) })).toMatchObject({
      show: 'pull',
    });
  });

  it('says why a file does not open, and opens commits as before', () => {
    expect(show({ show: 'uncommitted', item: 'src/a.ts' }, closed)).toEqual({
      kind: 'no-right',
      what: 'worktree',
    });
    expect(show({ show: 'unpushed' }, { ...closed, ...toPush }).kind).toBe('changes');
  });
});

describe('a read that failed', () => {
  const unread = (what: string) => ({ kind: 'unread', what });

  it('is not a file, a commit or a pull request that is gone', () => {
    const files = { git: undefined, areFilesRead: false };
    const pulls = { requests: undefined, arePullsRead: false };

    expect(show({ show: 'uncommitted' }, files)).toEqual(unread('files'));
    expect(show({ show: 'uncommitted', item: 'src/a.ts' }, files)).toEqual(unread('files'));
    expect(show({ show: 'pull', item: '80' }, pulls)).toEqual(unread('pull'));
    expect(show({ show: 'commit', item: 'f'.repeat(40) }, {}, { commit: 'failed' })).toEqual(
      unread('commit'),
    );
    expect(
      show({ show: 'unpushed' }, { remote: remoteOf({ unpushed: chain(30) }) }, { base: 'failed' }),
    ).toEqual(unread('changes'));
  });

  it('hides nothing that was read before it', () => {
    const failed = { ...dirty, areFilesRead: false };

    expect(show({ show: 'uncommitted', item: 'src/a.ts' }, failed)).toMatchObject({
      kind: 'changes',
    });
  });
});

describe('what the page opens with', () => {
  it('is what needs a decision first', () => {
    const origin = chain(2, { head: shaOf('review') });
    const behind = {
      status: statusOf(previewOf({ behind: 3 })),
      comparison: comparisonOf({ conflicts: { state: 'exact', paths: ['src/a.ts'], total: 1 } }),
    };

    expect(select({}, { ...dirty, ...toPush })).toEqual({ show: 'uncommitted', item: 'src/a.ts' });
    expect(select({}, { remote: remoteOf({ unpushed: chain(3), origin }) })).toEqual({
      show: 'origin',
    });
    expect(select({}, { ...toPush, ...behind })).toEqual({ show: 'unpushed' });
    expect(select({}, { remote: remoteOf({ unpushed: chain(1) }) })).toEqual({
      show: 'commit',
      item: HEAD,
    });
    expect(select({}, behind)).toEqual({ show: 'conflict', item: 'src/a.ts' });
    // What main has new does not open by itself: it is not about this branch.
    expect(select({}, { status: statusOf(previewOf({ behind: 3 })) })).toEqual({ show: 'branch' });
    expect(select({}, { requests: requestsOf([pullOf()]) })).toEqual({ show: 'pull', item: '80' });
    expect(select({})).toEqual({ show: 'branch' });
  });

  it('is the open pull request before anything that waits on the branch, but not before a merge', () => {
    const requests = requestsOf([pullOf()]);
    const pull = { show: 'pull', item: '80' };
    const origin = chain(2, { head: shaOf('review') });

    expect(select({}, { ...dirty, ...toPush, requests })).toEqual(pull);
    expect(select({}, { remote: remoteOf({ unpushed: chain(3), origin }), requests })).toEqual(
      pull,
    );
    expect(select({}, { ...dirty, requests, status: openOf(operationOf()) })).toMatchObject({
      show: 'conflict',
    });
    // The commits of it are not here, or it is not open any more.
    for (const other of [{ range: undefined }, { state: 'merged' as const }]) {
      expect(select({}, { ...dirty, requests: requestsOf([pullOf(other)]) })).toMatchObject({
        show: 'uncommitted',
      });
    }

    // What an address names stays.
    expect(select({ show: 'uncommitted' }, { ...dirty, requests })).toEqual({
      show: 'uncommitted',
    });
  });

  it('is the last pull request once everything was merged, also when some was removed since', () => {
    const merged = { requests: requestsOf([pullOf({ state: 'merged' })]) };
    const integrated = comparisonOf({ integration: { state: 'integrated' } });
    const takenBack = comparisonOf({
      integration: {
        state: 'changes',
        base: BASE,
        paths: ['a'],
        total: 1,
        takenBack: { references: [], base: BASE, paths: ['a'], total: 1 },
      },
    });

    expect(select({}, { ...merged, comparison: integrated })).toMatchObject({ show: 'pull' });
    expect(select({}, { ...merged, comparison: takenBack })).toMatchObject({ show: 'pull' });
    expect(select({}, { comparison: takenBack })).toEqual({ show: 'history' });
    // The files that were removed open only from their own row.
    expect(select({}, merged, new Set(['comparison']))).toBe('loading');
    expect(show({ show: 'branch' }, { comparison: takenBack })).toMatchObject({ kind: 'gone' });
  });

  it('waits only for the reads that can change it', () => {
    expect(select({}, dirty, new Set(['comparison']))).toMatchObject({ show: 'uncommitted' });
    // Local files would give way to the pull request as soon as it is read.
    expect(select({}, dirty, new Set(['pulls']))).toBe('loading');
    expect(select({}, {}, new Set(['pulls']))).toBe('loading');
    expect(select({}, { git: undefined }, new Set(['files']))).toBe('loading');
  });

  it('is the merged pull request once the branch has nothing of its own', () => {
    expect(
      select(
        {},
        {
          comparison: comparisonOf({ integration: { state: 'integrated' } }),
          requests: requestsOf([pullOf({ state: 'merged' })]),
        },
      ),
    ).toEqual({ show: 'pull', item: '80' });
  });

  it('is the first entry of a list the address opens', () => {
    expect(select({ list: 'unpushed' }, toPush)).toEqual({
      list: 'unpushed',
      show: 'commit',
      item: HEAD,
    });
    expect(select({ list: 'uncommitted' }, dirty)).toMatchObject({ item: 'src/a.ts' });
    expect(select({ list: 'history' })).toEqual({ list: 'history', show: 'branch' });
  });
});

describe('what an address shows', () => {
  it('opens all files of a list, at the chosen one', () => {
    const asked = { show: 'uncommitted', item: 'src/b.ts' } as const;

    expect(show(asked, dirty)).toMatchObject({
      kind: 'changes',
      params: { source: { kind: 'worktree', specId: SPEC }, initialPath: 'src/b.ts' },
    });
    const behind = {
      status: statusOf(previewOf({ behind: 3 })),
      comparison: comparisonOf({
        conflicts: { state: 'exact', paths: ['src/a.ts', 'src/b.ts'], total: 2 },
      }),
    };
    expect(show({ show: 'conflict', item: 'src/b.ts' }, behind)).toMatchObject({
      params: { source: { paths: ['src/a.ts', 'src/b.ts'] }, initialPath: 'src/b.ts' },
    });
  });

  it('says what is gone, and not before the reads that would have it', () => {
    expect(show({ show: 'uncommitted' })).toEqual({ kind: 'gone', what: 'files' });
    expect(show({ show: 'uncommitted' }, {}, { unread: new Set(['files']) })).toEqual({
      kind: 'loading',
    });
    expect(show({ show: 'pull', item: '9' }, { requests: requestsOf([pullOf()]) })).toEqual({
      kind: 'gone',
      what: 'pull',
    });
    expect(show({ show: 'pull', item: '9' }, {}, { unread: new Set(['pulls']) })).toEqual({
      kind: 'loading',
    });
    expect(show({ show: 'incoming' })).toEqual({ kind: 'gone', what: 'changes' });
    expect(show({ show: 'conflict', item: 'src/a.ts' })).toMatchObject({ what: 'conflict' });
    expect(show({ show: 'outside', item: 'src/a.ts' })).toMatchObject({ what: 'outside' });
  });

  it('keeps the other files of a set when the chosen one is not in it any more', () => {
    const item = 'src/gone.ts';
    const outside = [{ path: 'src/week.ts', change: 'modified' as const, present: true }];
    const conflict = { path: 'src/a.ts', kind: 'content' as const };
    const readiness = { ...readinessOf([conflict], []), outsideChanges: outside };
    const merge = { status: openOf(operationOf({ conflicts: [conflict] }), readiness) };
    const behind = {
      status: statusOf(previewOf({ behind: 3 })),
      comparison: comparisonOf({ conflicts: { state: 'exact', paths: ['src/a.ts'], total: 1 } }),
    };

    for (const [set, reads] of [
      ['uncommitted', dirty],
      ['uncommitted', { ...dirty, areFilesRead: false }],
      ['conflict', merge],
      ['conflict', behind],
      ['outside', merge],
    ] as const) {
      const shown = show({ show: set, item }, reads);
      expect(shown.kind).toBe('changes');
      // The same changes as with a file that is there: the viewer stays where it is.
      expect(shown).toMatchObject({
        params: { source: sourceOf(show({ show: set }, reads)) },
      });
    }
  });

  it('finds a commit in the lists, or asks for it, or says that it is gone', () => {
    const [, second] = chain(3);

    expect(show({ show: 'commit', item: second!.sha }, toPush)).toMatchObject({
      params: {
        source: { kind: 'commit', sha: second!.sha },
        identity: { title: second!.subject, detail: 'Claude' },
      },
    });
    expect(show({ show: 'commit', item: shaOf('other') }, toPush)).toEqual({ kind: 'loading' });
    expect(show({ show: 'commit', item: shaOf('other') }, toPush, { commit: 'missing' })).toEqual({
      kind: 'gone',
      what: 'commit',
    });
  });

  it('compares all commits of a list from where it begins', () => {
    const base = shaOf('pushed');
    const long = remoteOf({ unpushed: chain(30, { base }) });

    expect(
      show({ show: 'unpushed' }, { remote: remoteOf({ unpushed: chain(3, { base }) }) }),
    ).toMatchObject({
      params: { source: { kind: 'range', base, head: HEAD }, identity: { title: 'Unpushed' } },
    });
    // Only the first twenty are here.
    expect(show({ show: 'unpushed' }, { remote: long })).toEqual({ kind: 'loading' });
    expect(show({ show: 'unpushed' }, { remote: long }, { base: { sha: base } })).toMatchObject({
      params: { source: { base, head: HEAD } },
    });
  });

  it('compares what the integration branch has new from the merge base', () => {
    expect(
      show({ show: 'incoming' }, { status: statusOf(previewOf({ behind: 3 })) }),
    ).toMatchObject({ params: { source: { kind: 'range', base: BASE, head: TIP } } });
  });

  it('shows a pull request in the version of the host', () => {
    const range = { base: shaOf('then'), head: shaOf('there') };
    const requests = requestsOf([pullOf({ range })]);

    expect(show({ show: 'pull' }, { requests })).toMatchObject({
      params: { source: { kind: 'range', ...range }, identity: { reference: '#80' } },
    });
    expect(
      show({ show: 'pull' }, { requests: requestsOf([pullOf({ range: undefined })]) }),
    ).toMatchObject({ kind: 'pull-unreadable' });
  });

  it.each([
    ['of the commit that is here', { headCommit: HEAD }, { allIn: 'main' }],
    ['of a commit that is not', { headCommit: shaOf('there') }, {}],
    ['into another branch', { headCommit: HEAD, base: 'release/1.x' }, {}],
  ])('knows a pull request that brings nothing: %s', (_name, of, more) => {
    const requests = requestsOf([pullOf({ range: undefined, ...of })]);
    const comparison = comparisonOf({ integration: { state: 'integrated' } });

    expect(show({ show: 'pull' }, { requests, comparison })).toEqual({
      kind: 'pull-unreadable',
      url: pullOf({}).url,
      ...more,
    });
  });

  it('shows of the branch the files that are not integrated, and what was taken back apart', () => {
    const comparison = comparisonOf({
      commits: { total: 9, merged: [{ reference: '#80', count: 8 }], rest: 1 },
      integration: {
        state: 'changes',
        base: BASE,
        paths: ['a', 'b'],
        total: 2,
        takenBack: { references: ['#80'], base: shaOf('older'), paths: ['b'], total: 1 },
      },
    });

    expect(show({ show: 'branch' }, { comparison })).toMatchObject({
      params: { source: { base: BASE, head: HEAD, paths: ['a'] } },
    });
    expect(show({ show: 'branch', item: TAKEN_BACK }, { comparison })).toMatchObject({
      params: { source: { base: shaOf('older'), head: HEAD, paths: ['b'] } },
    });
  });

  it('has nothing to show of a new branch', () => {
    const isNew = {
      status: statusOf(previewOf({ ahead: 0 })),
      comparison: comparisonOf({
        commits: { total: 0, merged: [], rest: 0 },
        integration: { state: 'integrated' },
      }),
    } as const;

    expect(show({}, isNew)).toEqual({ kind: 'nothing' });
  });
});

describe('a list of an address', () => {
  const opened = (asked: Selection, overrides: Partial<RepositoryReads> = {}) =>
    withoutFileList(asked, modelOf(readsOf(overrides)));

  it('opens as the changes of its files, and stays one of commits', () => {
    expect(opened({ list: 'uncommitted' }, dirty)).toEqual({ show: 'uncommitted' });
    expect(opened({ show: 'uncommitted', item: 'src/a.ts', list: 'uncommitted' }, dirty)).toEqual({
      show: 'uncommitted',
      item: 'src/a.ts',
    });
    expect(opened({ list: 'incoming' })).toEqual({ list: 'incoming' });
  });

  it('keeps the names for somebody who may not see the changes', () => {
    const status = { ...statusOf(previewOf()), canCompare: false };

    expect(opened({ list: 'uncommitted' }, { ...dirty, status })).toEqual({ list: 'uncommitted' });
  });
});

describe('of a merge that waits', () => {
  const merge = (file: Partial<ContinueReadiness['conflicts'][number]>) => {
    const conflict = {
      path: 'src/a.ts',
      kind: file.kind ?? ('content' as const),
      from: 'src/old.ts',
    };
    const readiness = readinessOf([conflict], []);

    return {
      status: openOf(
        operationOf({
          conflicts: [conflict],
          integration: { branch: 'main', source: 'configured', remote: 'origin', commit: TIP },
        }),
        { ...readiness, conflicts: [{ ...readiness.conflicts[0]!, ...file }] },
      ),
      git: gitOf({ files: filesOf('src/a.ts', 'src/merged.ts') }),
    };
  };

  it.each([
    ['content', 'open', ['src/a.ts']],
    ['content', 'resolved', []],
    ['rename', 'choice-required', []],
  ] as const)('says which files hold both versions: %s, %s', (kind, resolution, withMarkers) => {
    expect(show({ show: 'conflict', item: 'src/a.ts' }, merge({ kind, resolution }))).toMatchObject(
      {
        params: {
          source: { kind: 'worktree', paths: ['src/a.ts'] },
          identity: { kind: 'conflict', target: 'main', withMarkers },
          initialPath: 'src/a.ts',
        },
      },
    );
  });

  it('compares the commits it brings from where they begin, without a merge base', () => {
    const incoming = {
      range: 'incoming' as const,
      head: HEAD,
      integration: { branch: 'main', commit: TIP },
      total: 3,
      commits: [...chain(3, { head: TIP, base: BASE })],
      canViewChanges: true,
    };

    expect(show({ show: 'incoming' }, { ...merge({}), incoming })).toMatchObject({
      params: { source: { kind: 'range', base: BASE, head: TIP } },
    });
    // The target moved since: what it has now is not what is being merged.
    const moved = { ...incoming, integration: { branch: 'main', commit: shaOf('later') } };
    expect(show({ show: 'incoming' }, { ...merge({}), incoming: moved })).toEqual({
      kind: 'gone',
      what: 'changes',
    });
  });

  it('finds a merged file among the ones that wait', () => {
    expect(show({ show: 'uncommitted', item: 'src/merged.ts' }, merge({}))).toMatchObject({
      params: { initialPath: 'src/merged.ts' },
    });
  });
});
