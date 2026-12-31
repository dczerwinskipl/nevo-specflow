import type {
  BranchUpdateBlocker,
  BranchUpdateOperation,
  ChangeRequest,
  ContinueReadiness,
} from '@nevo/specflow-contracts/specs';
import { operationOf, openOf, readinessOf } from '../branch-update/BranchUpdate.stories-support';
import type { BranchCommit } from '../branch-update/api';
import type { RepositoryReads } from './model/model';
import {
  BASE,
  HEAD,
  PAGE_BRANCH,
  TIP,
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  mergeOf,
  minutesAgo,
  previewOf,
  pullOf,
  readsOf,
  remoteOf,
  requestsOf,
  shaOf,
  statusOf,
} from './reads.stories-support';

export type PageRead = 'git' | 'files' | 'branch' | 'remote' | 'pulls' | 'commits' | 'upstream';

/** What the Runtime answers about one branch, with every commit of its lists and every file. */
export interface PageState extends RepositoryReads {
  readonly lists?: Partial<
    Record<'branch' | 'outgoing' | 'origin' | 'incoming', readonly BranchCommit[]>
  >;
  /** The files of a comparison or a commit, by its last commit; without them a few. */
  readonly changed?: Readonly<Record<string, readonly string[]>>;
  /** Reads that never answer. */
  readonly holds?: readonly ('all' | 'comparison' | 'files')[];
  /** Reads that fail. */
  readonly fails?: readonly PageRead[];
  /** The files of the merge that were read before the page was loaded. */
  readonly reviewed?: readonly string[];
  /** Of those, the ones that hold something else by now. */
  readonly changedSince?: readonly string[];
  /** Files the checkout has as the last commit does: no list of uncommitted files names them. */
  readonly asInLastCommit?: readonly string[];
  /** The first push, pull or update stays at this. */
  readonly runs?: 'update';
  /** The host never answers about a pushed commit. */
  readonly hostStays?: true;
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
const WITHOUT_MARKERS: BranchUpdateOperation['conflicts'] = [
  { path: 'docs/images/kalendarz.png', kind: 'binary' },
  { path: 'src/booking/legacyFormat.ts', kind: 'delete-modify' },
  { path: 'src/rooms/RoomPicker.tsx', kind: 'rename', from: 'src/rooms/RoomSelect.tsx' },
];
const PUSHED = shaOf('head~1');

const latest = chain(1, { base: PUSHED, subject: () => LATEST });
const incoming = chain(3, { head: TIP, subject: named(FROM_MAIN) });
const onOrigin = chain(2, {
  head: shaOf('origin/branch'),
  base: HEAD,
  subject: named(ON_ORIGIN),
});

const dirty = gitOf({ files: filesOf(...TWO), waits: { close: 'uncommitted-files' } });
const PASSED = { result: 'passed', required: true, passed: 5, total: 5 } as const;
const open = (overrides: Partial<ChangeRequest> = {}) =>
  requestsOf([
    pullOf({
      headline: 'ready',
      commits: 149,
      ci: PASSED,
      merge: mergeOf('ready', { headCommit: overrides.headCommit ?? HEAD }),
      ...overrides,
    }),
  ]);
const CONFLICTED = {
  headline: 'conflict',
  merge: mergeOf('blocked', { blockers: [{ kind: 'conflict' }] }),
} satisfies Partial<ChangeRequest>;
const REVIEW = mergeOf('blocked', {
  blockers: [{ kind: 'review', approvals: { given: 0, required: 1 } }],
});
/** The pull request has every commit but the last one. */
const without = (overrides: Partial<ChangeRequest> = {}) =>
  open({ headCommit: PUSHED, range: { base: BASE, head: PUSHED }, ...overrides });
/** The pull request has what origin has and the checkout does not. */
const atOrigin = () => {
  const head = shaOf('origin/branch');

  return open({ headCommit: head, range: { base: BASE, head } });
};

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
  requests: requestsOf([pullOf({ state: 'merged', endedAt: minutesAgo(5) })], {
    create: 'nothing-new',
  }),
};
const outsidePull = { total: 149, merged: [{ reference: '#80', count: 148 }], rest: 1 };

