import { describe, expect, it } from 'vitest';
import type { BranchUpdateOperation, ChangeRequest } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage, type Message } from '../../../../i18n/message';
import { openOf, operationOf } from '../../branch-update/BranchUpdate.stories-support';
import {
  BASE,
  HEAD,
  chain,
  filesOf,
  gitOf,
  mergeOf,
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
  awaitedCi,
  endedSummary,
  mergeFacts,
  openPullState,
  type PullContext,
  type PullSummary,
} from './pulls';

/** What the page says: `ci` and the lines, or `outdated` in place of all the host says. */
function shown(
  pull: ChangeRequest,
  overrides: Partial<RepositoryReads> = {},
  { locale = 'pl', ...more }: Partial<PullContext> & { readonly locale?: 'pl' | 'en' } = {},
) {
  const { t } = createSpecFlowI18n(locale);
  const requests = requestsOf([pull]);
  const model = modelOf(readsOf({ requests, ...overrides }));
  const context = { list: requests, now: Date.now(), locale, ...more };
  const say = (text: Message) => translateMessage(t, text, locale).replaceAll('\u00a0', ' ');
  const lines = (summary: PullSummary | undefined) =>
    summary && [
      summary.icon,
      ...[summary.first, summary.second].flatMap((text) => (text ? [say(text)] : [])),
    ];
  if (pull.state !== 'open') {
    return { said: lines(endedSummary(model, pull, context)) };
  }

  const { outdated, ci, said } = openPullState(model, pull, context);

  return { outdated: lines(outdated), ci: ci && say(ci.text), said: lines(said) };
}

const said = (...args: Parameters<typeof shown>) => shown(...args).said;

