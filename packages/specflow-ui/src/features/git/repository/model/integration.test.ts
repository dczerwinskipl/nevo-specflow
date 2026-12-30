import { describe, expect, it } from 'vitest';
import type { BranchComparison } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage, type Message } from '../../../../i18n/message';
import {
  BASE,
  comparisonOf,
  previewOf,
  pullOf,
  readsOf,
  requestsOf,
  shaOf,
  statusOf,
} from '../reads.stories-support';
import { branchState, laterChanges } from './integration';
import { modelOf, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');
const say = (text: Message | undefined) =>
  text && translateMessage(pl.t, text, 'pl').replaceAll('\u00a0', ' ');
const merged = pullOf({ state: 'merged', headline: undefined });

function stateOf(
  comparison: Partial<BranchComparison> | undefined,
  reads: Partial<RepositoryReads> = {},
) {
  const model = modelOf(readsOf({ comparison: comparison && comparisonOf(comparison), ...reads }));
  const state = branchState(model, { isRead: true });

  return (
    state && {
      history: say(state.history),
      said: say(state.said?.text),
      changes: say(state.changes?.label),
      takenBack: say(state.takenBack?.label),
      whole: state.whole?.base,
    }
  );
}

describe('the branch against the integration branch', () => {
  it('names commits and files while nothing was merged', () => {
    expect(stateOf({})).toEqual({
      history: '7 commitów, których nie ma w main',
      said: undefined,
      changes: '2 pliki zmienione w tych commitach',
      takenBack: undefined,
      whole: undefined,
    });
  });

  it('does not say that the commits wait where nobody knows what was merged', () => {
    const local = { requests: { status: 'unavailable', reason: 'no-remote' } } as const;

    expect(stateOf({}, local)).toMatchObject({
      history: '7 commitów w historii brancha',
      changes: '2 pliki ze zmianami, których nie ma w main',
    });
  });

  it('says after a squash that everything is there, and keeps the history apart', () => {
    const state = stateOf(
      {
        commits: { total: 149, merged: [{ reference: '#80', count: 149 }], rest: 0 },
        integration: { state: 'integrated' },
      },
      { requests: requestsOf([merged]) },
    );

    expect(state).toMatchObject({
      history: '149 commitów, wszystkie weszły przez #80',
      said: 'Wszystkie zmiany są w main',
      changes: undefined,
    });
    expect(JSON.stringify(state)).not.toContain('których nie ma');
  });

  it('counts only the files that still differ when a part was merged', () => {
    const state = stateOf({
      commits: { total: 149, merged: [{ reference: '#80', count: 148 }], rest: 1 },
      integration: { state: 'changes', base: BASE, paths: ['a', 'b', 'c'], total: 3 },
    });

    expect(state).toMatchObject({
      history: '149 commitów, 148 z nich weszło przez #80',
      changes: '3 pliki ze zmianami, których nie ma w main',
    });
    expect(JSON.stringify(state)).not.toMatch(/w tych commitach/u);
  });

  it('shows work taken back after the merge apart, from its own base', () => {
    const state = branchState(
      modelOf(
        readsOf({
          comparison: comparisonOf({
            commits: { total: 9, merged: [{ reference: '#80', count: 8 }], rest: 1 },
            integration: {
              state: 'changes',
              base: BASE,
              paths: ['a', 'b', 'c'],
              total: 3,
              takenBack: { references: ['#80'], base: shaOf('older'), paths: ['b'], total: 1 },
            },
          }),
        }),
      ),
      { isRead: true },
    );

    expect(state?.changes).toMatchObject({ base: BASE, paths: ['a', 'c'], total: 2 });
    expect(state?.takenBack).toMatchObject({ base: shaOf('older'), paths: ['b'], total: 1 });
    expect(say(state?.takenBack?.label)).toBe('main nie ma już zmian z #80 w 1 pliku');
  });

  it('has nothing waiting when all of its merged work was removed since', () => {
    const model = modelOf(
      readsOf({
        comparison: comparisonOf({
          commits: { total: 9, merged: [], rest: 9 },
          integration: {
            state: 'changes',
            base: BASE,
            paths: ['a', 'b'],
            total: 2,
            takenBack: { references: [], base: shaOf('older'), paths: ['a', 'b'], total: 2 },
          },
        }),
      }),
    );
    const state = branchState(model, { isRead: true });

    expect(state?.changes).toBeUndefined();
    expect(say(state?.takenBack?.label)).toBe('main nie ma już zmergowanych zmian w 2 plikach');
    expect(say(state?.history)).toBe('9 commitów w historii brancha');
  });

  it('never reads unknown as merged or as waiting', () => {
    const state = stateOf({
      commits: { total: 149, merged: [], rest: 149 },
      integration: { state: 'unknown', reason: 'host-unread' },
    });

    expect(state).toEqual({
      history: '149 commitów w historii brancha',
      said: 'Nie wiadomo, które zmiany są już w main: SpecFlow nie zna stanu pull requestów.',
      changes: undefined,
      takenBack: undefined,
      whole: BASE,
    });
  });

  it('names what is missing: GitHub, or a remote at all', () => {
    const unread = { integration: { state: 'unknown', reason: 'host-unread' } } as const;
    const said = (reason: 'unknown-host' | 'no-remote') =>
      stateOf(unread, { requests: { status: 'unavailable', reason } })?.said;

    expect(said('unknown-host')).toBe('Bez GitHuba nie wiadomo, co jest już w main.');
    expect(said('no-remote')).toBe('Nie wiadomo, które zmiany są już w main.');
  });

  it('says the same when the comparison could not be read, and nothing until it is', () => {
    expect(stateOf(undefined)?.said).toBe(
      'Nie wiadomo, które zmiany są już w main: Git nie odpowiedział.',
    );
    expect(
      branchState(modelOf(readsOf({ comparison: undefined })), { isRead: false }),
    ).toBeUndefined();
  });

  it('says only what the history has to somebody who may not see the changes', () => {
    const status = { ...statusOf(previewOf()), canCompare: false };

    expect(stateOf(undefined, { status })).toEqual({
      history: '7 commitów w historii brancha',
      said: undefined,
      changes: undefined,
      takenBack: undefined,
      whole: undefined,
    });
  });

  it('is neutral for commits that change nothing', () => {
    expect(
      stateOf({ commits: { total: 2, merged: [], rest: 2 }, integration: { state: 'integrated' } }),
    ).toMatchObject({
      history: '2 commity w historii brancha',
      said: 'Branch nie zmienia plików względem main',
    });
  });

  it('has nothing to say about a new branch', () => {
    expect(
      stateOf(
        { commits: { total: 0, merged: [], rest: 0 }, integration: { state: 'integrated' } },
        { status: statusOf(previewOf({ ahead: 0 })) },
      ),
    ).toBeUndefined();
  });

  it('ignores a comparison of other commits than the ones shown', () => {
    const model = modelOf(
      readsOf({ comparison: comparisonOf({ head: shaOf('before the push') }) }),
    );

    expect(model.comparison).toBeUndefined();
  });

  it('tells of later changes on the integration branch only as a detail', () => {
    const model = modelOf(
      readsOf({
        comparison: comparisonOf({
          integration: { state: 'integrated' },
          changedLater: [{ reference: '#80', files: 2 }, { files: 1 }],
        }),
      }),
    );

    expect(laterChanges(model).map(say)).toEqual([
      'main zmienił później 2 pliki z #80',
      'main zmienił później 1 zmergowany plik',
    ]);
  });
});
