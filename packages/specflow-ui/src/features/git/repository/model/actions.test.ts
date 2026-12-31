import { describe, expect, it } from 'vitest';
import type { BranchUpdateBlocker, BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../i18n';
import { message, translateMessage, type Message } from '../../../../i18n/message';
import {
  HEAD,
  PAGE_BRANCH,
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  previewOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  statusOf,
} from '../reads.stories-support';
import {
  pageActions,
  withClosing,
  type ActionId,
  type PageActions,
  type PageProgress,
  type Upstream,
} from './actions';
import { modelOf, type BranchReads, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');
const say = (text: Message) => translateMessage(pl.t, text, 'pl').replaceAll('\u00a0', ' ');

/** A merge with the branch of the same name on the remote. */
const upstreamOf = (blockers: BranchUpdateBlocker[] = [], mergedUnknown = false) =>
  previewOf({
    integration: { branch: PAGE_BRANCH, source: 'upstream', remote: 'origin', commit: HEAD },
    blockers,
    ...(mergedUnknown ? { mergedUnknown: true } : {}),
  });

function actionsOf(
  overrides: Partial<RepositoryReads>,
  progress?: PageProgress,
  upstream?: Upstream,
) {
  const reads = readsOf(overrides);

  return pageActions(modelOf(reads), reads, progress, upstream);
}

/** What a person reads: the reason where one is given. */
const worded = ({ cause, states }: PageActions) =>
  ({
    cause: cause && say(cause.text),
    ...Object.fromEntries(
      Object.entries(states).map(([id, state]) => [
        id,
        state.kind === 'held' && state.reason ? say(state.reason) : state.kind,
      ]),
    ),
  }) as { cause: string | undefined } & Partial<Record<ActionId, string>>;

function decided(
  overrides: Partial<RepositoryReads>,
  progress: PageProgress = {},
  upstream: Upstream = { preview: upstreamOf(), isFailed: false },
) {
  return worded(actionsOf(overrides, progress, upstream));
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

const origin = chain(2, { head: 'f'.repeat(40) });
const diverged = { remote: remoteOf({ origin, unpushed: chain(1) }) };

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
    const nothing = {
      ...waiting,
      remote: remoteOf({
        unpushed: chain(1),
        can: { fetch: true, push: false, pull: false, pullIntegration: false },
      }),
      status: statusOf(previewOf({ behind: 3 }), false),
      requests: requestsOf([pullOf()], { can: { push: false, merge: false } }),
    };
    // Somebody who may commit does not only look.
    expect(decided(nothing)).toEqual({
      cause: undefined,
      commit: 'ready',
      push: 'Nie masz uprawnienia do pusha. Nadaje je właściciel projektu.',
      update: 'Nie masz uprawnienia do aktualizacji brancha. Nadaje je właściciel projektu.',
    });
    const can = { fetch: true, push: false, pull: true, pullIntegration: true };
    expect(decided({ remote: remoteOf({ unpushed: chain(1), can }) }).push).toBe(
      'Nie masz uprawnienia do pusha. Nadaje je właściciel projektu.',
    );
    expect(decided({ ...nothing, git: { ...dirty, canCommit: false } })).toEqual({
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
      cause: undefined,
      commit: 'Commit będzie możliwy po zakończeniu aktualizacji.',
      push: 'Push będzie możliwy po zakończeniu aktualizacji.',
      update: 'running',
    });
  });

  it('gives the reasons of a merge with the remote only where both sides have commits', () => {
    const preview = upstreamOf([blocker('spec-records-changed')]);
    const own = { preview, isFailed: false };
    expect(decided({ remote: remoteOf({ origin }) }, {}, own).pull).toBe('ready');
    expect(decided(diverged, {}, own).pull).toBe(
      `W origin/${PAGE_BRANCH} zmieniły się pliki SpecFlow tej specyfikacji. Zrób merge w Gicie.`,
    );
    // What is unknown of main says nothing of this merge, and the other way round.
    expect(
      decided({ ...diverged, status: statusOf(previewOf({ mergedUnknown: true })) }, {}, own).pull,
    ).not.toContain('być może');
    expect(
      decided(
        diverged,
        {},
        {
          preview: upstreamOf([blocker('spec-records-changed')], true),
          isFailed: false,
        },
      ).pull,
    ).toContain('być może');
  });

  it('starts no merge with the remote before the two were compared', () => {
    expect(decided(diverged, {}, { preview: undefined, isFailed: false }).pull).toBe('held');
    expect(decided(diverged, {}, { preview: undefined, isFailed: true }).pull).toBe(
      'Nie udało się porównać brancha z origin.',
    );
    expect(
      actionsOf(diverged, {}, { preview: undefined, isFailed: true }).states.pull,
    ).toMatchObject({ wayOut: { kind: 'compare' } });
  });

  it('leads to what a reason names', () => {
    const working = blocker('agent-turn', {
      holder: { kind: 'external', operationId: 'o', ownerId: 'session-1', phase: 'dispatched' },
    });
    const session = { kind: 'session', sessionId: 'session-1' };
    const agent = actionsOf({
      git: { ...dirty, waits: { commit: 'agent-working' } },
      remote: remoteOf({ unpushed: chain(2), blockers: [working] }),
    });
    expect(agent.cause?.wayOut).toEqual(session);
    expect(
      actionsOf({ ...waiting, remote: remoteOf({ unpushed: chain(2), blockers: [AGENT] }) }).cause,
    ).not.toHaveProperty('wayOut');

    const failed = [blocker('document-commits-failed', { count: 1 })];
    expect(
      actionsOf({ status: statusOf(previewOf({ behind: 3, blockers: failed })) }).states.update,
    ).toMatchObject({ wayOut: { kind: 'documents' } });
    expect(
      actionsOf({ git: { ...dirty, waits: { commit: 'document-commit-failed' } } }).states.commit,
    ).toMatchObject({ wayOut: { kind: 'documents' } });
  });

  it('offers nothing for a closed Specification', () => {
    const open = actionsOf({ git: dirty });
    expect(Object.keys(open.states)).toContain('commit');

    expect(actionsOf({ git: dirty, close: 'done' }).states).toEqual({});
  });

  it('says that the Specification is being closed, whatever holds the checkout', () => {
    const { cause, states } = actionsOf({
      git: { ...dirty, waits: { commit: 'agent-working' } },
      status: statusOf(previewOf({ behind: 1, blockers: [blocker('operation-in-progress')] })),
      close: 'going-on',
    });

    expect(states).toEqual({});
    expect(cause && say(cause.text)).toBe('Trwa zamykanie specyfikacji.');
    expect(cause?.wayOut).toEqual({ kind: 'overview' });

    const held = actionsOf({ git: dirty, close: 'going-on' });
    expect(held.mayMerge).toBe(false);
    const line = { text: message('git.next.closing.review', { request: 'PR #90' }) };
    expect(withClosing(held, { line, tone: 'waits' }).cause).toEqual({
      kind: 'closing-waits',
      text: line.text,
      wayOut: { kind: 'overview' },
    });
    expect(withClosing(held, { line, tone: 'failed' }).cause?.kind).toBe('closing-failed');
    // Any other cause says itself what it is.
    const other = actionsOf({ git: { ...dirty, waits: { commit: 'agent-working' } } });
    expect(withClosing(other, { line })).toEqual(other);
  });

  it('does not offer a commit to somebody who may not make one', () => {
    const git = { ...dirty, canCommit: false };

    expect(decided({ git }).commit).toBe(
      'Nie masz uprawnienia do commita. Nadaje je właściciel projektu.',
    );
    // Before what it waits for: that ends, and the right does not come with it.
    expect(
      decided({ git: { ...git, waits: { commit: 'document-commit-failed' } } }).commit,
    ).toMatch(/^Nie masz uprawnienia/);
  });
});

