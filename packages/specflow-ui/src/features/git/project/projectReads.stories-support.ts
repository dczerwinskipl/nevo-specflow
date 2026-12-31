import type {
  BranchMerge,
  CiSummary,
  HostingFailure,
  HostingProvider,
  ProjectBranch,
  ProjectChangeRequest,
  ProjectChangeRequests,
  ProjectRepository,
  RepositoryWorktree,
} from '@nevo/specflow-contracts/specs';
import { minutesAgo, shaOf } from '../repository/reads.stories-support';

/*
 * What the Runtime answers about a whole project, in its own shapes: the starting point of the stories
 * and the tests of the Repository of the project.
 */

const HOUR = 60;
const DAY = 24 * HOUR;
const GITHUB: HostingProvider = { id: 'github', name: 'GitHub', term: 'pull-request' };
type Available = Extract<ProjectChangeRequests, { status: 'available' }>;

/** The Specification that `feature/nevo-6-kalendarz-rezerwacji` belongs to. */
export const PROJECT_SPEC = 'nevo-6';

export const worktree = (
  name: string,
  overrides: Partial<RepositoryWorktree> = {},
): RepositoryWorktree => ({ name, kind: 'linked', managed: false, ...overrides });

interface BranchOptions extends Partial<ProjectBranch> {
  readonly age?: number;
  /** The remote has none of its last commits. */
  readonly ahead?: number;
}

export function branchOf(
  name: string,
  { age = DAY, ahead = 0, ...overrides }: BranchOptions = {},
): ProjectBranch {
  return {
    name,
    head: shaOf(name),
    committedAt: minutesAgo(age),
    subject: `feat: ${name}`,
    notOnRemote: { count: ahead },
    ...(ahead === 0 ? { remoteHead: shaOf(name) } : {}),
    specifications: [],
    ...overrides,
  };
}

const MAIN = branchOf('main', {
  age: 3 * HOUR,
  worktree: worktree('booking', { kind: 'home' }),
  upstream: { ref: 'origin/main' },
});

const specification = (title: string) => ({
  specId: PROJECT_SPEC,
  record: { slug: PROJECT_SPEC, title, location: 'active' as const },
});

const NEWEST: readonly ProjectBranch[] = [
  branchOf('feature/nevo-6-kalendarz-rezerwacji', {
    age: 40,
    ahead: 2,
    remoteHead: shaOf('published'),
    worktree: worktree('nevo-6', { managed: true }),
    specifications: [specification('Kalendarz rezerwacji')],
  }),
  branchOf('feature/repository-page', {
    age: 2 * HOUR,
    ahead: 24,
    worktree: worktree('repo-page'),
  }),
  branchOf('fix/slot-picker-keyboard', { age: 26 * HOUR, ahead: 1 }),
  branchOf('feature/nevo-1-persistence-rework-and-transactional-consistency', {
    age: 28 * HOUR,
    ahead: 11,
    upstream: {
      ref: 'origin/feature/nevo-1-persistence-rework-and-transactional-consistency',
      gone: true,
    },
    worktree: worktree('nevo-1'),
  }),
  branchOf('docs/booking-readme', { age: 30 * HOUR }),
  branchOf('fix/automation-test-order', {
    age: 2 * DAY,
    ahead: 84,
    worktree: worktree('test-order', { rebasing: true }),
  }),
  branchOf('feature/option-picker-mobile', {
    age: 2 * DAY,
    ahead: 9,
    upstream: { ref: 'origin/feature/option-picker-mobile', gone: true },
  }),
  branchOf('backup/pr-62-before-rebase', {
    age: 3 * DAY,
    ahead: 200,
    notOnRemote: { count: 200, partial: true },
  }),
];

const TOPICS = ['calendar', 'sign-in', 'prices', 'reminders', 'export', 'search', 'rooms'];
const KINDS = ['feature', 'fix', 'chore', 'mock'];

