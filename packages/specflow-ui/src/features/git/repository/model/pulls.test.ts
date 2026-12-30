import { describe, expect, it } from 'vitest';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import {
  chain,
  filesOf,
  gitOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  shaOf,
} from '../reads.stories-support';
import { modelOf, type RepositoryReads } from './model';
import { pullFacts, type PullContext } from './pulls';

const pl = createSpecFlowI18n('pl');

function factsOf(
  pull: ChangeRequest,
  overrides: Partial<RepositoryReads> = {},
  context: Partial<PullContext> = {},
) {
  const requests = requestsOf([pull]);
  const facts = pullFacts(modelOf(readsOf({ requests, ...overrides })), pull, {
    list: requests,
    now: Date.now(),
    locale: 'pl',
    ...context,
  });
  const say = (text: Parameters<typeof translateMessage>[1]) => translateMessage(pl.t, text, 'pl');

  return {
    isBlocked: facts.isBlocked,
    kind: facts.state?.kind,
    text: facts.state && say(facts.state.text),
    leftOut:
      facts.leftOut &&
      [say(facts.leftOut.lead), ...facts.leftOut.parts.map(({ text }) => say(text))].join(' | '),
    isOnlyRecords: facts.leftOut?.isOnlyRecords,
  };
}

describe('what the page says of a pull request', () => {
  it('is green only when the host has everything there is', () => {
    expect(factsOf(pullOf())).toMatchObject({ kind: 'ready', text: 'PR gotowy do merge' });
  });

  it.each([
    ['a commit that is not pushed', { remote: remoteOf({ unpushed: chain(1) }) }],
    ['a file without a commit', { git: gitOf({ files: filesOf('a') }) }],
  ] as const)('is not green with %s', (_what, overrides) => {
    expect(factsOf(pullOf(), overrides)).toMatchObject({
      kind: 'ready-there',
      text: 'Wersja na GitHubie jest gotowa do merge',
    });
  });

  it('is not green for a commit the host does not have, a reader without the right, or old data', () => {
    const list = requestsOf([]);

    expect(factsOf(pullOf({ headCommit: shaOf('older') })).kind).toBe('ready-there');
    expect(
      factsOf(pullOf(), {}, { list: { ...list, can: { push: true, merge: false } } }).kind,
    ).toBe('ready-there');
    expect(
      factsOf(pullOf(), {}, { list: { ...list, failure: { kind: 'unreachable' } } }).kind,
    ).toBe('ready-there');
  });

  it('says nothing of the old version after a push, until the host has the pushed commit', () => {
    const before = pullOf({ headCommit: shaOf('older') });

    expect(factsOf(before, {}, { pushed: 'reading' })).toMatchObject({
      kind: 'reading',
      text: 'Sprawdzanie stanu PR…',
      leftOut: undefined,
    });
    expect(factsOf(before, {}, { pushed: 'failed' }).kind).toBe('old');
    expect(factsOf(pullOf(), {}, { pushed: 'reading' }).kind).toBe('ready');
  });

  it('names what a merge would leave out', () => {
    expect(
      factsOf(pullOf(), {
        git: gitOf({ files: filesOf('a', 'b') }),
        remote: remoteOf({ unpushed: chain(1) }),
      }).leftOut,
    ).toBe('PR nie obejmuje: | 1 niewypchnięty commit | 2 niezacommitowane pliki');
  });

  it('tells apart commits with nothing but the files of SpecFlow', () => {
    const [commit] = chain(1);
    const unpushed = [{ ...commit!, recordsOnly: true as const }];

    expect(factsOf(pullOf(), { remote: remoteOf({ unpushed }) }).isOnlyRecords).toBe(true);
  });

  it('puts a conflict first, unless it is solved here and only not pushed', () => {
    const conflict = pullOf({ headline: 'conflict' });
    const [head] = chain(1);

    expect(factsOf(conflict)).toMatchObject({
      isBlocked: true,
      text: 'Nie można zmergować: konflikt z main',
    });
    expect(factsOf(conflict, { remote: remoteOf({ unpushed: [head!] }) })).toMatchObject({
      isBlocked: false,
      text: 'Wersja na GitHubie ma jeszcze konflikt z main',
    });
  });

  it('counts what stayed outside a merged one, and gives it no state', () => {
    expect(
      factsOf(pullOf({ state: 'merged', headline: undefined }), {
        remote: remoteOf({ unpushed: chain(3) }),
      }),
    ).toMatchObject({
      kind: undefined,
      leftOut: 'Poza #80 zostały: | 3 niewypchnięte commity',
    });
  });
});