/** What the page of a branch by its name reads: of the checkout only what Git says. */
function namedOf(
  { git = {}, ...overrides }: Partial<Omit<BranchReads, 'git'>> & { git?: object },
  progress?: PageProgress,
) {
  const reads: BranchReads = {
    ...readsOf(),
    ...overrides,
    ref: { branch: PAGE_BRANCH },
    git: { canViewWorktree: true, branch: PAGE_BRANCH, head: HEAD, files: [], ...git },
  };

  return worded(pageActions(modelOf(reads), reads, progress));
}

const unpushed = (...kinds: BranchUpdateBlocker['kind'][]) =>
  remoteOf({ unpushed: chain(1), blockers: kinds.map((kind) => blocker(kind)) });
const toPull = (more: Parameters<typeof remoteOf>[0] = {}) => ({
  remote: remoteOf({ origin, ...more }),
  requests: requestsOf([pullOf()]),
});

describe('what the page of a branch by its name can change', () => {
  it('sends, updates and opens, and commits nothing', () => {
    expect(
      namedOf({
        git: { files: filesOf('a', 'b') },
        remote: unpushed(),
        status: statusOf(previewOf({ behind: 3, blockers: [blocker('uncommitted-changes')] })),
        requests: requestsOf([], { create: 'available' }),
      }),
    ).toEqual({
      cause: undefined,
      push: 'ready',
      update: 'Najpierw zacommituj 2 pliki albo zrób stash.',
      create: 'ready',
    });
  });

  it('updates unless it is known to stop at a conflict, or everything of it is in main', () => {
    const behind = (more: Partial<BranchUpdatePreview> = {}) =>
      statusOf(previewOf({ behind: 3, ...more }));
    const conflicts = { state: 'exact' as const, paths: ['a.ts'], total: 1 };
    const requests = requestsOf([], { create: 'update-first' });
    const first = { status: behind(), requests };
    expect(namedOf({ ...first, comparison: comparisonOf() })).toEqual({
      cause: undefined,
      update: 'ready',
      create: 'Najpierw zaktualizuj branch.',
    });
    expect(namedOf({ ...first, comparison: comparisonOf({ conflicts }) })).toEqual({
      cause: undefined,
      create: 'Najpierw zaktualizuj branch w Gicie.',
    });
    // Neither ends by waiting.
    for (const kind of ['merge-settings', 'git-too-old'] as const) {
      expect(namedOf({ status: behind({ blockers: [blocker(kind)] }), requests })).toEqual({
        cause: undefined,
        create: 'Najpierw zaktualizuj branch w Gicie.',
      });
    }

    // Which merge it is depends on the answer about the work that was taken back.
    const takenBack = {
      references: ['#80'],
      paths: ['a.ts'],
      count: 1,
      canKeep: true,
      remove: { consequences: [], bothSides: { count: 0, paths: [] } },
    };
    expect(
      namedOf({
        ...first,
        status: behind({ merged: { references: ['#80'], takenBack } }),
        comparison: comparisonOf({ conflicts }),
      }).update,
    ).toBe('ready');
    expect(namedOf({ status: statusOf(previewOf({ behind: 3 }), false) }).update).toBe(
      'Nie masz uprawnienia do aktualizacji brancha. Nadaje je właściciel projektu.',
    );
    const integration = { state: 'integrated' as const };
    expect(
      namedOf({ status: behind(), comparison: comparisonOf({ integration }) }).update,
    ).toBeUndefined();
  });

  it.each<[BranchUpdateBlocker['kind'], string]>([
    [
      'branch-protected',
      'Ustawienia projektu chronią ten branch. Push, pull i aktualizację zrób w Gicie.',
    ],
    [
      'branch-name-refused',
      'SpecFlow nie obsługuje takiej nazwy brancha. Push, pull i aktualizację zrób w Gicie.',
    ],
    [
      'specification-branch',
      'Ten branch należy do specyfikacji. Push, pull i aktualizację zrób w Gicie.',
    ],
    [
      'specifications-unknown',
      'Nie da się sprawdzić, czy branch należy do specyfikacji. Push, pull i aktualizację zrób w Gicie.',
    ],
  ])('says once why it offers nothing, and only where it would: %s', (kind, text) => {
    const requests = requestsOf([]);
    expect(namedOf({ remote: unpushed(kind), requests })).toEqual({ cause: text });
    expect(namedOf({ remote: remoteOf({ blockers: [blocker(kind)] }), requests })).toEqual({
      cause: undefined,
    });
  });

  it('waits for the folder of its worktree, a rebase and an agent', () => {
    const requests = requestsOf([], { create: 'available' });

    expect(namedOf({ remote: unpushed('worktree-missing'), requests })).toEqual({
      cause:
        'Push i nowy PR będą możliwe, gdy przywrócisz folder worktree albo usuniesz ten worktree w Gicie.',
      push: 'held',
      create: 'held',
    });
    expect(namedOf({ remote: unpushed('git-operation-in-progress'), requests }).push).toBe('held');
    // By name nobody says whether an agent still works there.
    expect(namedOf({ remote: unpushed('agent-turn'), requests }).cause).toBe(
      'Folder tego brancha jest zajęty przez agenta albo inną operację. Push i nowy PR będą możliwe, gdy się zwolni.',
    );
    // One that sends nothing does not wait for the folder.
    expect(
      namedOf({ remote: remoteOf({ blockers: [blocker('worktree-missing')] }), requests }),
    ).toEqual({ cause: undefined, create: 'ready' });
  });

  it('only moves forward, and only where it knows the worktree', () => {
    expect(namedOf(toPull())).toEqual({ cause: undefined, pull: 'ready' });
    expect(namedOf({ ...toPull(), git: { isForeign: true } })).toEqual({
      cause:
        'Ten worktree nie jest zarządzany przez SpecFlow. Pull i aktualizację zrób w nim w Gicie.',
    });
    // Neither does an update move its files; a push does not touch them.
    expect(
      namedOf({
        status: statusOf(previewOf({ behind: 3 })),
        remote: unpushed(),
        requests: requestsOf([]),
        git: { isForeign: true },
      }),
    ).toEqual({
      cause:
        'Ten worktree nie jest zarządzany przez SpecFlow. Pull i aktualizację zrób w nim w Gicie.',
      push: 'ready',
    });
    expect(namedOf({ git: { isForeign: true } }).cause).toBeUndefined();
    // No pull here would join the two, so it is said once, and nothing promises to start later.
    const apart = {
      push: 'held',
      pull: 'Branch i origin mają różne commity. Połącz je w Gicie.',
      create: 'held',
    };
    const requests = requestsOf([], { create: 'pull-first' });
    expect(namedOf({ ...toPull({ unpushed: chain(1) }), requests })).toEqual({
      cause: undefined,
      ...apart,
    });
    expect(
      namedOf({
        ...toPull({ unpushed: chain(1), blockers: [blocker('agent-turn')] }),
        requests,
      }),
    ).toEqual({
      cause: 'Folder tego brancha jest zajęty przez agenta albo inną operację.',
      ...apart,
    });
  });

  it('pulls the integration branch with the right to that, and offers nothing else', () => {
    const main = (
      canPull: boolean,
      ahead = 0,
      ...others: readonly BranchUpdateBlocker['kind'][]
    ) => ({
      listed: { isIntegration: true },
      requests: requestsOf([]),
      status: statusOf(previewOf({ ahead, behind: 2 }), false),
      remote: remoteOf({
        origin,
        ...(ahead > 0 ? { unpushed: chain(ahead) } : {}),
        blockers: [blocker('on-integration-branch'), ...others.map((kind) => blocker(kind))],
        integration: { branch: 'main', ref: 'origin/main', local: { ahead, behind: 2 } },
        can: { fetch: true, push: false, pull: false, pullIntegration: canPull },
      }),
    });

    expect(namedOf(main(true))).toEqual({ cause: undefined, pull: 'ready' });
    // The settings protect it as well, and the pull is allowed all the same.
    expect(namedOf(main(true, 0, 'branch-protected'))).toEqual({
      cause: undefined,
      pull: 'ready',
    });
    expect(namedOf(main(false))).toEqual({
      cause: undefined,
      pull: 'Nie masz uprawnienia do pulla. Nadaje je właściciel projektu.',
    });
    expect(namedOf(main(true, 1))).toEqual({ cause: undefined });
  });

  it('does not say to one who may merge that they can only look', () => {
    const can = { fetch: false, push: false, pull: false, pullIntegration: false };
    const only = (merge: boolean, pulls: Parameters<typeof requestsOf>[0]) => ({
      status: statusOf(previewOf(), false),
      remote: remoteOf({ can, unpushed: chain(1) }),
      requests: requestsOf(pulls, { can: { push: false, merge } }),
    });
    const merges =
      'Możesz tylko zmergować PR. Uprawnienia do innych zmian nadaje właściciel projektu.';

    expect(namedOf(only(true, [pullOf()]))).toEqual({ cause: merges });
    expect(namedOf(only(false, [pullOf()])).cause).toMatch(/^Możesz tylko przeglądać/);
    // Closing needs the same right.
    const headCommit = remoteOf({ unpushed: chain(1) }).branch!.remoteHead!;
    const inMain = pullOf({ headCommit, integrated: { headCommit } });
    expect(namedOf(only(true, [inMain])).cause).toMatch(/^Możesz tylko zmergować lub zamknąć PR\./);
    // Without a pull request there is nothing to merge.
    expect(namedOf(only(true, [])).cause).toMatch(/^Możesz tylko przeglądać/);
  });

  it('says that the right to create one is missing only when it is', () => {
    const shown = (withheld?: 'closing') =>
      decided({
        requests: requestsOf([], {
          can: { push: false, merge: false, ...(withheld ? { withheld } : {}) },
        }),
      });

    expect(shown().create).toMatch(/^Nie masz uprawnienia do tworzenia PR/);
    // A Close was started elsewhere, and this page has not read of it yet.
    expect(shown('closing')).toEqual({ cause: undefined });
  });

  it('tells a reader so only where something could start', () => {
    const none = {
      status: statusOf(previewOf(), false),
      requests: requestsOf([], { can: { push: false, merge: false } }),
    };
    const can = { fetch: false, push: false, pull: false, pullIntegration: false };

    expect(namedOf({ ...none, remote: remoteOf({ can, unpushed: chain(1) }) })).toEqual({
      cause: say({ key: 'git.page.cause.access' }),
    });
  });
});