/** Ordinary older ones: of every three one is pushed, one is merged, and one is only here. */
const ORDINARY = (count: number): readonly ProjectBranch[] =>
  Array.from({ length: count }, (_, index) => {
    const name = `${KINDS[index % 4]!}/${TOPICS[index % 7]!}-${String(index + 1)}`;

    return branchOf(name, {
      age: (4 + index / 3) * DAY,
      ahead: index % 3 === 0 ? 0 : (index % 5) + 1,
      ...(index % 3 === 1 ? { upstream: { ref: `origin/${name}`, gone: true as const } } : {}),
      ...(index % 4 === 1 ? { worktree: worktree(`agent-${String(index)}`) } : {}),
    });
  });

const byDate = (branches: readonly ProjectBranch[]) =>
  [...branches].sort((a, b) => b.committedAt.localeCompare(a.committedAt));

export function repositoryOf(
  others: readonly ProjectBranch[],
  overrides: Partial<ProjectRepository> = {},
): ProjectRepository {
  const entries = byDate(
    others.some(({ name }) => name === MAIN.name) ? others : [MAIN, ...others],
  );

  return {
    remote: { name: 'origin', host: 'github.com' },
    fetch: { at: minutesAgo(2) },
    integration: {
      branch: 'main',
      head: shaOf('main'),
      worktree: MAIN.worktree!,
      remote: { ref: 'origin/main', head: shaOf('main') },
      comparison: { behind: 0, ahead: 0, commits: [] },
    },
    branches: { total: entries.length, entries },
    detached: [],
    can: { fetch: true, pullIntegration: true },
    ...overrides,
  };
}

const usual = repositoryOf([...NEWEST, ...ORDINARY(118)]);

/** The host's answer: one of every three old branches was merged. */
const mergesOf = ({ branches }: ProjectRepository): BranchMerge[] =>
  branches.entries
    .filter(({ name }) => name !== 'main')
    .map(({ name, head }) => {
      const index = Number(/-(\d+)$/.exec(name)?.[1] ?? 0) - 1;

      return ORDINARY_NAME.test(name) && index % 3 === 1
        ? {
            name,
            head,
            state: 'merged' as const,
            changeRequest: {
              number: 400 + index,
              reference: `#${String(400 + index)}`,
              title: name,
              url: `https://github.com/nevo/booking/pull/${String(400 + index)}`,
            },
          }
        : { name, head, state: 'not-merged' as const };
    });

const ORDINARY_NAME = new RegExp(`^(?:${KINDS.join('|')})/(?:${TOPICS.join('|')})-\\d+$`);

export const ciOf = (
  result: CiSummary['result'],
  passed = 20,
  total = 20,
  required = false,
): CiSummary => ({ result, required, passed, total });

export const pullRequestOf = (
  number: number,
  title: string,
  overrides: Partial<ProjectChangeRequest> = {},
): ProjectChangeRequest => ({
  number,
  reference: `#${String(number)}`,
  title,
  url: `https://github.com/nevo/booking/pull/${String(number)}`,
  draft: false,
  branch: 'feature/other',
  base: 'main',
  intoIntegration: true,
  headCommit: shaOf(`pull ${String(number)}`),
  author: 'anna',
  openedAt: minutesAgo(DAY),
  ci: ciOf('passed', 4, 4, true),
  merge: 'allowed',
  ...overrides,
});

const PULLS: readonly ProjectChangeRequest[] = [
  pullRequestOf(604, 'feat(calendar): kalendarz rezerwacji z widokiem tygodnia', {
    branch: 'feature/nevo-6-kalendarz-rezerwacji',
    localBranch: 'feature/nevo-6-kalendarz-rezerwacji',
    openedAt: minutesAgo(3 * HOUR),
    ci: ciOf('running', 2, 4, true),
    merge: 'refused',
  }),
  pullRequestOf(598, 'fix: keep the chosen slot after going back from the summary', {
    openedAt: minutesAgo(26 * HOUR),
  }),
  pullRequestOf(573, 'feat(runtime): converge demo and project HTTP APIs of the booking example', {
    draft: true,
    openedAt: minutesAgo(17 * DAY),
    ci: ciOf('failed', 3, 4, true),
    merge: 'refused',
  }),
  pullRequestOf(519, 'docs: how a room gets its price', {
    base: 'release/1.4',
    intoIntegration: undefined,
    openedAt: minutesAgo(29 * DAY),
    merge: 'conflict',
  }),
].map(({ intoIntegration, ...pull }) => (intoIntegration ? { ...pull, intoIntegration } : pull));

