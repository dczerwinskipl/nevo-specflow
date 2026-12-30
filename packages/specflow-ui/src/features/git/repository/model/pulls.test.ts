import { describe, expect, it } from 'vitest';
import type { BranchUpdateOperation, ChangeRequest } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import { openOf, operationOf } from '../../branch-update/BranchUpdate.stories-support';
import {
  BASE,
  HEAD,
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
import { modelOf, type RepositoryReads } from './model';
import { pullSummary, type PullContext } from './pulls';

function said(
  pull: ChangeRequest,
  overrides: Partial<RepositoryReads> = {},
  { locale = 'pl', ...context }: Partial<PullContext> & { readonly locale?: 'pl' | 'en' } = {},
) {
  const { t } = createSpecFlowI18n(locale);
  const requests = requestsOf([pull]);
  const summary = pullSummary(modelOf(readsOf({ requests, ...overrides })), pull, {
    list: requests,
    now: Date.now(),
    locale,
    ...context,
  });

  return (
    summary && [
      summary.icon,
      ...[summary.first, summary.second].flatMap((text) =>
        text ? [translateMessage(t, text, locale).replaceAll('\u00a0', ' ')] : [],
      ),
    ]
  );
}

type Ci = NonNullable<ChangeRequest['ci']>;
const ciOf = (result: Ci['result'], passed = 5, more: Partial<Ci> = {}): Ci => ({
  result,
  required: false,
  passed,
  total: 5,
  ...more,
});
/** Two commits and three files that the pull request does not have. */
const waiting = {
  git: gitOf({ files: filesOf('a', 'b', 'c') }),
  remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
};
const updateOf = (
  stage: BranchUpdateOperation['stage'],
  observed?: 'concluded-outside' | 'aborted-outside',
) => openOf(operationOf({ stage }), undefined, observed);
const MERGING = gitOf({
  files: filesOf('a'),
  operation: { kind: 'merge', startedBy: 'specflow' },
});
const LEAVES_OUT = 'PR nie obejmuje 2 commitów i 3 plików.';

describe('what the host says of an open pull request', () => {
  const failed = (blocker?: 'conflict' | 'changes-requested'): Partial<ChangeRequest> => ({
    headline: 'ci-failed',
    ci: ciOf('failed', 4),
    ...(blocker
      ? {
          merge: {
            state: 'blocked',
            blockers: [{ kind: blocker }],
            base: 'main',
            headCommit: HEAD,
            commits: 1,
            methods: [{ method: 'squash' }],
            via: 'merge',
          },
        }
      : {}),
  });

  it.each<[string, Partial<ChangeRequest>, string, 'first' | 'second', string]>([
    ['a failed check', failed(), 'CI nie przeszło · nieudane: 1 z 5', 'first', 'headline'],
    [
      'failed checks that nobody counted',
      { headline: 'ci-failed', ci: ciOf('failed', 2) },
      'CI nie przeszło',
      'first',
      'headline',
    ],
    [
      'failed CI and a conflict',
      failed('conflict'),
      'CI nie przeszło · konflikt z main',
      'first',
      'headline',
    ],
    [
      'failed CI and a review',
      failed('changes-requested'),
      'CI nie przeszło · review wymaga zmian',
      'first',
      'headline',
    ],
    [
      'a review that asks for changes',
      { headline: 'changes-requested', ci: ciOf('running', 3) },
      'Review wymaga zmian · CI w toku',
      'first',
      'headline',
    ],
    [
      'conversations',
      { headline: 'conversations', ci: ciOf('passed') },
      'Nierozwiązane rozmowy · CI przeszło',
      'first',
      'headline',
    ],
    [
      'a block of the host',
      { headline: 'blocked', ci: ciOf('passed') },
      'GitHub blokuje merge · CI przeszło',
      'first',
      'headline',
    ],
    [
      'running checks',
      { headline: 'ci-running', ci: ciOf('running', 3) },
      'CI w toku · 3 z 5 sprawdzeń',
      'second',
      'headline',
    ],
    [
      'running required checks',
      { headline: 'ci-running', ci: ciOf('running', 3, { required: true }) },
      'CI w toku · 3 z 5 wymaganych sprawdzeń',
      'second',
      'headline',
    ],
    [
      'checks that did not start',
      { headline: 'ci-not-started' },
      'CI jeszcze nie ruszyło',
      'second',
      'headline',
    ],
    [
      'a branch behind',
      { headline: 'behind', ci: ciOf('passed') },
      'Branch w tyle za main · CI przeszło',
      'second',
      'headline',
    ],
    [
      'a review that is awaited',
      { headline: 'review', ci: ciOf('passed') },
      'Czeka na review · CI przeszło',
      'second',
      'headline',
    ],
    [
      'a review, with CI unknown',
      { headline: 'review', ci: undefined },
      'Czeka na review',
      'second',
      'headline',
    ],
    ['passed checks', { headline: 'ci-passed' }, 'CI przeszło', 'second', 'passed'],
    ['no checks', { headline: 'no-checks' }, 'Brak sprawdzeń', 'second', 'headline'],
    [
      'a draft with running checks',
      { headline: 'ci-running', draft: true, ci: ciOf('running', 3) },
      'Draft, CI w toku · 3 z 5 sprawdzeń',
      'second',
      'headline',
    ],
    ['a draft alone', { headline: undefined, draft: true }, 'Draft', 'second', 'state'],
  ])('%s', (_what, pull, text, line, icon) => {
    // Alone it has its own icon and no period.
    expect(said(pullOf(pull))).toEqual([icon, text]);
    expect(said(pullOf({ ...pull, headCommit: BASE }), waiting)).toEqual(
      line === 'first' ? [icon, `${text}.`, LEAVES_OUT] : ['attention', LEAVES_OUT, `${text}.`],
    );
  });

  it('names a conflict with its CI, and says that it prevents the merge when CI is unknown', () => {
    const conflict = (ci?: Ci) =>
      said(pullOf({ headline: 'conflict', ci }), {
        status: statusOf(previewOf({ behind: 1 })),
      });

    expect(conflict(ciOf('passed'))).toEqual(['headline', 'Konflikt z main · CI przeszło']);
    expect(conflict()).toEqual(['headline', 'Nie można zmergować: konflikt z main']);
  });

  it('says less of a conflict that is solved here and only not pushed', () => {
    const before = pullOf({ headline: 'conflict', headCommit: BASE });

    expect(said(before, { remote: remoteOf({ unpushed: chain(1, { base: BASE }) }) })).toEqual([
      'info',
      'Wersja na GitHubie ma jeszcze konflikt z main.',
      'PR nie obejmuje 1 commita.',
    ]);
  });

  it('has the same words in English', () => {
    expect(said(pullOf({ ...failed(), headCommit: BASE }), waiting, { locale: 'en' })).toEqual([
      'headline',
      'CI failed · 1 of 5 checks failed.',
      'The PR leaves out 2 commits and 3 files.',
    ]);
  });
});

describe('a pull request that can be merged', () => {
  it('is green only when the host has everything there is', () => {
    expect(said(pullOf())).toEqual(['ready', 'PR gotowy do merge']);
    expect(said(pullOf({ ci: ciOf('none', 0, { total: 0 }) }))).toEqual([
      'ready',
      'PR gotowy do merge · brak sprawdzeń',
    ]);
  });

  it.each([
    ['a commit that is not pushed', { remote: remoteOf({ unpushed: chain(1) }) }, BASE],
    ['a file without a commit', { git: gitOf({ files: filesOf('a') }) }, HEAD],
    ['files that could not be read', { areFilesRead: false }, HEAD],
    ['a remote that could not be read', { isRemoteRead: false }, HEAD],
    ['pull requests of an older read', { arePullsRead: false }, HEAD],
    ['an update that waits', { git: MERGING, status: updateOf('conflicts') }, HEAD],
    ['an update without a changed file', { status: updateOf('conflicts') }, HEAD],
    ['an update that runs', { git: MERGING, status: updateOf('merge-initiated') }, HEAD],
    ['an update before its own read', { git: MERGING }, HEAD],
    [
      'an operation started in Git',
      { git: gitOf({ operation: { kind: 'rebase', startedBy: 'git' } }) },
      HEAD,
    ],
  ] as const)('is not green with %s', (_what, overrides, headCommit) => {
    const [icon, ...lines] = said(pullOf({ headCommit }), overrides)!;

    expect(icon).not.toBe('ready');
    expect(lines.at(-1)).toMatch(/^Wersja na GitHubie jest gotowa do merge\.?$/);
  });

  it.each([
    ['cut off by a restart', updateOf('recovery-required')],
    ['ended in Git', updateOf('conflicts', 'concluded-outside')],
    ['aborted in Git', updateOf('conflicts', 'aborted-outside')],
  ])('leaves out the files of an update that was %s', (_what, status) => {
    expect(said(pullOf(), { git: gitOf({ files: filesOf('a', 'b', 'c') }), status })).toEqual([
      'attention',
      'PR nie obejmuje 3 niezacommitowanych plików.',
      'Wersja na GitHubie jest gotowa do merge.',
    ]);
  });

  it('is not green for a reader without the right, or old data', () => {
    const list = requestsOf([]);
    const there = ['passed', 'Wersja na GitHubie jest gotowa do merge'];

    expect(said(pullOf(), {}, { list: { ...list, can: { push: true, merge: false } } })).toEqual(
      there,
    );
    expect(said(pullOf(), {}, { list: { ...list, failure: { kind: 'unreachable' } } })).toEqual(
      there,
    );
  });
});

describe('a pull request at another commit', () => {
  // Pushed from a terminal, by an agent, or before the page was opened again.
  it.each(['ready', 'ci-passed', 'conflict'] as const)(
    'gives no result of another commit than the pushed one: %s',
    (headline) => {
      const other = pullOf({ headline, headCommit: shaOf('older') });

      expect(said(other)).toEqual(['info', 'Stan PR dotyczy innego commita niż ten na origin.']);
    },
  );

  it('does not say that checks passed when nobody knows which commit was pushed', () => {
    const other = pullOf({ headline: 'ci-passed', headCommit: shaOf('older') });

    expect(said(other, { remote: undefined, isRemoteRead: false })).toBeUndefined();
  });

  it('says nothing of the old version after a push, until the host has the pushed commit', () => {
    const before = pullOf({ headCommit: shaOf('older') });

    expect(said(before, waiting, { pushed: 'reading' })).toEqual([
      'reading',
      'Sprawdzanie stanu PR…',
    ]);
    expect(said(before, {}, { pushed: 'failed' })).toEqual(['info', 'To stan PR sprzed pusha.']);
    expect(said(pullOf(), {}, { pushed: 'reading' })?.[0]).toBe('ready');

    const created = pullOf({ headCommit: undefined, headline: undefined });
    expect(said(created, {}, { pushed: 'reading' })?.[0]).toBe('reading');
    expect(said(created, {}, { pushed: 'failed' })).toBeUndefined();
  });
});

describe('what a merge would leave out', () => {
  it('is not said while one half of it is unknown', () => {
    const pull = pullOf({ headCommit: BASE });

    for (const unknown of [{ areFilesRead: false }, { isRemoteRead: false }]) {
      expect(said(pull, { ...waiting, ...unknown })).toHaveLength(2);
    }
  });

  // Five commits, of which another branch of the remote has two; `ahead` counts those of main too.
  const elsewhere = (records: number, outgoing = chain(3, { base: BASE })) => {
    const remote = remoteOf({ unpushed: outgoing });

    return {
      remote: {
        ...remote,
        branch: { ...remote.branch!, ahead: 9, missing: { code: 5 - records, records } },
      },
    };
  };

  it('counts what the remote branch does not have, also when another remote branch does', () => {
    const open = pullOf({ headCommit: BASE });

    expect(said(open, elsewhere(0))).toEqual([
      'attention',
      'PR nie obejmuje 5 commitów.',
      'Wersja na GitHubie jest gotowa do merge.',
    ]);
    expect(said(open, elsewhere(0, []))?.[1]).toBe('PR nie obejmuje 5 commitów.');
    // The branch of a merged one can be gone, so only what the remote has nowhere counts.
    expect(said(pullOf({ state: 'merged', headline: undefined }), elsewhere(0))?.[2]).toBe(
      'Nie obejmuje 3 commitów.',
    );
  });

  it('names files alone in full', () => {
    expect(said(pullOf(), { git: waiting.git })?.[1]).toBe(
      'PR nie obejmuje 3 niezacommitowanych plików.',
    );
  });

  it('tells apart commits with nothing but the files of SpecFlow', () => {
    const [commit] = chain(1);
    const unpushed = [{ ...commit!, recordsOnly: true as const }];

    expect(said(pullOf({ headCommit: BASE }), { remote: remoteOf({ unpushed }) })?.[1]).toMatch(
      /^PR nie obejmuje 1 commita \(tylko pliki SpecFlow\)\.$/,
    );
  });

  it('asks all commits it counts whether they have only the files of SpecFlow', () => {
    const outgoing = chain(3, { base: BASE }).map((commit) => ({
      ...commit,
      recordsOnly: true as const,
    }));
    const first = (records: number) =>
      said(pullOf({ headCommit: BASE }), elsewhere(records, outgoing))?.[1];

    expect(first(3)).toBe('PR nie obejmuje 5 commitów.');
    expect(first(5)).toBe('PR nie obejmuje 5 commitów (tylko pliki SpecFlow).');
  });

  it('stands under how a merged one ended', () => {
    const [icon, first, second] = said(pullOf({ state: 'merged', headline: undefined }), {
      remote: remoteOf({ unpushed: chain(3) }),
    })!;

    expect(icon).toBe('state');
    expect(first).toMatch(/^Zmergowany [^.]*$/);
    expect(second).toBe('Nie obejmuje 3 commitów.');
  });
});
