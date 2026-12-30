import { describe, expect, it } from 'vitest';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import {
  BASE,
  HEAD,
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
  const say = (text: Parameters<typeof translateMessage>[1]) =>
    translateMessage(pl.t, text, 'pl').replaceAll('\u00a0', ' ');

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
    ['a commit that is not pushed', { remote: remoteOf({ unpushed: chain(1) }) }, BASE],
    ['a file without a commit', { git: gitOf({ files: filesOf('a') }) }, HEAD],
    ['files that could not be read', { areFilesRead: false }, HEAD],
    ['a remote that could not be read', { isRemoteRead: false }, HEAD],
  ] as const)('is not green with %s', (_what, overrides, headCommit) => {
    expect(factsOf(pullOf({ headCommit }), overrides)).toMatchObject({
      kind: 'ready-there',
      text: 'Wersja na GitHubie jest gotowa do merge',
    });
  });

  // Pushed from a terminal, by an agent, or before the page was opened again.
  it.each(['ready', 'ci-passed', 'conflict'] as const)(
    'gives no result of another commit than the pushed one: %s',
    (headline) => {
      const other = pullOf({ headline, headCommit: shaOf('older') });

      expect(factsOf(other)).toMatchObject({
        kind: 'old',
        isBlocked: false,
        text: 'Stan PR dotyczy innego commita niż ten na origin.',
      });
    },
  );

  it('gives the result of the pushed commit beside commits that are not pushed', () => {
    const pushed = pullOf({ headline: 'ci-passed', headCommit: BASE });

    expect(factsOf(pushed, { remote: remoteOf({ unpushed: chain(2) }) })).toMatchObject({
      text: 'CI przeszło',
      leftOut: 'PR nie obejmuje: | 2 niewypchnięte commity',
    });
  });

  it('does not say that checks passed when nobody knows which commit was pushed', () => {
    const other = pullOf({ headline: 'ci-passed', headCommit: shaOf('older') });

    expect(factsOf(other, { remote: undefined, isRemoteRead: false }).kind).toBeUndefined();
  });

  it('does not say what a merge leaves out while one half of it is unknown', () => {
    const waiting = {
      git: gitOf({ files: filesOf('a') }),
      remote: remoteOf({ unpushed: chain(1) }),
    };
    const pull = pullOf({ headCommit: BASE });

    expect(factsOf(pull, { ...waiting, areFilesRead: false }).leftOut).toBeUndefined();
    expect(factsOf(pull, { ...waiting, isRemoteRead: false }).leftOut).toBeUndefined();
  });

  it('counts what the remote branch does not have, also when another remote branch does', () => {
    const remote = remoteOf();
    const branch = {
      ...remote.branch!,
      state: 'to-push' as const,
      ahead: 3,
      remoteHead: BASE,
    };

    expect(factsOf(pullOf({ headCommit: BASE }), { remote: { ...remote, branch } })).toMatchObject({
      kind: 'ready-there',
      leftOut: 'PR nie obejmuje: | 3 niewypchnięte commity',
    });
  });

  it('is not green for a reader without the right, or old data', () => {
    const list = requestsOf([]);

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
      factsOf(pullOf({ headCommit: BASE }), {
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
    const before = pullOf({ headline: 'conflict', headCommit: BASE });
    const [head] = chain(1);

    expect(factsOf(conflict)).toMatchObject({
      isBlocked: true,
      text: 'Nie można zmergować: konflikt z main',
    });
    expect(factsOf(before, { remote: remoteOf({ unpushed: [head!] }) })).toMatchObject({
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
