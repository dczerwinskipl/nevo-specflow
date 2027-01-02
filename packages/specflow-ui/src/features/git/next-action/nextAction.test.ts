import {
  NOT_INTEGRATED_REASONS,
  type ChangeRequest,
  type SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import { mergeOf } from '../change-requests/changeRequests.stories-support';
import { pageActions } from '../repository/model/actions';
import { modelOf, type BranchReads, type RepositoryReads } from '../repository/model/model';
import {
  BASE,
  HEAD,
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  minutesAgo,
  previewOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  shaOf,
  statusOf,
} from '../repository/reads.stories-support';
import { nextAction, type NextFacts } from './nextAction';
import { kindOfRefusal } from './notIntegrated';

const pl = createSpecFlowI18n('pl');

function decide(reads: Partial<RepositoryReads>, more: Partial<NextFacts> = {}) {
  const all = readsOf(reads);
  const model = modelOf(all);

  return nextAction({
    unread: { files: false, others: false },
    isGitFailed: false,
    closesHere: false,
    reads: all,
    model,
    states: pageActions(model, all).states,
    now: Date.now(),
    locale: 'pl',
    ...more,
  });
}

/** `line | where it leads | what to do`, as a person reads it. */
function said(...facts: Parameters<typeof decide>) {
  const { kind, line, action } = decide(...facts);
  const to = line?.to;
  const target =
    to === undefined ? '' : to === 'branch' ? ' ›' : 'ci' in to ? ` ›CI ${to.ci ?? ''}` : ' ›host';

  return [
    kind,
    line
      ? translateMessage(pl.t, line.text, 'pl').replaceAll('\u00a0', ' ') + target.trimEnd()
      : '–',
    action ? action.do : '–',
  ];
}

const own = chain(20);
const theirs = remoteOf({ origin: chain(1, { head: 'f'.repeat(40) }) });
const records = chain(2).map((commit) => ({ ...commit, recordsOnly: true as const }));
const integrated = comparisonOf({ integration: { state: 'integrated' } });
const unknown = (reason: 'host-unread' | 'history-rewritten') =>
  comparisonOf({ integration: { state: 'unknown', reason } });
const takenBack = comparisonOf({
  integration: {
    state: 'changes',
    base: BASE,
    paths: ['a'],
    total: 1,
    takenBack: { base: BASE, paths: ['a'], total: 1, references: ['#80'] },
  },
});
const merged = pullOf({ state: 'merged', endedAt: minutesAgo(0) });
const ci = (result: NonNullable<ChangeRequest['ci']>['result']) => ({
  ci: { result, required: true, passed: 3, total: 7 },
});
const open = (overrides: Partial<ChangeRequest>) => ({
  requests: requestsOf([pullOf({ merge: mergeOf('ready'), ...overrides })]),
});
const blocked = (...blockers: Parameters<typeof mergeOf>[1] & object) => ({
  merge: mergeOf('blocked', blockers),
});
const behind = statusOf(previewOf({ behind: 5 }));
const closing = (standing?: SpecificationClosing['standing']): SpecificationClosing => ({
  operationId: '6f2cf0b5-7a53-4a59-9d0c-3f1f1b8d9a10',
  step: 'waiting',
  startedAt: minutesAgo(3),
  changeRequest: { number: 81, url: 'https://github.com/demo/rezerwacje/pull/81' },
  ...(standing ? { standing } : {}),
});
const at = minutesAgo(1);
const withoutHost = { status: 'unavailable', reason: 'unknown-host' } as const;
/** Everything of the rows below at once: the row above wins. */
const everything = {
  git: gitOf({ files: filesOf('a', 'b'), waits: { close: 'uncommitted-files' } }),
  remote: remoteOf({ unpushed: own }),
  ...open({}),
};

describe('the next action of finished work', () => {
  it.each<[string, Parameters<typeof decide>, string[]]>([
    // 1–3: the closing itself
    [
      'a closing waits for CI',
      [everything, { closing: closing({ kind: 'ci-running', at }) }],
      ['closing', 'PR #81 z archiwum czeka na CI ›host', '–'],
    ],
    [
      'its CI failed',
      [{}, { closing: closing({ kind: 'ci-failed', at }) }],
      ['closing', 'CI w PR #81 z archiwum nie przeszło', 'open-request'],
    ],
    [
      'the host is silent for the third time',
      [{}, { closing: closing({ kind: 'ci-running', at, failedLooks: 3 }) }],
      ['closing', 'GitHub nie odpowiada', 'resume-closing'],
    ],
    [
      'the archived files changed',
      [{}, { closing: closing({ kind: 'files-changed', at }) }],
      ['closing', 'Pliki specyfikacji zmieniły się', 'cancel-closing'],
    ],
    [
      'the person lost the right',
      [{}, { closing: closing({ kind: 'not-allowed', at }) }],
      ['closing', 'Osoba, która zamykała, nie ma już uprawnień', 'take-closing'],
    ],
    [
      'closed, local main has commits of its own',
      [{}, { closing: closing({ kind: 'main-not-level', at, reason: 'own-commits', count: 2 }) }],
      ['main-not-level', 'W lokalnym main są 2 niewypchnięte commity', 'open-project'],
    ],
    // 4–6: the checkout
    [
      'an unfinished operation, also while its agent works',
      [
        {
          ...everything,
          git: gitOf({
            operation: { kind: 'rebase', startedBy: 'git' },
            waits: { close: 'git-operation-in-progress', commit: 'agent-working' },
          }),
        },
      ],
      ['git-operation', 'Trwa rebase ›', 'open-branch'],
    ],
    [
      'an agent works',
      [{ ...everything, git: gitOf({ waits: { close: 'agent-working' } }) }],
      ['agent-working', 'Agent pracuje ›', '–'],
    ],
    [
      'the checkout could not be read, and a Close merges here',
      [{}, { closesHere: true, isGitFailed: true }],
      ['unread', 'Nie udało się odczytać stanu brancha', 'read-again'],
    ],
    [
      'the checkout could not be read, and everything was integrated',
      [{ comparison: integrated }, { isGitFailed: true }],
      ['unread', 'Nie udało się odczytać stanu brancha', 'read-again'],
    ],
    [
      'the checkout has another commit than the comparison',
      [{ comparison: integrated }, { old: 'reading' }],
      ['reading', '–', '–'],
    ],
    [
      'the read after an operation failed',
      [open({ headline: 'ready' }), { old: 'failed' }],
      ['unread', 'Nie udało się odczytać stanu brancha', 'read-again'],
    ],
    ['uncommitted files', [everything], ['uncommitted', '2 niezacommitowane pliki ›', 'commit']],
    [
      'uncommitted files without the right to commit',
      [
        {
          git: gitOf({
            files: filesOf('a'),
            waits: { close: 'uncommitted-files' },
            canCommit: false,
          }),
        },
      ],
      ['uncommitted', '1 niezacommitowany plik ›', 'open-branch'],
    ],
    // 7: a Close without a pull request
    ['a Close that merges here', [{}, { closesHere: true }], ['close-here', '–', 'close']],
    [
      'the same with an open pull request',
      [open({ headline: 'ready' }), { closesHere: true }],
      ['request-open', 'Pull request #80 · Gotowy do merge ›CI 80', 'merge'],
    ],
    // 8, 9: what is not known
    ['the first reads', [{}, { unread: { files: false, others: true } }], ['reading', '–', '–']],
    [
      'the host is silent',
      [
        {
          requests: requestsOf([pullOf()], { failure: { kind: 'unreachable' } }),
          comparison: integrated,
        },
      ],
      ['host-unread', 'GitHub nie odpowiada. ›CI', 'read-again'],
    ],
    [
      'nobody is signed in',
      [
        {
          requests: requestsOf([], {
            failure: { kind: 'no-credentials', signIn: { command: 'gh auth login' } },
          }),
        },
      ],
      ['host-unread', 'Zaloguj się do GitHub CLI. ›CI', 'read-again'],
    ],
    // 10
    [
      'everything is integrated',
      [{ comparison: integrated, requests: requestsOf([merged], { create: 'nothing-new' }) }],
      [
        'integrated',
        expect.stringMatching(/^Pull request #80 · Zmergowany dziś o .* ›CI 80$/),
        'close',
      ],
    ],
    [
      'everything is integrated, and an open one still waits for CI',
      [{ comparison: integrated, ...open(ci('running')) }],
      ['integrated', 'Cała praca jest już w main ›CI 80', 'close'],
    ],
    [
      'everything is integrated but the files of the checkout, with an open one',
      [{ ...everything, comparison: integrated }],
      ['uncommitted', '2 niezacommitowane pliki ›', 'commit'],
    ],
    [
      'all but newer records, which are not pushed',
      [
        {
          comparison: integrated,
          remote: remoteOf({ unpushed: records }),
          requests: requestsOf([merged], { create: 'nothing-new' }),
        },
      ],
      ['integrated', expect.stringContaining('Zmergowany'), 'close'],
    ],
    [
      'integrated here, with newer work on the remote',
      [
        {
          comparison: integrated,
          remote: theirs,
          requests: requestsOf([merged], { create: 'pull-first' }),
        },
      ],
      ['pull-first', 'Branch na origin ma nowe commity ›', 'pull'],
    ],
    [
      'integrated, with commits on the remote that the host finds in main',
      [
        {
          comparison: integrated,
          remote: theirs,
          requests: requestsOf([merged], { create: 'nothing-new' }),
        },
      ],
      ['integrated', expect.stringContaining('Zmergowany'), 'close'],
    ],
    [
      'the same on a host without an API',
      [{ comparison: integrated, remote: theirs, requests: withoutHost }],
      ['pull-first', 'Branch na origin ma nowe commity ›', 'pull'],
    ],
    [
      'everything is integrated, and the list could not be read again',
      [
        {
          comparison: integrated,
          requests: requestsOf([merged], { create: 'nothing-new' }),
          arePullsRead: false,
        },
      ],
      ['integrated', expect.stringContaining('Zmergowany'), 'close'],
    ],
    // 11, 12
    [
      'an open one leaves out new code',
      [{ remote: remoteOf({ unpushed: own }), ...open({ headline: 'ready' }) }],
      ['push-first', 'Pull request #80 nie obejmuje 20 commitów ›', 'push'],
    ],
    [
      'an open one leaves out commits that another branch of the remote has',
      [
        {
          remote: remoteOf({
            branch: {
              ...remoteOf().branch!,
              state: 'to-push',
              ahead: 2,
              missing: { code: 2, records: 0 },
            },
          }),
          ...open({ headline: 'ready' }),
        },
      ],
      ['push-first', 'Pull request #80 nie obejmuje 2 commitów ›', 'push'],
    ],
    [
      'both it and the branch have commits the other does not',
      [
        {
          remote: remoteOf({ origin: chain(1, { head: 'f'.repeat(40) }), unpushed: chain(1) }),
          ...open({ headline: 'ready' }),
        },
      ],
      ['pull-first', 'Branch na origin ma nowe commity ›', 'open-branch'],
    ],
    ...(['arePullsRead', 'isRemoteRead'] as const).map(
      (read): [string, Parameters<typeof decide>, string[]] => [
        `an open one that was ready before a failed read: ${read}`,
        [{ ...open({ headline: 'ready' }), [read]: false }],
        ['unread', 'Nie udało się odczytać stanu brancha', 'read-again'],
      ],
    ),
    [
      'an open one leaves out only records',
      [
        {
          remote: remoteOf({ unpushed: records }),
          ...open({ headline: 'ready', headCommit: BASE }),
        },
      ],
      [
        'request-open',
        'Pull request #80 · Wersja na GitHubie jest gotowa do merge ›CI 80',
        'merge',
      ],
    ],
    [
      'one that is ready has a commit that was not pulled',
      [{ remote: theirs, ...open({ headline: 'ready', headCommit: 'f'.repeat(40) }) }],
      [
        'request-open',
        'Pull request #80 · Wersja na GitHubie jest gotowa do merge ›CI 80',
        'merge',
      ],
    ],
    // 13–16
    [
      'the branch is behind, although CI runs',
      [
        {
          status: behind,
          ...open({ ...blocked({ kind: 'behind' }), ...ci('running'), headline: 'ci-running' }),
        },
      ],
      ['request-open', 'Pull request #80 · Branch w tyle za main ›CI 80', 'update'],
    ],
    [
      'an open one into another branch does not bring the work to main',
      [open({ headline: 'ready', base: 'release' })],
      ['request-missing', '7 commitów nie ma w main ›', 'open-branch'],
    ],
    [
      'the same where a Close merges here',
      [open({ headline: 'ready', base: 'release' }), { closesHere: true }],
      ['close-here', '–', 'close'],
    ],
    [
      'CI runs',
      [open({ ...blocked(), ...ci('running'), headline: 'ci-running' })],
      ['request-open', 'Pull request #80 · CI w toku ›CI 80', 'open-ci'],
    ],
    [
      'CI failed',
      [open({ ...blocked(), ...ci('failed'), headline: 'ci-failed' })],
      ['request-open', 'Pull request #80 · CI nie przeszło ›CI 80', 'open-ci'],
    ],
    [
      'a review is missing',
      [open({ ...blocked({ kind: 'review' }), ...ci('passed'), headline: 'review' })],
      ['request-open', 'Pull request #80 · Czeka na review ›CI 80', 'open-request'],
    ],
    [
      'a draft',
      [open({ ...blocked({ kind: 'draft' }), draft: true })],
      ['request-open', expect.stringContaining('Draft'), 'mark-ready'],
    ],
    [
      'ready, and this person may not merge',
      [
        {
          requests: requestsOf([pullOf({ merge: mergeOf('ready') })], {
            can: { push: true, merge: false },
          }),
        },
      ],
      ['request-open', 'Pull request #80 · Wersja na GitHubie jest gotowa do merge ›CI 80', '–'],
    ],
    [
      'the host has not seen the push yet',
      [open({ headCommit: shaOf('older'), ...ci('passed') }), { afterPush: { pushed: 'reading' } }],
      ['request-open', 'Pull request #80 · Oczekiwanie na CI nowego commita ›CI 80', 'open-ci'],
    ],
    [
      'no check of the push has started',
      [open(ci('not-started')), { afterPush: { hasPushed: true } }],
      ['request-open', 'Pull request #80 · Oczekiwanie na CI nowego commita ›CI 80', 'open-ci'],
    ],
    [
      'the host speaks about another commit',
      [open({ headline: 'ready', headCommit: BASE })],
      ['request-open', 'Stan PR dotyczy innego commita niż ten na origin. ›CI 80', 'open-branch'],
    ],
    // 17, 18
    [
      'work after the merge, and main moved',
      [{ status: behind, requests: requestsOf([merged], { create: 'update-first', behind: 5 }) }],
      ['update-first', '7 commitów nie ma w main ›', 'update'],
    ],
    [
      'the branch on the remote is newer',
      [
        {
          remote: theirs,
          requests: requestsOf([], { create: 'pull-first' }),
        },
      ],
      ['pull-first', 'Branch na origin ma nowe commity ›', 'pull'],
    ],
    [
      'both sides have new commits',
      [
        {
          remote: remoteOf({
            origin: chain(1, { head: 'f'.repeat(40) }),
            unpushed: chain(1),
          }),
          requests: requestsOf([], { create: 'pull-first' }),
        },
      ],
      ['pull-first', 'Branch na origin ma nowe commity ›', 'open-branch'],
    ],
    ['no pull request yet', [{}], ['request-missing', '7 commitów nie ma w main ›', 'create']],
    [
      'the same without the right to push',
      [{ requests: requestsOf([], { can: { push: false, merge: false } }) }],
      ['request-missing', '7 commitów nie ma w main ›', 'open-branch'],
    ],
    // 19
    [
      'a host without an API, not pushed',
      [{ requests: withoutHost, remote: remoteOf({ unpushed: own }) }],
      ['push-first', '7 commitów nie ma w main ›', 'push'],
    ],
    [
      'a host without an API, pushed',
      [{ requests: withoutHost }],
      ['merge-by-hand', 'Zmerguj branch do main na hoście Gita ›', 'fetch-again'],
    ],
    // Not in the table: never called integrated
    [
      'nobody can tell what is merged',
      [
        {
          status: behind,
          comparison: unknown('history-rewritten'),
          requests: requestsOf([merged], { create: 'update-first', behind: 5 }),
        },
      ],
      [
        'unknown',
        'Nie wiadomo, które zmiany są już w main: historia brancha zmieniła się po merge. ›',
        'update',
      ],
    ],
    [
      'the merge was taken back',
      [{ comparison: takenBack, requests: requestsOf([merged], { create: 'nothing-new' }) }],
      ['taken-back', 'main nie ma już zmian z #80 w 1 pliku ›', 'open-branch'],
    ],
    [
      'the merge was taken back, and main moved',
      [
        {
          status: behind,
          comparison: takenBack,
          requests: requestsOf([merged], { create: 'update-first', behind: 5 }),
        },
      ],
      ['update-first', '7 commitów nie ma w main ›', 'update'],
    ],
    [
      'this person may not see the changes',
      [
        {
          status: { ...statusOf(previewOf()), canCompare: false },
          comparison: undefined,
        },
      ],
      ['unknown', 'Nie masz dostępu do zmian ›', 'open-branch'],
    ],
    [
      'only records are missing, which are not pushed',
      [
        {
          remote: remoteOf({ unpushed: records }),
          requests: requestsOf([], { create: 'nothing-new' }),
        },
      ],
      ['push-first', '7 commitów nie ma w main ›', 'push'],
    ],
    [
      'only records are missing, and all is pushed',
      [{ requests: requestsOf([], { create: 'nothing-new' }) }],
      ['records-missing', '7 commitów nie ma w main ›', 'open-branch'],
    ],
    [
      'not integrated, with commits on the remote that the host finds in main',
      [{ remote: theirs, requests: requestsOf([], { create: 'available' }) }],
      ['request-missing', '7 commitów nie ma w main ›', 'create'],
    ],
    [
      'the branch could not be read',
      [{ remote: undefined, isRemoteRead: false, comparison: undefined }],
      ['unread', 'Nie udało się odczytać stanu brancha', 'read-again'],
    ],
  ])('%s', (_, facts, expected) => {
    expect(said(...facts)).toEqual(expected);
  });

  it('does not ask the host again before it said', () => {
    const limited = (retryAt: string) => ({
      requests: requestsOf([], { failure: { kind: 'rate-limited', retryAt } }),
    });

    expect(decide(limited(new Date(Date.now() + 60_000).toISOString())).action).toBeUndefined();
    expect(decide(limited(minutesAgo(1))).action).toEqual({ do: 'read-again' });
  });

  describe('after a merge that was asked for here', () => {
    type Run = NonNullable<NextFacts['mergeRun']>;
    const after = (progress: Run['progress'], isOverdue = false) =>
      said(open({}), { mergeRun: { progress, isOverdue } }).slice(1);

    it.each<[string, Run['progress'], string]>([
      [
        'the host did not confirm',
        { kind: 'not-confirmed' },
        'Pull request #80 · GitHub nie potwierdził merge',
      ],
      [
        'nobody could say',
        { kind: 'unknown', silent: 'specflow' },
        'Pull request #80 · Nie wiadomo, czy zmergowano',
      ],
      ['the list does not show', { kind: 'merged' }, '#80 jest zmergowany'],
    ])('looks again, and sends nothing, at one that %s', (_, progress, line) => {
      expect(after(progress)).toEqual([`${line} ›CI 80`, 'read-again']);
    });

    it('asks for nothing while it goes on, until it takes too long', () => {
      const checking = 'Sprawdzanie, czy #80 jest zmergowany… ›CI 80';

      expect(after({ kind: 'sending' })).toEqual(['Pull request #80 · Trwa merge… ›CI 80', '–']);
      expect(after({ kind: 'queued' })[1]).toBe('–');
      expect(after({ kind: 'checking' })).toEqual([checking, '–']);
      expect(after({ kind: 'checking' }, true)).toEqual([checking, 'read-again']);
    });

    it('is what the pull request waits for when it was refused', () => {
      expect(after({ kind: 'refused', refusal: { reason: 'changed' } })).toEqual(
        said(open({})).slice(1),
      );
    });
  });

  it.each(['in progress', 'being cancelled'])('names a closing that is %s', (state) => {
    const cancelling = state === 'being cancelled' ? { cancelling: true as const } : {};

    expect(said({}, { closing: { ...closing(), ...cancelling } })).toEqual([
      'closing',
      cancelling.cancelling ? 'Trwa anulowanie zamykania' : 'Sprawdzanie PR #81 z archiwum ›host',
      '–',
    ]);
  });

  it('gives every refusal of a Close an action of the screen', () => {
    expect(
      Object.fromEntries(NOT_INTEGRATED_REASONS.map((one) => [one, kindOfRefusal(one)])),
    ).toEqual({
      'no-remote': 'unread',
      'not-fetched': 'unread',
      'no-integration-branch': 'unknown',
      'signed-out': 'host-unread',
      'no-access': 'host-unread',
      'host-silent': 'host-unread',
      'request-open': 'request-open',
      'push-first': 'push-first',
      'push-blocked': 'push-first',
      'pull-first': 'pull-first',
      'update-first': 'update-first',
      'agent-working': 'agent-working',
      'request-missing': 'request-missing',
      'merge-by-hand': 'merge-by-hand',
      unknown: 'unknown',
      'taken-back': 'taken-back',
      'records-missing': 'records-missing',
      'specification-changed-in-main': 'update-first',
      'other-archive-in-main': 'update-first',
    });
  });
});

describe('the next action of a branch by its name', () => {
  /** What the page names as its next step, and which kind of answer that is. */
  function step({ git = {}, ...overrides }: Partial<Omit<BranchReads, 'git'>> & { git?: object }) {
    const reads: BranchReads = {
      ...readsOf(),
      ...open({}),
      ...overrides,
      ref: { branch: 'feature/week-view' },
      git: { canViewWorktree: true, branch: 'feature/week-view', files: [], ...git },
    };
    const model = modelOf(reads);
    const { kind, waitsFor } = nextAction({
      unread: { files: false, others: false },
      isGitFailed: false,
      closesHere: false,
      reads,
      model,
      states: pageActions(model, reads).states,
      now: Date.now(),
      locale: 'pl',
    });

    return [kind, waitsFor];
  }

  const use = (kind: 'agent-turn' | 'operation-in-progress', unpushed = own) => ({
    remote: remoteOf({
      unpushed,
      blockers: [{ kind, summary: '-', reason: '-', remedy: '-' }],
    }),
  });

  it('is what its pull request waits for, by the rule of a Specification', () => {
    expect(step({})).toEqual(['request-open', 'merge']);
    expect(step({ remote: remoteOf({ unpushed: own }) })).toEqual(['push-first', 'push']);
    expect(step({ ...open({ headline: 'ci-failed', ...ci('failed'), merge: undefined }) })).toEqual(
      ['request-open', 'ci'],
    );
  });

  it('is to close a pull request whose work is in main, also with commits that are only here', () => {
    const integrated = { headCommit: HEAD };
    expect(step(open({ integrated }))).toEqual(['request-integrated', 'close-request']);
    expect(step({ ...open({ integrated }), git: { unnamedFiles: 2 } })).toEqual([
      'request-integrated',
      'close-request',
    ]);

    // The host closes it, whatever works in the folder.
    for (const busy of [
      use('agent-turn', []),
      { git: { operation: { kind: 'rebase', startedBy: 'git' } } } as const,
    ]) {
      expect(step({ ...busy, ...open({ integrated }) })).toEqual([
        'request-integrated',
        'close-request',
      ]);
    }

    const requests = requestsOf([pullOf({ integrated })], { can: { push: true, merge: false } });
    expect(step({ requests })).toEqual(['request-integrated', undefined]);
    // Something was pushed since.
    const other = open({ integrated, headCommit: shaOf('other') });
    expect(step(other)).not.toContain('close-request');
  });

  it('counts the uncommitted files that it only knows the number of', () => {
    expect(step({ git: { unnamedFiles: 2 } })).toEqual(['uncommitted', 'commit']);
  });

  it('waits for an agent, another operation of SpecFlow and a rebase', () => {
    expect(step(use('agent-turn'))).toEqual(['agent-working', undefined]);
    expect(step(use('operation-in-progress'))).toEqual(['agent-working', undefined]);
    expect(step({ git: { operation: { kind: 'rebase', startedBy: 'git' } } })).toEqual([
      'git-operation',
      undefined,
    ]);
  });
});