const OPEN_UPDATE = {
  kind: 'operation-in-progress',
  summary: 'An update is open.',
  reason: 'It holds the branch.',
  remedy: 'Finish or abort it.',
} satisfies BranchUpdateBlocker;
const RESOLVER: BranchUpdateOperation['resolvers'][number] = {
  sessionId: 'recent',
  recordedAt: minutesAgo(8),
  agents: [{ provider: 'claude', model: 'claude-opus-4-7' }],
  turnId: '00000000-0000-4000-8000-0000000000ab',
};

/** A merge that waits, with what the Runtime says of the checkout and the remote beside it. */
function mergeState({
  conflicts: files = stopped,
  resolved = 'all',
  outside = [],
  agent,
  incoming: commitsOfTarget = incoming,
  readiness = {},
}: {
  readonly conflicts?: BranchUpdateOperation['conflicts'];
  readonly resolved?: readonly string[] | 'all';
  readonly outside?: readonly { readonly path: string; readonly change?: 'staged' }[];
  readonly agent?: 'works' | 'stopped';
  readonly incoming?: readonly BranchCommit[];
  readonly readiness?: Partial<ContinueReadiness>;
} = {}): PageState {
  const onDisk = [
    ...[...files, ...outside].map(({ path }) => path),
    ...(files.length === 0 ? BOTH : []),
  ];

  const isDeleted = (path: string) =>
    files.some((file) => file.path === path && file.kind === 'delete-modify');

  return stateOf({
    git: gitOf({
      files: filesOf(...onDisk, 'src/rooms/RoomsPage.tsx').map((file) =>
        isDeleted(file.path) ? { ...file, status: 'D' } : file,
      ),
      operation: { kind: 'merge', startedBy: 'specflow' },
      waits: { commit: 'git-operation-in-progress', close: 'uncommitted-files' },
    }),
    remote: remoteOf({ blockers: [OPEN_UPDATE] }),
    status: openOf(
      operationOf({
        branch: PAGE_BRANCH,
        head: HEAD,
        integration: { branch: 'main', source: 'configured', remote: 'origin', commit: TIP },
        conflicts: files,
        resolvers: agent ? [RESOLVER] : [],
      }),
      readinessOf(files, resolved, {
        turnRunning: agent === 'works',
        outsideChanges: outside.map(({ path, change }) => ({
          path,
          change: change ?? ('modified' as const),
          present: true,
          content: '1'.repeat(64),
        })),
        ...readiness,
      }),
    ),
    incoming: {
      range: 'incoming',
      head: HEAD,
      integration: { branch: 'main', commit: TIP },
      total: commitsOfTarget.length,
      commits: commitsOfTarget.slice(0, 20),
      canViewChanges: true,
    },
    lists: { incoming: commitsOfTarget },
    requests: open(CONFLICTED),
  });
}

