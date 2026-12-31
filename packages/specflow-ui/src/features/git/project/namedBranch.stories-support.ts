import type {
  ProjectBranch,
  ProjectRepository,
  RepositoryBranchWorktree,
  RepositoryWorktree,
} from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';
import { fakeBranchUpdateApi } from '../branch-update/BranchUpdate.stories-support';
import type { BranchUpdateApi } from '../branch-update/api';
import { fakeChangeRequestsApi } from '../change-requests/changeRequests.stories-support';
import type { CommitChangesApi } from '../changes/api';
import {
  ofBranch,
  type BranchRef,
  type BranchRemoteApi,
  type ChangeRequestsApi,
} from '../read-model';
import { fakeBranchRemoteApi } from '../remote/remote.stories-support';
import { pageStates, type PageState } from '../repository/pageStates.stories-support';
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
  remoteOf,
  requestsOf,
  shaOf,
  statusOf,
} from '../repository/reads.stories-support';
import { changesApi } from '../repository/RepositoryPage.stories-support';
import { branchOf, repositoryOf, worktree } from './projectReads.stories-support';

/*
 * What the Runtime answers about a branch by its name, in its own shapes: the starting point of the
 * stories and the tests of its page. The branch itself is the one of the Specification's Branch page.
 */

interface NamedState {
  readonly name: string;
  /** What the project's list says of it; `undefined`: the list does not have it. */
  readonly listed?: ProjectBranch;
  /** Refused: there is no such branch. */
  readonly isUnknown?: true;
  readonly checkout: RepositoryBranchWorktree;
  readonly reads: PageState;
  /** The project has no remote. */
  readonly hasNoRemote?: true;
}

const NAME = 'feature/repository-page';
const NOWHERE: RepositoryBranchWorktree = { state: 'none' };
const folder = (
  overrides: Partial<RepositoryWorktree> = {},
  uncommittedFiles = 0,
  canViewWorktree = true,
): RepositoryBranchWorktree => ({
  state: 'present',
  worktree: worktree('repo-page', overrides),
  uncommittedFiles,
  canViewWorktree,
  // During a rebase HEAD is not the branch.
  ...(overrides.rebasing ? {} : { head: HEAD }),
});

const gone = { ref: `origin/${NAME}`, gone: true } as const;
const archived = {
  specId: 'nevo-4',
  record: { slug: 'nevo-4', title: 'Przypomnienia o wizytach', location: 'archive' },
} as const;
const active = {
  specId: 'nevo-6',
  record: { slug: 'nevo-6', title: 'Kalendarz rezerwacji', location: 'active' },
} as const;
/** Level with `main` or behind it: nothing to compare. */
const nothingOwn = (behind: number): PageState => ({
  ...pageStates.clean(),
  status: statusOf(previewOf({ ahead: 0, behind })),
  comparison: undefined,
  remote: remoteOf(),
  lists: {},
  requests: requestsOf([]),
});
const FILES = ['src/booking/SlotPicker.tsx', 'src/booking/slots.ts'];

const branch = (
  reads: PageState,
  {
    checkout = NOWHERE,
    ...overrides
  }: Parameters<typeof branchOf>[1] & { readonly checkout?: RepositoryBranchWorktree } = {},
): NamedState => ({
  name: NAME,
  checkout,
  reads,
  listed: branchOf(NAME, {
    age: 120,
    ...(checkout.state === 'none' ? {} : { worktree: checkout.worktree }),
    ...overrides,
  }),
});

/** Merged with a squash, and what came to it since. */
const mergedWith = (since: number): PageState => {
  const total = 24;

  return {
    ...pageStates['merged-all'](),
    status: statusOf(previewOf({ ahead: total, behind: 1 })),
    comparison: comparisonOf({
      commits: {
        total,
        merged: [{ reference: '#80', count: total - since }],
        rest: since,
      },
      integration:
        since === 0
          ? { state: 'integrated' }
          : { state: 'changes', base: BASE, paths: FILES, total: FILES.length },
    }),
    ...(since === 0
      ? {}
      : {
          remote: remoteOf({ unpushed: chain(since) }),
          lists: { ...pageStates['merged-all']().lists, outgoing: chain(since) },
          requests: requestsOf([
            pullOf({ state: 'merged', endedAt: minutesAgo(300), headCommit: shaOf('head~2') }),
          ]),
        }),
  };
};

