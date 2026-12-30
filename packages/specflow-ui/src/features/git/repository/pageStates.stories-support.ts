import type { BranchUpdateBlocker, ChangeRequest } from '@nevo/specflow-contracts/specs';
import { operationOf, openOf, readinessOf } from '../branch-update/BranchUpdate.stories-support';
import type { BranchCommit } from '../branch-update/api';
import type { RepositoryReads } from './model/model';
import {
  BASE,
  HEAD,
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
} from './reads.stories-support';

/** What the Runtime answers about one branch, with every commit of its lists and every file. */
export interface PageState extends RepositoryReads {
  readonly lists?: Partial<
    Record<'branch' | 'outgoing' | 'origin' | 'incoming', readonly BranchCommit[]>
  >;
  /** The files of a comparison or a commit, by its last commit; without them a few. */
  readonly changed?: Readonly<Record<string, readonly string[]>>;
  /** Reads that never answer. */
  readonly holds?: readonly ('all' | 'comparison' | 'files')[];
  /** The first push, pull or update stays at this. */
  readonly runs?: 'update';
}

const LATEST = 'feat(booking): wyłącz zajęte godziny na liście i powiedz, kto je zajął';
const FROM_MAIN = [
  'feat(rooms): lista sal z wyszukiwaniem i filtrem po wyposażeniu (#81)',
  'fix(http): przerwij zapytanie, gdy użytkownik zamknie stronę (#78)',
  'chore: zaktualizuj React do 19.2 (#77)',
];
const ON_ORIGIN = [
  'test(booking): notatka do rezerwacji nie zajmuje miejsca, gdy jest pusta',
  'feat(booking): notatka do rezerwacji',
];
const named =
  (subjects: readonly string[]) =>
  (index: number): string =>
    subjects[index % subjects.length]!;

const TWO = ['src/booking/SlotPicker.tsx', 'src/booking/slots.ts'];
const BOTH = ['src/booking/api.ts', 'src/app/routes.tsx'];
const stopped = BOTH.map((path) => ({ path, kind: 'content' as const }));
const PUSHED = shaOf('head~1');

const latest = chain(1, { base: PUSHED, subject: () => LATEST });
const incoming = chain(3, { head: TIP, subject: named(FROM_MAIN) });
const onOrigin = chain(2, {
  head: shaOf('origin/branch'),
  base: HEAD,
  subject: named(ON_ORIGIN),
});

const dirty = gitOf({ files: filesOf(...TWO), waits: { close: 'uncommitted-files' } });
const open = (overrides: Partial<ChangeRequest> = {}) =>
  requestsOf([pullOf({ headline: 'ci-passed', ...overrides })]);
/** The pull request has every commit but the last one. */
const without = (overrides: Partial<ChangeRequest> = {}) =>
  open({ headCommit: PUSHED, range: { base: BASE, head: PUSHED }, ...overrides });
const commits = { total: 149, merged: [], rest: 149 };
/** An update waits for the files on disk. */
const DIRTY_BLOCKS = {
  kind: 'uncommitted-changes',
  summary: 'There are uncommitted changes.',
  reason: 'A merge would mix with them.',
  remedy: 'Commit or stash them.',
  paths: TWO,
} satisfies BranchUpdateBlocker;
const IN_GIT = {
  kind: 'git-operation-in-progress',
  summary: 'A rebase is in progress.',
  reason: 'It changes the same files.',
  remedy: 'Finish or abort it.',
} satisfies BranchUpdateBlocker;
const preview = (more: Parameters<typeof previewOf>[0] = {}) =>
  statusOf(previewOf({ ahead: 149, ...more }));
const behind = {
  status: preview({ behind: 3 }),
  incoming: {
    range: 'incoming' as const,
    head: HEAD,
    total: 3,
    commits: [...incoming],
    canViewChanges: true,
  },
  lists: { incoming },
};
const conflicts = {
  status: preview({ behind: 3, bothSides: BOTH }),
  comparison: comparisonOf({ commits, conflicts: { state: 'exact', paths: BOTH, total: 2 } }),
};
const oneToPush = { remote: remoteOf({ unpushed: latest }), lists: { outgoing: latest } };