export const hostOf = (
  repository: ProjectRepository,
  overrides: Partial<Available> = {},
): Available => ({
  status: 'available',
  provider: GITHUB,
  readAt: minutesAgo(1),
  fork: undefined,
  integration: { branch: 'main', headCommit: shaOf('main'), ci: ciOf('passed') },
  changeRequests: [...PULLS],
  merges: { readAt: minutesAgo(1), branches: mergesOf(repository) },
  ...overrides,
});

/** What both reads answer. Absent: no answer yet. A string: how the request fails. */
export interface ProjectState {
  readonly repository?: ProjectRepository | 'forbidden' | 'failed';
  readonly host?: ProjectChangeRequests | 'failed';
  /** What a Pull of the integration branch says. */
  readonly pull?: 'moves' | 'dirty';
  /** The page's fetch brings something, and Git cannot be read after it. */
  readonly isUnreadAfterFetch?: boolean;
}

const state = (
  repository: ProjectRepository,
  host: Partial<Available> = {},
): ProjectState & { readonly repository: ProjectRepository; readonly host: Available } => ({
  repository,
  host: hostOf(repository, host),
});

const withMain = (
  comparison: { readonly behind: number; readonly ahead: number },
  subjects: readonly string[] = [],
  others: readonly ProjectBranch[] = NEWEST,
) =>
  repositoryOf(others, {
    integration: {
      ...usual.integration!,
      comparison: {
        ...comparison,
        commits: subjects.map((subject, index) => ({
          sha: shaOf(subject),
          shortSha: shaOf(subject).slice(0, 7),
          subject,
          author: { name: 'Anna Nowak', email: 'anna@example.invalid' },
          authoredAt: minutesAgo(index * 25 + 12),
          parents: [shaOf('main')],
          merge: false,
        })),
      },
    },
  });

const unread = (failure: HostingFailure): Partial<Available> => ({
  readAt: undefined,
  failure,
  integration: undefined,
  changeRequests: [],
  merges: { failure, branches: [] },
});

const noRemote = repositoryOf(
  NEWEST.map(
    ({ notOnRemote: _count, remoteHead: _head, upstream: _upstream, ...branch }) => branch,
  ),
  {
    remote: null,
    integration: { branch: 'main', head: shaOf('main'), worktree: MAIN.worktree! },
  },
);

const offline = {
  ...usual,
  fetch: { at: minutesAgo(190), failure: { kind: 'unreachable' as const } },
};
const pushed = repositoryOf([
  branchOf('docs/booking-readme', { age: 30 * HOUR }),
  branchOf('feature/prices', { age: 3 * DAY }),
]);
const detached: ProjectRepository = {
  ...repositoryOf(NEWEST),
  detached: [
    {
      worktree: worktree('agent-a92d58ec'),
      head: shaOf('detached'),
      committedAt: minutesAgo(3 * DAY),
      subject: 'wip',
      commits: { count: 4 },
      specifications: [],
    },
  ],
};