const make = {
  /** Everything at once: an open pull request, commits here, uncommitted files, five in main. */
  pull: () => branch(pageStates['local-work'](), { checkout: folder({}, 3) }),
  'pull-elsewhere': () => branch(pageStates['pull-elsewhere']()),
  /** On the disk nowhere, one commit that is only here. */
  'not-checked-out': () => branch(pageStates.unpushed()),
  'project-folder': () =>
    branch(pageStates.uncommitted(), { checkout: folder({ name: 'booking', kind: 'home' }, 2) }),
  managed: () =>
    branch(mergedWith(0), {
      checkout: folder({ name: 'nevo-4', managed: true }),
      specifications: [archived],
    }),
  /** Files that this person cannot see, or nobody can now. */
  'closed-files': () => branch(pageStates.uncommitted(), { checkout: folder({}, 2, false) }),
  'folder-missing': () =>
    branch(pageStates.unpushed(), {
      checkout: { state: 'missing', worktree: worktree('repo-page', { missing: true }) },
    }),
  rebase: () => branch(pageStates['git-operation'](), { checkout: folder({ rebasing: true }, 2) }),
  merged: () => {
    const merged = mergedWith(0);

    return branch(
      {
        ...merged,
        remote: remoteOf({
          branch: {
            name: NAME,
            head: HEAD,
            state: 'unpublished',
            outgoing: { code: 0, records: 0, commits: [] },
            incoming: { total: 0, commits: [] },
          },
        }),
      },
      { upstream: gone, ahead: 24 },
    );
  },
  'merged-newer': () => branch(mergedWith(2), { checkout: folder() }),
  'merge-unknown': () => branch(pageStates['other-host'](), { ahead: 9 }),
  'never-pushed': () => branch(pageStates['first-push'](), { ahead: 7 }),
  'deleted-on-remote': () =>
    branch(pageStates['first-push'](), { ahead: 7, upstream: gone, checkout: folder() }),
  /** All of its commits are in main; only files under `specs/` differ. */
  'only-specs': () => {
    const merged = mergedWith(0);
    const paths = ['specs/nevo-4/spec.md', 'specs/nevo-4/tasks/T-01.md'];

    return branch({
      ...merged,
      comparison: {
        ...merged.comparison!,
        integration: { state: 'changes', base: BASE, paths, total: paths.length },
      },
      changed: { [HEAD]: paths },
    });
  },
  'no-remote': (): NamedState => ({
    ...branch(pageStates['no-remote'](), { checkout: folder({}, 1) }),
    hasNoRemote: true,
  }),
  'signed-out': () => {
    const state = pageStates.unpushed();

    return branch({
      ...state,
      requests: {
        ...requestsOf([]),
        readAt: undefined,
        failure: { kind: 'no-credentials', signIn: { command: 'gh auth login' } },
      },
    });
  },
  main: (): NamedState => ({
    name: 'main',
    checkout: folder({ name: 'booking', kind: 'home' }),
    reads: {
      ...pageStates.unpushed(),
      status: statusOf(previewOf({ ahead: 2 }), false),
      comparison: undefined,
      remote: remoteOf({ unpushed: chain(2) }),
      lists: { outgoing: chain(2), branch: chain(2) },
      requests: requestsOf([]),
    },
  }),
  'main-in-sync': (): NamedState => ({
    name: 'main',
    checkout: folder({ name: 'booking', kind: 'home' }),
    reads: { ...nothingOwn(0), status: statusOf(previewOf({ ahead: 0 }), false) },
  }),
  /** Its commits are in main, and nobody knows of a pull request. */
  'old-merged': () => branch(nothingOwn(12)),
  /** Merged with a merge commit: main has the commits themselves. */
  'merge-commit': () =>
    branch({
      ...nothingOwn(3),
      requests: requestsOf([
        pullOf({ state: 'merged', endedAt: minutesAgo(300), headCommit: HEAD }),
      ]),
    }),
  /** Of an active Specification, whose own page needs a worktree. */
  'specification-elsewhere': () => branch(pageStates.unpushed(), { specifications: [active] }),
  /** As many commits as a branch of another history has. */
  huge: () =>
    branch(
      {
        ...pageStates.unpushed(),
        status: statusOf(previewOf({ ahead: 20_000, behind: 312 })),
        comparison: comparisonOf({
          commits: { total: 20_000, merged: [], rest: 20_000 },
          integration: { state: 'unknown', reason: 'failed' },
        }),
        remote: remoteOf({ unpushed: chain(20_000) }),
        requests: requestsOf([], { create: 'available' }),
        lists: { branch: chain(20_000), outgoing: chain(20_000) },
      },
      { ahead: 20_000 },
    ),
  unknown: (): NamedState => ({
    name: 'feature/no-such-branch',
    isUnknown: true,
    checkout: NOWHERE,
    reads: pageStates.clean(),
  }),
} satisfies Record<string, () => NamedState>;

export type NamedBranchStateName = keyof typeof make;
export const namedBranchStateNames = Object.keys(make) as NamedBranchStateName[];
export const namedBranchState = (name: NamedBranchStateName): NamedState => make[name]();