const stateOf = (overrides: Partial<PageState> = {}): PageState => ({
  ...readsOf({ status: preview(), comparison: comparisonOf({ commits }), requests: open() }),
  ...overrides,
});

const everything: Partial<PageState> = {
  ...behind,
  status: preview({ behind: 3, blockers: [DIRTY_BLOCKS] }),
  ...oneToPush,
  comparison: comparisonOf({ commits }),
  git: dirty,
  requests: without(),
  lists: { incoming, outgoing: latest },
};

/* As many as a large branch has. */
const DIRS = ['booking', 'calendar', 'rooms', 'reminders', 'admin/reports', 'api/routes'];
const NAMES = ['List.tsx', 'Editor.tsx', 'model.ts', 'model.test.ts', 'queries.ts', 'format.ts'];
export const manyPaths = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => {
    const dir = DIRS[Math.floor(index / 24) % DIRS.length]!;
    const part = `part-${String(Math.floor(index / 24) + 1).padStart(2, '0')}`;

    return `packages/app/src/features/${dir}/${part}/${String(index % 24)}${NAMES[index % 6]!}`;
  });
const WHAT = [
  'feat(rooms): dodaj filtr sal po wyposażeniu',
  'feat(booking): pokaż dostępność sal w widoku tygodnia z podziałem na piętra, wyposażenie i strefy czasowe uczestników spotkania oraz zajęte godziny w sąsiednich budynkach',
  'refactor(calendar): uprość nagłówek kalendarza',
  'test(booking): przetestuj formularz rezerwacji',
  'fix(rooms): popraw wyszukiwanie sal',
  'perf(calendar): przyspiesz widok miesiąca',
];
const manyIncoming = chain(312, {
  head: TIP,
  subject: (index) => `${WHAT[index % 6]!} (#${String(1409 - index)})`,
});
const manyUnpushed = chain(64, { base: PUSHED, subject: (index) => WHAT[index % 6]! });
const LONG_BRANCH =
  'nevo/nevo-18-kalendarz-rezerwacji-z-widokiem-tygodnia-i-dostepnoscia-sal-w-budynkach';
const LONG_TITLE =
  'feat(booking): kalendarz rezerwacji sal z widokiem dnia i tygodnia, listą oczekujących, sprawdzaniem wolnych godzin i przypomnieniami dla gości';
const wholeFiles = manyPaths(1200);
const manyConflicts = wholeFiles.filter((_, index) => index % 29 === 3);
const scale: Partial<PageState> = {
  git: gitOf({ branch: LONG_BRANCH }),
  changed: { [HEAD]: wholeFiles, [PUSHED]: wholeFiles },
};
const manyDirty: Partial<PageState> = {
  git: gitOf({
    branch: LONG_BRANCH,
    files: filesOf(...wholeFiles),
    waits: { close: 'uncommitted-files' },
  }),
  remote: remoteOf({ unpushed: manyUnpushed }),
};
const farBehind: Partial<PageState> = {
  status: preview({ behind: 312, bothSides: manyConflicts }),
  incoming: {
    range: 'incoming',
    head: HEAD,
    total: 312,
    commits: manyIncoming.slice(0, 20),
    canViewChanges: true,
  },
  comparison: comparisonOf({
    commits,
    conflicts: { state: 'exact', paths: manyConflicts, total: manyConflicts.length },
  }),
};
const ENDED = [
  pullOf({
    number: 79,
    reference: '#79',
    title: 'feat(booking): szkielet aplikacji i logowanie',
    state: 'merged',
    endedAt: '2026-12-18T10:00:00.000Z',
  }),
  pullOf({
    number: 74,
    reference: '#74',
    title: 'feat(booking): formularz rezerwacji',
    state: 'closed',
    endedAt: '2026-12-11T10:00:00.000Z',
  }),
];
const merged = {
  requests: requestsOf([pullOf({ state: 'merged', endedAt: new Date().toISOString() })], {
    create: 'nothing-new',
  }),
};
const outsidePull = { total: 149, merged: [{ reference: '#80', count: 148 }], rest: 1 };

