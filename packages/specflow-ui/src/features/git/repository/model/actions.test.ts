import { describe, expect, it } from 'vitest';
import type { BranchUpdateBlocker } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import {
  chain,
  filesOf,
  gitOf,
  previewOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  statusOf,
} from '../reads.stories-support';
import { pageActions, type ActionId, type PageProgress } from './actions';
import { modelOf, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');

function decided(
  overrides: Partial<RepositoryReads>,
  progress: PageProgress = {},
  upstream: readonly BranchUpdateBlocker[] = [],
) {
  const reads = readsOf(overrides);
  const { cause, states } = pageActions(modelOf(reads), reads, progress, upstream);

  return {
    cause: cause && translateMessage(pl.t, cause.text, 'pl'),
    ...Object.fromEntries(
      Object.entries(states).map(([id, state]) => [
        id,
        state.kind === 'held' && state.reason
          ? translateMessage(pl.t, state.reason, 'pl')
          : state.kind,
      ]),
    ),
  } as { cause: string | undefined } & Partial<Record<ActionId, string>>;
}

const blocker = (kind: BranchUpdateBlocker['kind'], more: Partial<BranchUpdateBlocker> = {}) => ({
  kind,
  summary: 'Summary.',
  reason: 'Reason.',
  remedy: 'Remedy.',
  ...more,
});
const AGENT = blocker('agent-turn');
const dirty = gitOf({ files: filesOf('a', 'b'), waits: { close: 'uncommitted-files' } });
const waiting = {
  git: dirty,
  remote: remoteOf({ unpushed: chain(2) }),
  status: statusOf(previewOf({ behind: 3 })),
  requests: requestsOf([pullOf()]),
};

describe('what the page can change', () => {
  it('offers each action with what it acts on, and no other', () => {
    expect(decided({ requests: requestsOf([pullOf()]) })).toEqual({ cause: undefined });
    expect(decided(waiting)).toEqual({
      cause: undefined,
      commit: 'ready',
      push: 'ready',
      update: 'ready',
    });
  });

  it('says once that an agent works, with everything that waits for it', () => {
    expect(
      decided({
        git: { ...dirty, waits: { commit: 'agent-working' } },
        remote: remoteOf({ unpushed: chain(2), blockers: [AGENT] }),
        status: statusOf(
          previewOf({ behind: 3, blockers: [AGENT, blocker('uncommitted-changes')] }),
        ),
        requests: requestsOf([], { create: 'agent-working' }),
      }),
    ).toEqual({
      cause:
        'Agent pracuje. Commit, push, aktualizacja brancha i nowy PR będą możliwe, gdy skończy.',
      commit: 'held',
      push: 'held',
      update: 'held',
      create: 'held',
    });
  });

  it('says that an agent works although nothing waits for it yet', () => {
    expect(
      decided({
        git: gitOf({ waits: { commit: 'agent-working' }, holder: 'agent' }),
        requests: requestsOf([pullOf()]),
      }),
    ).toEqual({ cause: 'Agent pracuje i może dodać kolejne zmiany.' });
  });

  it('names a Git operation started outside SpecFlow, and only what it holds', () => {
    expect(
      decided({
        git: {
          ...dirty,
          operation: { kind: 'rebase', startedBy: 'git' },
          waits: { commit: 'git-operation-in-progress' },
        },
      }).cause,
    ).toBe('Trwa rebase. Commit będzie możliwy, gdy zakończysz to w Gicie.');
  });

  it('asks for a commit or a stash before an update', () => {
    expect(
      decided({
        ...waiting,
        status: statusOf(
          previewOf({
            behind: 3,
            blockers: [blocker('uncommitted-changes', { paths: ['a', 'b'] })],
          }),
        ),
      }).update,
    ).toBe('Najpierw zacommituj 2 pliki albo zrób stash.');
  });

  it.each([
    ['document-commit-failed', 'Commit dokumentu się nie udał. Ponów go w Dokumentach.'],
    ['held-suspension', 'Agent przerwał pracę i czeka na Twoją decyzję w sesji.'],
    ['other-specification', 'Te pliki należą do innej specyfikacji. Zacommituj je tam.'],
    ['uncommitted-files', 'ready'],
  ] as const)('tells why a commit waits: %s', (commit, text) => {
    expect(decided({ git: { ...dirty, waits: { commit } } }).commit).toBe(text);
  });

  it('sends a commit of too many files to Git', () => {
    expect(decided({ git: { ...dirty, incompleteCause: 'too-many-files' } }).commit).toBe(
      'Zmieniło się ponad 500 plików, a tylu SpecFlow nie sprawdzi. Zrób commit w Gicie.',
    );
  });

  it('puts a pull before a push and a new pull request', () => {
    expect(
      decided({
        remote: remoteOf({ unpushed: chain(1), origin: chain(2, { head: 'f'.repeat(40) }) }),
        requests: requestsOf([], { create: 'pull-first' }),
      }),
    ).toMatchObject({
      push: 'Najpierw zrób pull: origin ma 2 nowe commity.',
      pull: 'ready',
      create: 'Najpierw zrób pull: origin ma 2 nowe commity.',
    });
  });

  it('tells how to push without a remote, and where a new pull request needs one', () => {
    expect(
      decided({
        remote: { remote: null },
        requests: { status: 'unavailable', reason: 'no-remote' },
      }),
    ).toEqual({
      cause: undefined,
      push: 'Nie skonfigurowano remote. Dodasz go w Gicie: git remote add.',
      create: 'Nie skonfigurowano remote na GitHubie.',
    });
  });

  it('says nothing of pull requests where they are switched off', () => {
    expect(
      decided({ requests: { status: 'unavailable', reason: 'switched-off' } }).create,
    ).toBeUndefined();
  });

  it('names a missing right at its action, and a reader without any at the top', () => {
    const can = { fetch: true, push: false, pull: true, pullIntegration: true };
    expect(decided({ remote: remoteOf({ unpushed: chain(1), can }) }).push).toBe(
      'Nie masz uprawnienia do pusha. Nadaje je właściciel projektu.',
    );
    expect(
      decided({
        ...waiting,
        remote: remoteOf({ unpushed: chain(1), can: { ...can, pull: false } }),
        status: statusOf(previewOf({ behind: 3 }), false),
        requests: requestsOf([pullOf()], { can: { push: false, merge: false } }),
      }),
    ).toEqual({
      cause: 'Możesz tylko przeglądać. Uprawnienia do zmian nadaje właściciel projektu.',
      commit: 'held',
      push: 'held',
      update: 'held',
    });
  });

  it('lets nothing start from what was read before the last operation', () => {
    expect(decided(waiting, { running: 'push' })).toMatchObject({
      push: 'running',
      commit: 'Commit będzie możliwy po zakończeniu pusha.',
      update: 'Aktualizacja będzie możliwa po zakończeniu pusha.',
    });
    expect(decided(waiting, { waiting: new Set(['push', 'update'] as const) })).toMatchObject({
      push: 'held',
      update: 'held',
    });
    expect(decided(waiting, { isOld: true }).update).toBe(
      'Aktualizacja będzie możliwa po odświeżeniu danych.',
    );
    expect(decided(waiting, { running: 'update' })).toMatchObject({
      cause: 'Trwa aktualizacja brancha. Commit i push będą możliwe po jej zakończeniu.',
      update: 'running',
    });
  });

  it('gives the reasons of a merge with the remote only where both sides have commits', () => {
    const own = [blocker('spec-records-changed')];
    const origin = chain(2, { head: 'f'.repeat(40) });
    expect(decided({ remote: remoteOf({ origin }) }, {}, own).pull).toBe('ready');
    expect(decided({ remote: remoteOf({ origin, unpushed: chain(1) }) }, {}, own).pull).toContain(
      'zapisy tej specyfikacji',
    );
  });
});