/* The states that the order of the page was accepted with: a pull request of 38 files. */
const BOOKING = [
  ...['BookingForm.test.tsx', 'BookingForm.tsx', 'CalendarPage.tsx', 'DayView.test.tsx'],
  ...['DayView.tsx', 'SlotPicker.test.tsx', 'SlotPicker.tsx', 'WeekView.test.tsx', 'WeekView.tsx'],
  ...['api.test.ts', 'api.ts', 'slots.test.ts', 'slots.ts', 'week.test.ts', 'week.ts'],
].map((name) => `src/booking/${name}`);
const IN_PULL = [
  'src/app/navigation.ts',
  'src/app/routes.tsx',
  ...BOOKING,
  ...['CalendarGrid.test.tsx', 'CalendarGrid.tsx', 'CalendarHeader.tsx'].map(
    (name) => `src/calendar/${name}`,
  ),
  ...['dates.test.ts', 'dates.ts', 'timeZones.ts'].map((name) => `src/calendar/${name}`),
  ...['GuestPicker.tsx', 'guests.ts'].map((name) => `src/guests/${name}`),
  ...['ReminderSettings.tsx', 'reminders.test.ts', 'reminders.ts', 'schedule.ts'].map(
    (name) => `src/reminders/${name}`,
  ),
  ...['RoomFilter.tsx', 'RoomPicker.test.tsx', 'RoomPicker.tsx', 'equipment.ts', 'rooms.ts'].map(
    (name) => `src/rooms/${name}`,
  ),
  ...['DateField.tsx', 'Popover.tsx', 'Tag.tsx', 'TimeRange.tsx'].map((name) => `src/ui/${name}`),
];
const THREE = ['src/booking/SlotPicker.tsx', 'src/booking/slots.ts', 'src/booking/week.ts'];
const BEFORE_TWO = shaOf('head~2');
const twoToPush = chain(2, {
  base: BEFORE_TWO,
  subject: named([LATEST, 'feat(booking): widok tygodnia pokazuje zajęte godziny']),
});
const fiveInMain = chain(5, {
  head: TIP,
  subject: named([
    'feat(rooms): lista sal z wyszukiwaniem i filtrem po wyposażeniu (#84)',
    'fix(http): przerwij zapytanie, gdy użytkownik zamknie stronę (#83)',
    'chore: zaktualizuj React do 19.2 (#82)',
    'fix(auth): odśwież sesję przed wygaśnięciem (#81)',
    'docs: opis konfiguracji powiadomień (#79)',
  ]),
});
const squashed = chain(1, {
  head: TIP,
  subject: () => 'feat(booking): kalendarz z widokiem dnia i tygodnia (#80)',
});
const inMain = (list: readonly BranchCommit[]) => ({
  range: 'incoming' as const,
  head: HEAD,
  total: list.length,
  commits: [...list],
  canViewChanges: true,
});
/** The pull request without the last two commits. */
const withoutTwo = (overrides: Partial<ChangeRequest> = {}) =>
  open({
    headline: 'ready',
    headCommit: BEFORE_TWO,
    range: { base: BASE, head: BEFORE_TWO },
    ...overrides,
  });
const comparedPull = {
  changed: { [HEAD]: IN_PULL, [BEFORE_TWO]: IN_PULL },
  comparison: comparisonOf({
    commits,
    integration: { state: 'changes', base: BASE, paths: IN_PULL, total: IN_PULL.length },
  }),
} satisfies Partial<PageState>;

/** Everything waits at once: files on disk, two commits here, five in main. */
const localWork = (paths: readonly string[] = THREE): PageState =>
  stateOf({
    ...comparedPull,
    status: preview({
      behind: 5,
      blockers: paths.length > 0 ? [{ ...DIRTY_BLOCKS, paths: [...paths] }] : [],
    }),
    incoming: inMain(fiveInMain),
    remote: remoteOf({ unpushed: twoToPush }),
    git:
      paths.length > 0
        ? gitOf({ files: filesOf(...paths), waits: { close: 'uncommitted-files' } })
        : gitOf(),
    requests: withoutTwo(),
    lists: { incoming: fiveInMain, outgoing: twoToPush },
  });

/** Everything is committed, and the pull request does not have these. */
const twoOfPull = (unpushed: readonly BranchCommit[] = twoToPush): PageState =>
  stateOf({
    ...comparedPull,
    remote: remoteOf({ unpushed }),
    requests: withoutTwo(),
    lists: { outgoing: unpushed },
  });

/** The host has everything there is. */
const allPushed = (pull: Partial<ChangeRequest>): PageState =>
  stateOf({ ...comparedPull, requests: open(pull) });

/** A merge that waits, beside the same two commits and five of main. */
const mergeOfPull = (options: Parameters<typeof mergeState>[0]): PageState => ({
  ...mergeState({ incoming: fiveInMain, ...options }),
  ...comparedPull,
  remote: remoteOf({ unpushed: twoToPush, blockers: [OPEN_UPDATE] }),
  requests: withoutTwo(CONFLICTED),
  lists: { incoming: fiveInMain, outgoing: twoToPush },
});

/** Every conflict of the pull request is resolved: what is left is to read them. */
const ofPullResolved = () =>
  mergeOfPull({ conflicts: IN_PULL.map((path) => ({ path, kind: 'content' })) });

const AGENT_WORKS = {
  kind: 'agent-turn',
  summary: 'An agent works.',
  reason: '-',
  remedy: '-',
  holder: { kind: 'external', operationId: 'turn', ownerId: 'recent', phase: 'dispatched' },
} satisfies BranchUpdateBlocker;