const make = {
  usual: () => state(usual),
  loading: () => ({}),
  'host-loading': () => ({ repository: usual }),
  'host-unread': () => ({ repository: usual, host: 'failed' as const }),
  /** The host answered that it was never read, and does not say why. */
  'host-never-read': () =>
    state(usual, {
      readAt: undefined,
      changeRequests: [],
      integration: undefined,
      merges: { branches: [] },
    }),
  'signed-out': () =>
    state(usual, unread({ kind: 'no-credentials', signIn: { command: 'gh auth login' } })),
  offline: () => {
    const failure = { kind: 'unreachable' as const };
    const old = hostOf(usual);

    return {
      repository: offline,
      host: {
        ...old,
        readAt: minutesAgo(190),
        failure,
        changeRequests: old.changeRequests.map(({ merge: _merge, ...pull }) => pull),
        merges: { ...old.merges, readAt: minutesAgo(190), failure },
      },
    };
  },
  'merges-unread': () => state(usual, { merges: { failure: { kind: 'timeout' }, branches: [] } }),
  'no-host': () => ({
    repository: { ...usual, remote: { name: 'origin', host: 'git.example.com' } },
    host: { status: 'unavailable' as const, reason: 'unknown-host' as const },
  }),
  'no-remote': () => ({
    repository: noRemote,
    host: { status: 'unavailable' as const, reason: 'no-remote' as const },
  }),
  fork: () => state(usual, { fork: true, changeRequests: [] }),
  'main-behind': () => ({ ...state(withMain({ behind: 5, ahead: 0 })), pull: 'moves' as const }),
  'main-dirty': () => ({ ...state(withMain({ behind: 5, ahead: 0 })), pull: 'dirty' as const }),
  'main-ahead': () =>
    state(
      withMain({ behind: 0, ahead: 2 }, [
        'docs(readme): fix the link to the booking example',
        'chore: ignore the local database of the booking example',
      ]),
      { changeRequests: [] },
    ),
  'main-diverged': () =>
    state(withMain({ behind: 3, ahead: 1 }, ['docs(readme): fix the link to the booking example'])),
  'ci-failed': () =>
    state(usual, {
      integration: { branch: 'main', headCommit: MAIN.head, ci: ciOf('failed', 17) },
    }),
  'ci-running': () =>
    state(usual, {
      integration: { branch: 'main', headCommit: MAIN.head, ci: ciOf('running', 12) },
    }),
  'ci-waiting': () =>
    state(usual, {
      integration: { branch: 'main', headCommit: MAIN.head, ci: ciOf('waiting', 19) },
    }),
  /** CI runs only on pull requests. */
  'ci-none-on-main': () =>
    state(usual, {
      integration: { branch: 'main', headCommit: MAIN.head, ci: ciOf('not-started', 0, 0) },
    }),
  /** Right after a push: nothing runs yet. */
  'pull-new': () =>
    state(usual, {
      changeRequests: [
        pullRequestOf(612, 'feat(calendar): week view', {
          ci: ciOf('not-started', 0, 0),
          merge: 'unknown',
        }),
      ],
    }),
  empty: () => state(repositoryOf([]), { changeRequests: [] }),
  pushed: () => state(pushed, { changeRequests: [] }),
  detached: () => state(detached),
  uncounted: () =>
    state({
      ...repositoryOf([
        ...NEWEST,
        branchOf('feature/deep-history', { notOnRemote: { unknown: true } }),
      ]),
      specificationsUnknown: true,
    }),
  thousand: () => {
    const many = repositoryOf([...NEWEST, ...ORDINARY(991)]);

    return state({ ...many, branches: { ...many.branches, total: 1240 } });
  },
  viewer: () =>
    state({
      ...withMain({ behind: 5, ahead: 0 }),
      can: { fetch: false, pullIntegration: false },
    }),
  'main-ahead-viewer': () =>
    state({
      ...withMain({ behind: 0, ahead: 1 }, ['docs(readme): fix the link to the booking example']),
      can: { fetch: false, pullIntegration: false },
    }),
  'git-old': () => ({ ...state(usual), isUnreadAfterFetch: true }),
  failed: () => ({ repository: 'failed' as const, host: 'failed' as const }),
  forbidden: () => ({ repository: 'forbidden' as const, host: 'failed' as const }),
} satisfies Record<string, () => ProjectState>;

export type ProjectStateName = keyof typeof make;
export const projectStateNames = Object.keys(make) as ProjectStateName[];
export const projectState = (name: ProjectStateName): ProjectState => make[name]();