export const pageStates = {
  owner: () =>
    stateOf({
      ...oneToPush,
      git: gitOf({
        files: filesOf(...TWO),
        waits: { close: 'uncommitted-files', commit: 'agent-working' },
      }),
      remote: remoteOf({
        unpushed: latest,
        blockers: [{ kind: 'agent-turn', summary: 'An agent works.', reason: '-', remedy: '-' }],
      }),
      requests: without(),
    }),
  clean: () => stateOf(),
  uncommitted: () => stateOf({ git: dirty }),
  unpushed: () => stateOf({ ...oneToPush, requests: without() }),
  everything: () => stateOf(everything),
  behind: () => stateOf({ ...behind, ...conflicts, requests: open({ headline: 'conflict' }) }),
  'behind-clean': () => stateOf(behind),
  'behind-unknown': () =>
    stateOf({
      ...behind,
      status: preview({ behind: 3, bothSides: BOTH }),
      comparison: comparisonOf({
        commits,
        conflicts: { state: 'unknown', reason: 'git-too-old' },
        integration: { state: 'unknown', reason: 'git-too-old' },
      }),
    }),
  /** The comparison of a large branch is not there for tens of seconds. */
  comparing: () => stateOf({ ...behind, comparison: undefined, holds: ['comparison'] }),
  'before-pull': () =>
    stateOf({
      git: dirty,
      remote: remoteOf({ unpushed: chain(5) }),
      requests: requestsOf([], { create: 'available' }),
    }),
  /** Squashed: Git still has its 148 commits only on the branch. */
  'after-merge': () =>
    stateOf({
      ...behind,
      ...oneToPush,
      ...merged,
      status: preview({ behind: 3, blockers: [DIRTY_BLOCKS] }),
      git: dirty,
      lists: { incoming, outgoing: latest },
      comparison: comparisonOf({
        commits: outsidePull,
        integration: {
          state: 'changes',
          base: BASE,
          paths: ['src/booking/SlotPicker.tsx'],
          total: 1,
        },
      }),
      requests: requestsOf([pullOf({ state: 'merged', endedAt: new Date().toISOString() })], {
        create: 'update-first',
      }),
    }),
  integrated: () =>
    stateOf({
      ...merged,
      comparison: comparisonOf({
        commits: { ...outsidePull, merged: [{ reference: '#80', count: 149 }], rest: 0 },
        integration: { state: 'integrated' },
        changedLater: [{ reference: '#80', files: 2 }],
      }),
    }),
  /** Merged, and everything it brought was removed from main since. */
  'taken-back': () =>
    stateOf({
      ...merged,
      comparison: comparisonOf({
        commits: { ...outsidePull, merged: [{ reference: '#80', count: 149 }], rest: 0 },
        integration: {
          state: 'changes',
          base: BASE,
          paths: TWO,
          total: 2,
          takenBack: { references: ['#80'], base: BASE, paths: TWO, total: 2 },
        },
      }),
    }),
  /** GitLab: nobody says what was merged. */
  'other-host': () =>
    stateOf({
      remote: remoteOf({ remote: { name: 'origin', host: 'gitlab.example.com' } }),
      requests: { status: 'unavailable', reason: 'unknown-host' },
      comparison: comparisonOf({
        commits,
        integration: { state: 'unknown', reason: 'host-unread' },
      }),
    }),
  pull: () => stateOf({ remote: remoteOf({ origin: onOrigin }), lists: { origin: onOrigin } }),
  diverged: () =>
    stateOf({
      remote: remoteOf({ unpushed: latest, origin: onOrigin }),
      lists: { origin: onOrigin, outgoing: latest },
      requests: without(),
    }),
  'first-push': () =>
    stateOf({
      status: preview({ ahead: 7 }),
      comparison: comparisonOf(),
      remote: remoteOf({
        branch: {
          name: 'feature/nevo-6-kalendarz-rezerwacji',
          head: HEAD,
          state: 'unpublished',
          outgoing: { code: 7, records: 0, commits: [...chain(7)] },
          incoming: { total: 0, commits: [] },
        },
      }),
      requests: requestsOf([], { create: 'available' }),
    }),
  'no-remote': () =>
    stateOf({
      status: preview({ ahead: 7 }),
      comparison: comparisonOf({ integration: { state: 'unknown', reason: 'host-unread' } }),
      remote: { remote: null },
      requests: { status: 'unavailable', reason: 'no-remote' },
      lists: { branch: chain(7) },
    }),
  'records-only': () =>
    stateOf({
      remote: remoteOf({
        unpushed: chain(2, {
          base: PUSHED,
          subject: () => 'docs(specification): zapisz wynik zadania T-03',
        }).map((commit) => ({ ...commit, recordsOnly: true })),
      }),
      requests: without(),
    }),
  'several-pulls': () =>
    stateOf({
      ...oneToPush,
      requests: requestsOf([...without().changeRequests, ...ENDED]),
    }),
  'read-only': () =>
    stateOf({
      ...everything,
      remote: remoteOf({
        unpushed: latest,
        can: { fetch: false, push: false, pull: false, pullIntegration: false },
      }),
      status: statusOf(previewOf({ ahead: 149, behind: 3 }), false),
      requests: { ...without(), can: { push: false, merge: false } },
    }),
  'git-operation': () =>
    stateOf({
      ...everything,
      remote: remoteOf({ unpushed: latest, blockers: [IN_GIT] }),
      status: preview({ behind: 3, blockers: [IN_GIT] }),
      git: {
        ...dirty,
        operation: { kind: 'rebase', startedBy: 'git' },
        waits: { commit: 'git-operation-in-progress' },
      },
    }),
  'fetch-failed': () =>
    stateOf({
      ...oneToPush,
      remote: remoteOf({
        unpushed: latest,
        fetch: {
          at: new Date(Date.now() - 34 * 60_000).toISOString(),
          failure: {
            kind: 'unreachable',
            detail: 'fatal: unable to access: Could not resolve host: github.com',
          },
        },
      }),
      requests: without(),
    }),
  updating: () => stateOf({ ...behind, runs: 'update' }),
  conflict: () =>
    stateOf({
      ...conflicts,
      status: openOf(
        operationOf({ conflicts: stopped }),
        readinessOf(stopped, [BOTH[1]!], {
          outsideChanges: [{ path: 'src/booking/week.ts', change: 'modified' }],
        }),
      ),
      requests: open({ headline: 'conflict' }),
    }),
  empty: () =>
    stateOf({
      status: preview({ ahead: 0 }),
      comparison: comparisonOf({
        commits: { total: 0, merged: [], rest: 0 },
        integration: { state: 'integrated' },
      }),
      requests: requestsOf([], { create: 'nothing-new' }),
    }),
  loading: () => stateOf({ holds: ['all'] }),
  'files-unread': () => stateOf({ git: dirty, holds: ['files'] }),
  'scale-unpushed': () =>
    stateOf({
      ...scale,
      ...manyDirty,
      lists: { outgoing: manyUnpushed },
      requests: without({ title: LONG_TITLE }),
    }),
  'scale-behind': () =>
    stateOf({
      ...scale,
      ...farBehind,
      lists: { incoming: manyIncoming },
      requests: open({ title: LONG_TITLE, headline: 'conflict' }),
    }),
  'scale-all': () =>
    stateOf({
      ...scale,
      ...manyDirty,
      ...farBehind,
      status: preview({
        behind: 312,
        bothSides: manyConflicts,
        blockers: [{ ...DIRTY_BLOCKS, paths: [...wholeFiles] }],
      }),
      lists: { incoming: manyIncoming, outgoing: manyUnpushed },
      requests: requestsOf([
        ...without({ title: LONG_TITLE, headline: 'conflict' }).changeRequests,
        ...ENDED,
      ]),
    }),
} satisfies Record<string, () => PageState>;

export type PageStateName = keyof typeof pageStates;