/** The update is open for SpecFlow, and Git shows something else. */
function endedElsewhere(
  stage: BranchUpdateOperation['stage'],
  observed?: 'concluded-outside' | 'aborted-outside',
): PageState {
  const state = mergeState();
  const { status } = state;

  return status?.kind === 'operation'
    ? {
        ...state,
        ...(observed === undefined ? {} : { git: gitOf() }),
        status: openOf({ ...status.operation, stage }, undefined, observed),
      }
    : state;
}

/** For somebody who may not read the uncommitted files: the Runtime names no content of a merge either. */
function withoutContents(state: PageState): PageState {
  const { status } = state;
  const named = status?.kind === 'operation' ? status.readiness : undefined;
  const nameless = <File extends { readonly content?: string }>({
    content: _content,
    ...file
  }: File) => file;

  return {
    ...state,
    git: { ...state.git!, canViewWorktree: false },
    ...(status?.kind === 'operation' && named
      ? {
          status: {
            ...status,
            readiness: {
              ...named,
              conflicts: named.conflicts.map(nameless),
              outsideChanges: named.outsideChanges.map(nameless),
            },
          },
        }
      : {}),
  };
}

const NO_REMOTE_RIGHTS = { fetch: false, push: false, pull: false, pullIntegration: false };
const NO_HOST_RIGHTS = { push: false, merge: false };