/** What stands in place of the result of CI, and the earlier result under it. */
function awaited(pull: ChangeRequest, context: Partial<PullContext> = {}) {
  const { t } = createSpecFlowI18n('pl');
  const list = requestsOf([pull]);
  const ci = awaitedCi(modelOf(readsOf({ requests: list })), pull, { list, ...context });
  const say = (text: Message) => translateMessage(t, text, 'pl');

  return ci && [ci.icon, say(ci.text), ...(ci.earlier ? [say(ci.earlier)] : [])];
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

const blockedBy = (...kinds: ('conflict' | 'changes-requested' | 'draft' | 'other')[]) =>
  mergeOf('blocked', { blockers: kinds.map((kind) => ({ kind })) });

describe('CI of an open pull request', () => {
  it.each<[string, Ci, string]>([
    ['one failed check', ciOf('failed', 4), 'CI nie przeszło · nieudane: 1 z 5'],
    // The rest can still run.
    ['failed checks that nobody counted', ciOf('failed', 2), 'CI nie przeszło'],
    ['running checks', ciOf('running', 3), 'CI w toku · 3 z 5 sprawdzeń'],
    [
      'running required checks',
      ciOf('running', 3, { required: true }),
      'CI w toku · 3 z 5 wymaganych sprawdzeń',
    ],
    ['checks that did not start', ciOf('not-started', 0), 'CI jeszcze nie ruszyło'],
    ['passed checks', ciOf('passed'), 'CI przeszło'],
    ['no checks', ciOf('none', 0, { total: 0 }), 'Brak sprawdzeń'],
  ])('has a place of its own: %s', (_what, ci, text) => {
    expect(shown(pullOf({ headline: 'review', ci }))).toEqual({
      ci: text,
      said: ['waits', 'Czeka na review'],
    });
  });

  it('is said once: the lines under it repeat nothing of it', () => {
    expect(shown(pullOf({ headline: 'ci-failed', ci: ciOf('failed', 4) }))).toEqual({
      ci: 'CI nie przeszło · nieudane: 1 z 5',
    });
  });

  it('is left out when the token may not read it', () => {
    expect(shown(pullOf({ headline: 'review' })).ci).toBeUndefined();
  });
});

describe('what the host says of an open pull request', () => {
  it.each<[string, Partial<ChangeRequest>, string, 'first' | 'second', string]>([
    [
      'a conflict that CI hides in the headline',
      { headline: 'ci-failed', merge: blockedBy('conflict', 'changes-requested') },
      'Nie można zmergować: konflikt z main',
      'first',
      'attention',
    ],
    [
      'a review that asks for changes',
      { headline: 'ci-failed', merge: blockedBy('changes-requested') },
      'Review wymaga zmian',
      'first',
      'attention',
    ],
    ['conversations', { headline: 'conversations' }, 'Nierozwiązane rozmowy', 'first', 'attention'],
    [
      'a block of the host',
      { headline: 'blocked', merge: blockedBy('other') },
      'GitHub blokuje merge',
      'first',
      'attention',
    ],
    ['a branch behind', { headline: 'behind' }, 'Branch w tyle za main', 'second', 'attention'],
    ['a review that is awaited', { headline: 'review' }, 'Czeka na review', 'second', 'waits'],
    ['the queue', { headline: 'queued' }, 'W kolejce merge', 'second', 'waits'],
    [
      'a draft with a conflict',
      { headline: 'conflict', draft: true, merge: blockedBy('conflict', 'draft') },
      'Draft · Nie można zmergować: konflikt z main',
      'first',
      'attention',
    ],
    [
      'a draft with running checks',
      { headline: 'ci-running', draft: true, merge: blockedBy('draft') },
      'Draft',
      'second',
      'state',
    ],
    ['a draft alone', { headline: undefined, draft: true }, 'Draft', 'second', 'state'],
  ])('%s', (_what, pull, text, line, icon) => {
    // Alone it has its own icon and no period.
    expect(said(pullOf(pull))).toEqual([icon, text]);
    const isBehind = { status: statusOf(previewOf({ behind: 1 })) };
    expect(said(pullOf({ ...pull, headCommit: BASE }), { ...waiting, ...isBehind })).toEqual(
      line === 'first' ? [icon, `${text}.`, LEAVES_OUT] : ['attention', LEAVES_OUT, `${text}.`],
    );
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
    const pull = pullOf({ headline: 'ci-failed', ci: ciOf('failed', 4), headCommit: BASE });

    expect(shown(pull, waiting, { locale: 'en' })).toEqual({
      ci: 'CI failed · 1 of 5 checks failed',
      said: ['attention', 'The PR leaves out 2 commits and 3 files.'],
    });
  });
});

describe('a pull request that can be merged', () => {
  it('is green only when the host has everything there is', () => {
    expect(said(pullOf())).toEqual(['ready', 'PR gotowy do merge']);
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

  it('is not green while the Specification is being closed', () => {
    expect(said(pullOf(), {}, { isClosing: true })).toEqual([
      'passed',
      'Wersja na GitHubie jest gotowa do merge',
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
      const other = pullOf({ headline, ci: ciOf('passed'), headCommit: shaOf('older') });

      expect(shown(other)).toEqual({
        outdated: ['info', 'Stan PR dotyczy innego commita niż ten na origin.'],
      });
      // What is here and not in it is known all the same.
      expect(shown(other, { git: waiting.git }).said).toEqual([
        'attention',
        'PR nie obejmuje 3 niezacommitowanych plików.',
      ]);
    },
  );

  it('says what helps, unless a fetch runs already', () => {
    const other = pullOf({ headCommit: shaOf('older') });

    expect(shown(other, {}, { fetch: 'allowed' })).toEqual({
      outdated: ['info', 'Stan PR dotyczy innego commita niż origin. Zrób fetch.'],
    });
    expect(shown(other, {}, { fetch: 'running' })).toEqual({
      outdated: ['reading', 'Sprawdzanie stanu PR…'],
    });
  });

  it('does not say that checks passed when nobody knows which commit was pushed', () => {
    const other = pullOf({
      headline: 'ci-passed',
      ci: ciOf('passed'),
      headCommit: shaOf('older'),
    });

    expect(shown(other, { remote: undefined, isRemoteRead: false })).toEqual({});
  });

  it('says nothing of the old version after a push, until the host has the pushed commit', () => {
    const before = pullOf({ headCommit: shaOf('older'), ci: ciOf('passed') });

    expect(shown(before, waiting, { pushed: 'reading' })).toEqual({
      outdated: ['reading', 'Oczekiwanie na CI nowego commita'],
    });
    expect(shown(before, {}, { pushed: 'failed' })).toEqual({
      outdated: ['info', 'To stan PR sprzed pusha.'],
    });
    expect(said(pullOf(), {}, { pushed: 'reading' })?.[0]).toBe('ready');

    const created = pullOf({ headCommit: undefined, headline: undefined });
    expect(shown(created, {}, { pushed: 'reading' }).outdated?.[0]).toBe('reading');
    expect(shown(created, {}, { pushed: 'failed' })).toEqual({});
  });
});

describe('CI of a commit that was just pushed', () => {
  const older = shaOf('older');
  const before = pullOf({ headCommit: older, ci: ciOf('passed') });
  const EARLIER = `Poprzedni commit ${older.slice(0, 7)}: CI przeszło`;

  it('is waited for while the host still has the commit before, whose result is only the earlier one', () => {
    const waits = ['reading', 'Oczekiwanie na CI nowego commita'];

    expect(awaited(before, { pushed: 'reading', hasPushed: true })).toEqual([...waits, EARLIER]);
    // Nobody knows that there will be checks.
    for (const ci of [undefined, ciOf('none', 0)]) {
      expect(awaited(pullOf({ headCommit: older, ci }), { pushed: 'reading' })).toEqual([
        'reading',
        'Sprawdzanie stanu PR…',
      ]);
    }
  });

  it('is waited for when the host has the commit and none of its checks started', () => {
    const started = (result: Ci['result']) => pullOf({ ci: ciOf(result, 0) });
    const waits = ['reading', 'Oczekiwanie na CI nowego commita'];

    expect(awaited(started('not-started'), { hasPushed: true })).toEqual(waits);
    expect(shown(started('not-started'), {}, { hasPushed: true }).ci).toBe(waits[1]);
    expect(awaited(started('running'), { hasPushed: true })).toBeUndefined();
    // Of a commit that was not pushed from here it says what the host says.
    expect(awaited(started('not-started'))).toBeUndefined();
  });

  it('is not promised after a push by somebody else, or when the host did not follow', () => {
    expect(awaited(before)).toEqual([
      'info',
      'Stan PR dotyczy innego commita niż ten na origin.',
      // It can be the newer one.
      EARLIER.replace('Poprzedni commit', 'Commit'),
    ]);
    expect(awaited(before, { pushed: 'failed' })).toEqual([
      'info',
      'To stan PR sprzed pusha.',
      EARLIER,
    ]);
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

    // Nothing is asked of anybody for them.
    expect(said(pullOf({ headCommit: BASE }), { remote: remoteOf({ unpushed }) })).toEqual([
      'info',
      'PR nie obejmuje 1 commita (tylko pliki SpecFlow).',
      'Wersja na GitHubie jest gotowa do merge.',
    ]);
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

describe('the confirmation of a merge', () => {
  /** `there`: the pull request as the host has it now, where it is not the one the dialog shows. */
  function facts(reads: Partial<RepositoryReads>, dialog: ChangeRequest, there = dialog) {
    const { t } = createSpecFlowI18n('pl');
    const list = requestsOf([there]);
    const { leftOut, outdated, readiness } = mergeFacts(
      modelOf(readsOf({ requests: list, ...reads })),
      { shown: dialog, pull: there },
      { list, fetch: 'allowed' },
      'unknown',
    );

    return {
      leftOut: typeof leftOut === 'object' ? leftOut.icon : leftOut,
      outdated: outdated && translateMessage(t, outdated.first, 'pl').replaceAll('\u00a0', ' '),
      readiness: readiness?.icon,
    };
  }

  const OTHER = 'Stan PR dotyczy innego commita niż ten na origin.';
  const theirs = shaOf('theirs');

  it('is green only for everything there is', () => {
    expect(facts({}, pullOf())).toEqual({ readiness: 'ready' });
    expect(facts({ git: gitOf({ files: filesOf('a') }) }, pullOf())).toEqual({
      leftOut: 'attention',
      readiness: 'passed',
    });
    expect(facts({ isRemoteRead: false }, pullOf())).toEqual({
      leftOut: 'unknown',
      readiness: 'passed',
    });
  });

  it('says that somebody pushed while it was open, whoever knows it first', () => {
    const remote = remoteOf({ origin: chain(1, { head: theirs }) });
    const updated = pullOf({ headCommit: theirs });
    // The fetch and the host; the host alone, before a fetch; the fetch alone.
    expect(facts({ remote }, pullOf(), updated).outdated).toBe(OTHER);
    expect(facts({}, pullOf(), updated).outdated).toBe(OTHER);
    expect(facts({ remote }, pullOf()).outdated).toBe(OTHER);
  });
});