/** The project that has this branch, beside `main`. */
export function projectOf({ listed, hasNoRemote }: NamedState): ProjectRepository {
  const { integration, ...project } = repositoryOf(listed ? [listed] : []);

  return hasNoRemote
    ? { ...project, remote: null, integration: { ...integration!, remote: undefined } }
    : { ...project, integration };
}

const refused = (code: string, status = 404) =>
  new ApiError({
    kind: 'not-found',
    operation: 'git.read',
    outcome: 'not-applied',
    retryable: false,
    status,
    code,
  });

/** What a test changes between two reads of the folder. */
export interface FolderNow {
  /** In place of the state's own answer. */
  checkout?: RepositoryBranchWorktree | undefined;
  /** The list of its files comes after this. */
  files?: Promise<unknown>;
}

/**
 * Every read of a branch by its name; a read of a Specification is refused. `isAny`: of every branch
 * the same, for a page that leads to one.
 */
export function namedBranchApis(
  state: NamedState,
  requests: string[] = [],
  isAny = false,
  now: FolderNow = {},
) {
  const { reads, checkout, isUnknown } = state;
  const git = gitOf({
    files: reads.git?.files ?? [],
    canViewWorktree: checkout.state === 'present' && checkout.canViewWorktree,
  });
  const count = checkout.state === 'present' ? checkout.uncommittedFiles : 0;
  const known = count > git.files.length ? filesOf(...FILES, 'src/booking/week.ts') : git.files;
  const changes = changesApi({ ...reads, git: { ...git, files: known.slice(0, count) } });
  const updates = fakeBranchUpdateApi(reads.status!, {
    commits: reads.lists?.branch ?? chain(reads.comparison?.commits.total ?? 0),
    ...(reads.lists ? { lists: reads.lists } : {}),
    ...(reads.comparison ? { comparison: () => reads.comparison! } : {}),
  });
  const remotes = fakeBranchRemoteApi(undefined);
  /** Only of this branch, and only by its name. */
  const ofName =
    <Input extends readonly unknown[], Answer>(
      read: string,
      answer: (ref: BranchRef, ...input: Input) => Promise<Answer>,
      code = 'BRANCH_UPDATE_NOT_FOUND',
    ) =>
    (ref: BranchRef, ...input: Input): Promise<Answer> => {
      requests.push(read);

      const { branch: name } = ofBranch(ref);

      return name !== undefined && (isAny || name === state.name) && !isUnknown
        ? answer(ref, ...input)
        : Promise.reject(refused(code));
    };

  const branchUpdateApi: BranchUpdateApi = {
    ...updates,
    statusByName: ofName('status', (ref) => {
      const { status } = reads;
      if (status?.kind !== 'preview') {
        throw new Error('A branch by its name has only a preview');
      }

      const { integration, relation, blockers, head } = status.preview;

      return Promise.resolve({
        kind: 'preview',
        preview: { branch: ofBranch(ref).branch!, head: head!, integration, relation, blockers },
        canUpdate: status.canUpdate !== false,
        canCompare: status.canCompare !== false,
      });
    }),
    comparison: ofName('comparison', (...input: Parameters<BranchUpdateApi['comparison']>) =>
      updates.comparison(...input),
    ),
    commits: ofName('commits', (...input: Parameters<BranchUpdateApi['commits']>) =>
      updates.commits(...input),
    ),
  };
  const branchRemoteApi: BranchRemoteApi = {
    ...remotes,
    state: ofName('remote', (ref) => {
      const { remote } = reads;

      return Promise.resolve(
        remote?.remote && remote.branch
          ? { ...remote, branch: { ...remote.branch, name: ofBranch(ref).branch! } }
          : (remote ?? { remote: null }),
      );
    }),
  };
  const changeRequestsApi: ChangeRequestsApi = {
    ...fakeChangeRequestsApi('running'),
    list: ofName('pulls', () => Promise.resolve(reads.requests!)),
  };
  const commitChangesApi: CommitChangesApi = {
    ...changes,
    manifest: ofName(
      'changes',
      (...input: Parameters<CommitChangesApi['manifest']>) => changes.manifest(...input),
      'COMMIT_NOT_FOUND',
    ),
    rangeManifest: ofName(
      'changes',
      (...input: Parameters<CommitChangesApi['rangeManifest']>) => changes.rangeManifest(...input),
      'COMMIT_NOT_FOUND',
    ),
    worktreeManifest: ofName(
      'files',
      async (...input: Parameters<CommitChangesApi['worktreeManifest']>) => {
        await now.files;

        return changes.worktreeManifest(...input);
      },
      'COMMIT_NOT_FOUND',
    ),
  };

  return {
    checkout: ofName('checkout', () => Promise.resolve(now.checkout ?? checkout)),
    services: { branchUpdateApi, branchRemoteApi, changeRequestsApi, commitChangesApi },
  };
}