export const pageStates = {
  'local-work': () => localWork(),
  'local-files': () => localWork(IN_PULL.slice(0, 32)),
  'pull-ready': () => allPushed({ headline: 'ready' }),
  'pull-draft': () =>
    allPushed({ draft: true, merge: mergeOf('blocked', { blockers: [{ kind: 'draft' }] }) }),
  'pull-review': () => allPushed({ headline: 'review', merge: REVIEW }),
  /** A required check is all that is missing, so the host says nothing else of the merge. */
  'pull-ci-failed': () =>
    allPushed({
      headline: 'ci-failed',
      ci: { ...PASSED, result: 'failed', passed: 4 },
      merge: undefined,
    }),
  'pull-ci-running': () =>
    allPushed({
      headline: 'ci-running',
      ci: { ...PASSED, result: 'running', passed: 3 },
      merge: REVIEW,
    }),
  /** Two commits to push; after that the host still answers for the one before them. */
  'pull-before-push': () => ({ ...twoOfPull(), hostStays: true }),
  /** Somebody pushed elsewhere, or the host has not read the last push. */
  'pull-other-commit': () => allPushed({ headline: 'ready', headCommit: PUSHED }),
  /** Of five commits that the pull request leaves out, another branch of the remote has two. */
  'pull-two-elsewhere': () => {
    const { remote, ...state } = twoOfPull(chain(3, { base: BEFORE_TWO }));

    return {
      ...state,
      remote: remote?.remote
        ? { ...remote, branch: { ...remote.branch!, missing: { code: 5, records: 0 } } }
        : remote,
    };
  },
  /** The host did not say how many commits it has, and its commits are not in this repository. */
  'pull-elsewhere': () => allPushed({ headline: 'ready', commits: undefined, range: undefined }),
  'pull-conflict': () => ({ ...localWork(), requests: withoutTwo(CONFLICTED) }),
  'no-pull': () => ({ ...localWork(), requests: requestsOf([], { create: 'available' }) }),
  'clean-no-pull': () =>
    stateOf({ ...comparedPull, requests: requestsOf([], { create: 'available' }) }),
  'agent-works': () => ({
    ...localWork(),
    status: preview({ behind: 5, blockers: [AGENT_WORKS] }),
    git: gitOf({
      files: filesOf(...THREE),
      waits: { close: 'uncommitted-files', commit: 'agent-working' },
    }),
    remote: remoteOf({ unpushed: twoToPush, blockers: [AGENT_WORKS] }),
  }),
  'update-runs': () => ({ ...localWork([]), runs: 'update' }),
  'merge-open': () =>
    mergeOfPull({ resolved: [BOTH[1]!], outside: [{ path: 'src/booking/week.ts' }] }),
  'merge-many': () =>
    mergeOfPull({
      conflicts: IN_PULL.map((path, index) => ({
        path,
        kind: index % 9 === 1 ? 'delete-modify' : 'content',
      })),
      resolved: IN_PULL.filter((_, index) => index % 5 === 4),
      outside: [{ path: 'docs/booking.md' }],
    }),
  'merge-many-choices': () =>
    mergeOfPull({
      conflicts: IN_PULL.map((path) => ({ path, kind: 'delete-modify' })),
      resolved: [],
      outside: [{ path: 'docs/booking.md' }],
    }),
  'merge-many-last': () =>
    mergeOfPull({
      conflicts: IN_PULL.map((path) => ({ path, kind: 'content' })),
      outside: ['docs/booking.md', 'docs/rooms.md', 'src/index.ts'].map((path) => ({ path })),
    }),
  'merge-review': () => ({ ...ofPullResolved(), reviewed: IN_PULL.slice(0, 12) }),
  'merge-review-changed': () => ({
    ...ofPullResolved(),
    reviewed: IN_PULL.slice(0, 13),
    changedSince: ['src/booking/api.ts'],
  }),
  'merge-review-last': () => ({ ...ofPullResolved(), reviewed: IN_PULL.slice(0, -1) }),
  'merge-reviewed': () => ({ ...ofPullResolved(), reviewed: IN_PULL }),
  'merged-all': () =>
    stateOf({
      ...merged,
      status: preview({ behind: 1 }),
      incoming: inMain(squashed),
      lists: { incoming: squashed },
      comparison: comparisonOf({
        commits: { total: 149, merged: [{ reference: '#80', count: 149 }], rest: 0 },
        integration: { state: 'integrated' },
      }),
    }),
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
  behind: () => stateOf({ ...behind, ...conflicts, requests: open(CONFLICTED) }),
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
      requests: requestsOf([pullOf({ state: 'merged', endedAt: minutesAgo(5) })], {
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
  pull: () =>
    stateOf({
      remote: remoteOf({ origin: onOrigin }),
      lists: { origin: onOrigin },
      requests: atOrigin(),
    }),
  diverged: () =>
    stateOf({
      remote: remoteOf({ unpushed: latest, origin: onOrigin }),
      lists: { origin: onOrigin, outgoing: latest },
      requests: atOrigin(),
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
      git: { ...dirty, canCommit: false },
      remote: remoteOf({
        unpushed: latest,
        can: NO_REMOTE_RIGHTS,
      }),
      status: statusOf(previewOf({ ahead: 149, behind: 3 }), false),
      requests: { ...without(), can: NO_HOST_RIGHTS },
    }),
  /** May read the repository, and not what its uncommitted files hold. */
  'closed-files': () => {
    const state = stateOf({ ...everything, requests: without() });

    return { ...state, git: { ...state.git!, canViewWorktree: false } };
  },
  'conflict-closed-files': () => withoutContents(mergeState()),
  /** The same with everything to answer about: a version of each file, and one more file. */
  'conflict-choice-closed-files': () =>
    withoutContents(
      mergeState({
        conflicts: [...WITHOUT_MARKERS],
        resolved: [],
        outside: [{ path: 'src/booking/week.ts' }],
      }),
    ),
  /** May see the Specification, and nothing of its repository. */
  viewer: () => {
    const state = stateOf({ ...everything, requests: { ...without(), can: NO_HOST_RIGHTS } });

    return {
      ...state,
      git: { ...state.git!, canCommit: false },
      remote: remoteOf({ unpushed: latest, can: NO_REMOTE_RIGHTS }),
      status: { ...state.status!, canUpdate: false, canCompare: false },
    };
  },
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
          at: minutesAgo(34),
          failure: {
            kind: 'unreachable',
            detail: 'fatal: unable to access: Could not resolve host: github.com',
          },
        },
      }),
      requests: without(),
    }),
  updating: () => stateOf({ ...behind, runs: 'update' }),
  conflict: () => mergeState({ resolved: [BOTH[1]!], outside: [{ path: 'src/booking/week.ts' }] }),
  'conflict-new': () => mergeState({ resolved: [] }),
  'conflict-agent': () => mergeState({ resolved: [], agent: 'works' }),
  'conflict-agent-stopped': () => mergeState({ resolved: [BOTH[1]!], agent: 'stopped' }),
  /** Files that Git left without markers: each asks which version stays. */
  'conflict-choice': () => mergeState({ conflicts: [...WITHOUT_MARKERS], resolved: [] }),
  /** As Git leaves it: the picture in the checkout is the one of the branch. */
  'conflict-binary': () => ({
    ...mergeState({ conflicts: [...WITHOUT_MARKERS], resolved: [] }),
    asInLastCommit: ['docs/images/kalendarz.png'],
  }),
  'conflict-everything': () =>
    mergeState({
      conflicts: [...stopped, ...WITHOUT_MARKERS],
      resolved: [BOTH[1]!],
      outside: [{ path: 'src/booking/week.ts' }, { path: 'src/rooms/index.ts', change: 'staged' }],
    }),
  'conflict-staged': () =>
    mergeState({ outside: [{ path: 'src/rooms/index.ts', change: 'staged' }] }),
  'conflict-resolved': () => mergeState(),
  'conflict-outside': () => mergeState({ outside: [{ path: 'src/booking/week.ts' }] }),
  /** Git merged, and SpecFlow ended before it recorded that: no conflict, and nobody has seen it. */
  'merge-unconfirmed': () => ({ ...mergeState({ conflicts: [] }), requests: open() }),
  'conflict-read-only': () => {
    const state = mergeState({
      resolved: [BOTH[1]!],
      outside: [{ path: 'src/booking/week.ts' }],
    });

    return {
      ...state,
      git: { ...state.git!, canCommit: false },
      remote: remoteOf({
        can: NO_REMOTE_RIGHTS,
        blockers: [OPEN_UPDATE],
      }),
      status: { ...state.status!, canUpdate: false },
      requests: { ...open(CONFLICTED), can: NO_HOST_RIGHTS },
    };
  },
  'scale-conflict': () => {
    const conflicts = manyConflicts.map((path, index) =>
      index % 9 === 4
        ? { path, kind: 'delete-modify' as const }
        : { path, kind: 'content' as const },
    );

    return mergeState({
      conflicts,
      resolved: manyConflicts.filter((_, index) => index % 5 === 0),
      outside: manyPaths(40).map((path) => ({ path: path.replace('packages/app/', '') })),
      incoming: manyIncoming,
    });
  },
  /** SpecFlow restarted in the middle of it. */
  recovery: () => endedElsewhere('recovery-required'),
  'merge-ended-in-git': () => endedElsewhere('conflicts', 'concluded-outside'),
  'merge-aborted-in-git': () => endedElsewhere('conflicts', 'aborted-outside'),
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
  'files-failed': () => stateOf({ ...oneToPush, requests: without(), fails: ['git'] }),
  /** Git answers, and not about the files: the checkout says so with an empty list. */
  'files-unreadable': () =>
    stateOf({ git: gitOf({ incompleteCause: 'status-unreadable' }), fails: ['files'] }),
  'remote-failed': () => stateOf({ git: dirty, fails: ['remote'] }),
  'pulls-failed': () => stateOf({ ...oneToPush, fails: ['pulls'] }),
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
      requests: open({ title: LONG_TITLE, ...CONFLICTED }),
    }),
  'scale-all': () =>
    stateOf({
      ...scale,
      ...manyDirty,
      ...farBehind,
      // As the Runtime answers: the first ones here, all of them only in the list of the changes.
      git: { ...manyDirty.git!, incompleteCause: 'too-many-files' },
      status: preview({
        behind: 312,
        bothSides: manyConflicts,
        blockers: [{ ...DIRTY_BLOCKS, paths: [...wholeFiles] }],
      }),
      lists: { incoming: manyIncoming, outgoing: manyUnpushed },
      requests: requestsOf([
        ...without({ title: LONG_TITLE, ...CONFLICTED }).changeRequests,
        ...ENDED,
      ]),
    }),
} satisfies Record<string, () => PageState>;

export type PageStateName = keyof typeof pageStates;
