import { describe, expect, it } from 'vitest';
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
import type { Selection } from '../address';
import { modelOf, type RepositoryReads } from './model';
import { rowOf, stateRows } from './rows';

const everything: Partial<RepositoryReads> = {
  git: gitOf({ files: filesOf('src/a.ts') }),
  remote: remoteOf({ unpushed: chain(2), origin: chain(1, { head: shaOf('origin/branch') }) }),
  status: statusOf(previewOf({ behind: 3 })),
};
const rows = (
  overrides: Partial<RepositoryReads>,
  {
    outdated = [],
    isPushShown = false,
  }: {
    readonly outdated?: readonly ('unpushed' | 'origin' | 'incoming')[];
    readonly isPushShown?: boolean;
  } = {},
) => stateRows(modelOf(readsOf(overrides)), { outdated: new Set(outdated), isPushShown });

describe('the rows of the branch status', () => {
  it('stand in one order, and only with something in them', () => {
    expect(rows(everything)).toEqual(['uncommitted', 'unpushed', 'origin', 'incoming']);
    expect(rows({})).toEqual([]);
    expect(rows({ status: everything.status })).toEqual(['incoming']);
  });

  it('leave out what an operation of the page has changed since', () => {
    expect(rows(everything, { outdated: ['unpushed', 'incoming'] })).toEqual([
      'uncommitted',
      'origin',
    ]);
  });

  it('offer the push of a branch that is only older on the remote', () => {
    expect(rows({}, { isPushShown: true })).toEqual(['unpushed']);
  });
});

describe('the row that has what stands beside the page', () => {
  const requests = requestsOf([
    pullOf(),
    pullOf({ number: 74, reference: '#74', state: 'closed', endedAt: '2026-12-11T10:00:00.000Z' }),
  ]);
  const held = (selection: Selection) =>
    rowOf(modelOf(readsOf({ ...everything, requests })), selection);

  it.each([
    [{ show: 'uncommitted', item: 'src/a.ts' }, 'uncommitted'],
    [{ show: 'unpushed' }, 'unpushed'],
    [{ show: 'commit', item: chain(2)[1]!.sha }, 'unpushed'],
    [{ show: 'incoming' }, 'incoming'],
    // Known before the update that would stop at it.
    [{ show: 'conflict', item: 'src/a.ts' }, 'incoming'],
    [{ show: 'pull', item: '74' }, 'earlier'],
    [{ show: 'pull', item: '80' }, undefined],
    [{ show: 'branch' }, undefined],
    [{ show: 'commit', item: shaOf('of the history') }, undefined],
  ] as const)('%o: %s', (selection, row) => {
    expect(held(selection)).toBe(row);
  });

  it('is the one whose full list a commit was chosen in, when the page does not list it', () => {
    const model = modelOf(readsOf({ ...everything, requests }));
    const far = { show: 'commit', item: shaOf('far down') } as const;

    expect(rowOf(model, far, 'unpushed')).toBe('unpushed');
    expect(rowOf(model, far, 'incoming')).toBe('incoming');
    expect(rowOf(model, far, 'history')).toBeUndefined();
    // What the page lists goes first.
    expect(rowOf(model, { show: 'commit', item: chain(2)[1]!.sha }, 'incoming')).toBe('unpushed');
  });
});
