import type {
  BranchComparison,
  BranchUpdatePreview,
  ChangeRequest,
  MergeState,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { BranchCommit } from '../branch-update/api';
import type { GitOn, RepositoryReads } from './model/model';

/*
 * What the Runtime answers about the branch of one Specification, in its own shapes: the starting
 * point of the stories and the tests of the Repository page.
 */

export const SPEC = 'nevo-6';
export const PAGE_BRANCH = 'feature/nevo-6-kalendarz-rezerwacji';

/** A commit id that is the same for the same name. */
export function shaOf(name: string): string {
  let hash = 0x811c9dc5;
  let hex = '';
  for (let round = 0; hex.length < 40; round += 1) {
    for (const char of `${name}/${String(round)}`) {
      hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
    }

    hex += (hash >>> 0).toString(16).padStart(8, '0');
  }

  return hex.slice(0, 40);
}

export const HEAD = shaOf('head');
export const TIP = shaOf('origin/main');
export const BASE = shaOf('merge-base');

const NOW = Date.now();

/** The one clock of the page: the last fetch two minutes ago, and everything it brought before it. */
export const minutesAgo = (count: number) => new Date(NOW - count * 60_000).toISOString();

/** `count` commits, the newest first, each the child of the next; the last one's parent is `base`. */
export function chain(
  count: number,
  { head = HEAD, base = BASE, subject }: ChainOptions = {},
): readonly BranchCommit[] {
  const ids = Array.from({ length: count }, (_, index) =>
    index === 0 ? head : shaOf(`${head}~${String(index)}`),
  );

  return ids.map((sha, index) => ({
    sha,
    shortSha: sha.slice(0, 7),
    subject: subject?.(index) ?? SUBJECTS[index % SUBJECTS.length]!,
    author: { name: AUTHORS[index % AUTHORS.length]!, email: 'dev@example.invalid' },
    authoredAt: minutesAgo(index * 47 + 12),
    parents: [ids[index + 1] ?? base],
    merge: false,
  }));
}

interface ChainOptions {
  readonly head?: string;
  readonly base?: string;
  readonly subject?: (index: number) => string;
}

const AUTHORS = ['Anna Nowak', 'Claude', 'Jan Kowalski'];
const SUBJECTS = [
  'feat(booking): wybór godziny w kalendarzu dnia',
  'fix(booking): wolne godziny po zmianie strefy czasowej gościa',
  'refactor(calendar): wspólny komponent siatki dla dnia i tygodnia',
  'test(booking): dwie rezerwacje tej samej godziny w tej samej chwili',
  'feat(reminders): przypomnienie dzień przed wizytą, w strefie czasowej gościa i recepcji',
  'chore(deps): aktualizacja biblioteki dat',
  'fix(calendar): tydzień zaczyna się w poniedziałek',
];

export const gitOf = (overrides: Partial<GitOn> = {}): GitOn => ({
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: PAGE_BRANCH,
  head: HEAD,
  base: 'main',
  revision: 'r1',
  files: [],
  attempts: [],
  waits: {},
  ...overrides,
});

export const filesOf = (...paths: readonly string[]): GitOn['files'] =>
  paths.map((path) => ({ path, status: 'M', kind: 'outside' }));

export function previewOf({
  ahead = 7,
  behind = 0,
  bothSides = [],
  ...overrides
}: Partial<BranchUpdatePreview> & {
  readonly ahead?: number;
  readonly behind?: number;
  readonly bothSides?: readonly string[];
} = {}): BranchUpdatePreview {
  return {
    specId: SPEC,
    workspaceId: 'workspace-1',
    checkout: 'linked',
    branch: PAGE_BRANCH,
    head: HEAD,
    integration: { branch: 'main', source: 'configured', remote: 'origin', commit: TIP },
    relation: {
      ahead,
      behind,
      upToDate: behind === 0,
      mergeBase: BASE,
      bothSides: { count: bothSides.length, paths: [...bothSides] },
    },
    startPoint: { status: 'unavailable', reason: 'not-created-checkout' },
    blockers: [],
    consequences: [],
    fingerprint: '1'.repeat(64),
    ...overrides,
  };
}

type Remote = Extract<NonNullable<RepositoryReads['remote']>, { remote: { name: string } }>;
type RemoteBranch = NonNullable<Remote['branch']>;

export function remoteOf({
  unpushed = [],
  origin = [],
  ...overrides
}: Partial<Remote> & {
  readonly unpushed?: readonly BranchCommit[];
  readonly origin?: readonly BranchCommit[];
} = {}): Remote {
  const records = unpushed.filter(({ recordsOnly }) => recordsOnly).length;
  const state: RemoteBranch['state'] =
    origin.length > 0
      ? unpushed.length > 0
        ? 'diverged'
        : 'to-pull'
      : unpushed.length > 0
        ? 'to-push'
        : 'in-sync';

  return {
    remote: { name: 'origin', host: 'github.com' },
    fetch: { at: minutesAgo(2) },
    integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 0 } },
    branch: {
      name: PAGE_BRANCH,
      head: HEAD,
      state,
      remoteHead: origin[0]?.sha ?? unpushed.at(-1)?.parents[0] ?? HEAD,
      ahead: unpushed.length,
      outgoing: {
        code: unpushed.length - records,
        records,
        commits: unpushed.slice(0, 20),
      },
      incoming: { total: origin.length, commits: origin.slice(0, 20) },
    },
    blockers: [],
    can: { fetch: true, push: true, pull: true, pullIntegration: true },
    ...overrides,
  };
}

export const comparisonOf = (overrides: Partial<BranchComparison> = {}): BranchComparison => ({
  head: HEAD,
  tip: TIP,
  conflicts: { state: 'none' },
  commits: { total: 7, merged: [], rest: 7 },
  integration: {
    state: 'changes',
    base: BASE,
    paths: ['src/booking/SlotPicker.tsx', 'src/booking/slots.ts'],
    total: 2,
  },
  ...overrides,
});

/** Whether the host merges it, as it says itself. */
export const mergeOf = (
  state: MergeState['state'],
  overrides: Partial<MergeState> = {},
): MergeState => ({
  state,
  blockers: [],
  headCommit: HEAD,
  base: 'main',
  methods: [{ method: 'squash' }],
  defaultMethod: 'squash',
  commits: 149,
  via: 'merge',
  ...overrides,
});

export const pullOf = (overrides: Partial<ChangeRequest> = {}): ChangeRequest => ({
  number: 80,
  reference: '#80',
  title: 'feat(booking): kalendarz z widokiem dnia i tygodnia',
  url: 'https://github.com/demo/rezerwacje/pull/80',
  state: 'open',
  draft: false,
  base: 'main',
  headCommit: HEAD,
  range: { base: BASE, head: HEAD },
  openedAt: minutesAgo(26 * 60),
  headline: 'ready',
  ...overrides,
});

export const requestsOf = (
  changeRequests: readonly ChangeRequest[] = [],
  overrides: Partial<Extract<SpecChangeRequests, { status: 'available' }>> = {},
): Extract<SpecChangeRequests, { status: 'available' }> => ({
  status: 'available',
  provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
  readAt: minutesAgo(1),
  changeRequests: [...changeRequests],
  integration: 'main',
  can: { push: true, merge: true },
  ...overrides,
});

/** A branch in order: committed, pushed, up to date, with seven commits and no pull request. */
export const readsOf = (overrides: Partial<RepositoryReads> = {}): RepositoryReads => ({
  specId: SPEC,
  git: gitOf(),
  areFilesRead: true,
  isRemoteRead: true,
  arePullsRead: true,
  worktree: undefined,
  status: { kind: 'preview', preview: previewOf(), canUpdate: true, canCompare: true },
  remote: remoteOf(),
  comparison: comparisonOf(),
  isComparing: false,
  requests: requestsOf([], { create: 'available' }),
  incoming: undefined,
  own: undefined,
  ...overrides,
});

export const statusOf = (
  preview: BranchUpdatePreview,
  canUpdate = true,
): NonNullable<RepositoryReads['status']> => ({
  kind: 'preview',
  preview,
  canUpdate,
  canCompare: true,
});
