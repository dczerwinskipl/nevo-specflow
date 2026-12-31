import type {
  BranchUpdateBlocker,
  MergeState,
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
  TIP,
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  mergeOf,
  minutesAgo,
  previewOf,
  pullOf,
  remoteOf,
  requestsOf,
  shaOf,
  statusOf,
} from '../repository/reads.stories-support';
import { changesApi } from '../repository/RepositoryPage.stories-support';
import { movingBranch, type Refusals } from './movingBranch.stories-support';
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
/** A checkout that SpecFlow knows; it moves no files in another one. */
const KNOWN = { workspaceId: 'workspace-7' } as const;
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
/** `kinds` stand in the way of the branch, as both reads of it say. */
const blocked = (
  { remote, status, ...reads }: PageState,
  ...kinds: readonly BranchUpdateBlocker['kind'][]
): PageState => {
  const blockers = kinds.map((kind) => ({ kind, summary: '-', reason: '-', remedy: '-' }));

  return {
    ...reads,
    remote: remote?.remote ? { ...remote, blockers } : remote,
    status:
      status?.kind === 'preview' ? { ...status, preview: { ...status.preview, blockers } } : status,
  };
};

/** What the host says, without a pull request that could be created. */
const hosted = (reads: PageState, overrides: Parameters<typeof requestsOf>[1] = {}): PageState => {
  if (reads.requests?.status !== 'available') {
    return reads;
  }

  const { create: _create, ...requests } = reads.requests;

  return { ...reads, requests: { ...requests, ...overrides } };
};

/** SpecFlow does not write to it for good. */
const offLimits = (reads: PageState, kind: BranchUpdateBlocker['kind']) =>
  hosted(blocked(reads, kind));

const HOME = { name: 'booking', kind: 'home', ...KNOWN } as const;
const main = (reads: PageState, uncommittedFiles = 0): NamedState => ({
  name: 'main',
  checkout: folder(HOME, uncommittedFiles),
  reads: offLimits(reads, 'on-integration-branch'),
});
const draftOf = (blockers: MergeState['blockers']): PageState => {
  const reads = pageStates['pull-ready']();

  return hosted(reads, {
    changeRequests: [
      pullOf({
        draft: true,
        headline: 'ci-passed',
        commits: 149,
        ci: { result: 'passed', required: true, passed: 5, total: 5 },
        merge: mergeOf('blocked', { blockers }),
      }),
    ],
  });
};

const LOCAL = chain(2, { base: shaOf('head~2') });
/** Merged in Git, and the Runtime confirms it for the open pull request. `localCommits`: only here. */
const inMain = (localCommits = 0): PageState => {
  const headCommit = localCommits > 0 ? shaOf(`head~${String(localCommits)}`) : HEAD;

  return hosted(
    {
      ...pageStates['pull-ready'](),
      status: statusOf(previewOf({ ahead: 149 + localCommits, behind: 1 })),
      comparison: comparisonOf({
        commits: { total: 149, merged: [], rest: 0 },
        integration: { state: 'integrated' },
      }),
    },
    {
      changeRequests: [
        pullOf({
          headline: 'ready',
          commits: 149,
          headCommit,
          ci: { result: 'passed', required: true, passed: 5, total: 5 },
          merge: mergeOf('ready', { headCommit }),
          integrated: { headCommit, ...(localCommits > 0 ? { localCommits } : {}) },
        }),
      ],
    },
  );
};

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
/** SpecFlow takes no letters with accents. */
const REFUSED_NAME = 'feature/godziny-w-święta';

const IN_MAIN = chain(3, { head: TIP, base: HEAD });
const mainBehind = (): PageState => ({
  ...nothingOwn(3),
  status: statusOf(previewOf({ ahead: 0, behind: 3 }), false),
  remote: remoteOf({
    origin: IN_MAIN,
    integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 3 } },
  }),
  lists: { origin: IN_MAIN, incoming: IN_MAIN },
});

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
  'project-folder': () => branch(pageStates.uncommitted(), { checkout: folder(HOME, 2) }),
  managed: () =>
    branch(mergedWith(0), {
      checkout: folder({ ...KNOWN, name: 'nevo-4', managed: true }),
      specifications: [archived],
    }),
  /** Files that this person cannot see, or nobody can now. */
  'closed-files': () => branch(pageStates.uncommitted(), { checkout: folder({}, 2, false) }),
  'folder-missing': () =>
    branch(blocked(pageStates.unpushed(), 'worktree-missing'), {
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
  main: () =>
    main({
      ...pageStates.unpushed(),
      status: statusOf(previewOf({ ahead: 2 }), false),
      comparison: undefined,
      remote: remoteOf({ unpushed: chain(2) }),
      lists: { outgoing: chain(2), branch: chain(2) },
      requests: requestsOf([]),
    }),
  'main-in-sync': () =>
    main({ ...nothingOwn(0), status: statusOf(previewOf({ ahead: 0 }), false) }),
  'main-to-pull': () => main(mainBehind()),
  /** The settings of the project protect it too, which changes nothing here. */
  'main-protected': (): NamedState => {
    const state = main(mainBehind());
    const both = ['on-integration-branch', 'branch-protected'] as const;

    return { ...state, reads: hosted(blocked(state.reads, ...both)) };
  },
  /** Without the right to pull it. */
  'main-no-right': () => {
    const reads = mainBehind();
    const { remote } = reads;

    return main({
      ...reads,
      remote: remote?.remote
        ? { ...remote, can: { ...remote.can, pullIntegration: false } }
        : remote,
    });
  },
  /** Pushed by somebody else, with commits here that nobody pushed: it moves only forward. */
  'main-diverged': () => {
    const reads = mainBehind();

    return main({
      ...reads,
      remote: remoteOf({
        unpushed: chain(1),
        origin: IN_MAIN,
        integration: { branch: 'main', ref: 'origin/main', local: { ahead: 1, behind: 3 } },
      }),
      lists: { ...reads.lists, outgoing: chain(1) },
    });
  },
  /** An active Specification is worked on in the main folder while that is on `main`. */
  'main-with-specification': (): NamedState => ({
    ...main({ ...nothingOwn(0), status: statusOf(previewOf({ ahead: 0 }), false) }, 1),
    listed: branchOf('main', {
      worktree: worktree('booking', HOME),
      upstream: { ref: 'origin/main' },
      specifications: [active],
    }),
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
  /** Of an active Specification, whose own page needs a worktree: the host merges it without one. */
  'specification-elsewhere': () =>
    branch(offLimits(pageStates.unpushed(), 'specification-branch'), { specifications: [active] }),
  /** Its commits have the files of one that is not here; the host merges it as any other. */
  'specification-in-commits': () =>
    branch(offLimits(pageStates.unpushed(), 'specification-branch')),
  'specifications-unknown': () =>
    branch(offLimits(pageStates['first-push'](), 'specifications-unknown')),
  protected: () => branch(offLimits(pageStates['local-work'](), 'branch-protected')),
  /** The remote has it at an older commit, and every commit is on some branch there. */
  'protected-remote-older': () => {
    const { branch: ofRemote, ...remote } = remoteOf();

    return branch(
      offLimits(
        {
          ...pageStates['clean-no-pull'](),
          remote: {
            ...remote,
            branch: { ...ofRemote!, state: 'to-push', ahead: 2, remoteHead: shaOf('head~2') },
          },
        },
        'branch-protected',
      ),
    );
  },
  /** Everything is pushed, so nothing is missing from the page. */
  'protected-in-sync': () => branch(offLimits(pageStates['pull-ready'](), 'branch-protected')),
  'name-refused': (): NamedState => ({
    ...branch(offLimits(pageStates['first-push'](), 'branch-name-refused'), { ahead: 7 }),
    name: REFUSED_NAME,
    listed: branchOf(REFUSED_NAME, { ahead: 7 }),
  }),
  'to-pull': () => branch(pageStates.pull(), { checkout: folder(KNOWN) }),
  /** In a worktree that SpecFlow does not know: it changes no files there. */
  'to-pull-elsewhere': () => branch(pageStates.pull(), { checkout: folder() }),
  diverged: () => branch(pageStates.diverged(), { checkout: folder(KNOWN) }),
  /** Without a pull request, which would need the same. */
  'diverged-no-pull': () =>
    branch(
      { ...pageStates.diverged(), requests: requestsOf([], { create: 'pull-first' }) },
      { checkout: folder(KNOWN) },
    ),
  'no-pull': () => branch(pageStates['clean-no-pull'](), { checkout: folder(KNOWN) }),
  /** Only the number of its uncommitted files is known. */
  'no-pull-closed-files': () =>
    branch(pageStates['clean-no-pull'](), { checkout: folder(KNOWN, 3, false) }),
  'no-pull-unpushed': () =>
    branch({
      ...pageStates.unpushed(),
      requests: requestsOf([], { create: 'available' }),
    }),
  /** New work after a merge that the branch does not have. */
  'update-first': () => {
    const reads = pageStates['after-merge']();

    return branch({ ...reads, status: statusOf(previewOf({ ahead: 149, behind: 3 })) });
  },
  /** Behind main, with nothing else to do. */
  'to-update': () => branch(pageStates['behind-clean'](), { checkout: folder(KNOWN) }),
  /** Git found out where the merge would stop. */
  'update-conflict': () =>
    branch({ ...pageStates.behind(), requests: requestsOf([]) }, { checkout: folder(KNOWN) }),
  /** Both sides changed the same files, and Git cannot say whether they conflict. */
  'update-unsure': () => branch(pageStates['behind-unknown'](), { checkout: folder(KNOWN) }),
  /** main has reverted some of what was merged from the branch. */
  'update-taken-back': () => {
    const reads = pageStates['behind-clean']();

    return branch(
      {
        ...reads,
        status: statusOf(
          previewOf({
            ahead: 149,
            behind: 3,
            merged: {
              references: ['#80'],
              takenBack: {
                references: ['#80'],
                paths: FILES,
                count: FILES.length,
                canKeep: true,
                remove: { consequences: [], bothSides: { count: 0, paths: [] } },
              },
            },
          }),
        ),
      },
      { checkout: folder(KNOWN) },
    );
  },
  /** Git would merge otherwise in a folder. */
  'update-settings': () => {
    const reads = pageStates['behind-clean']();
    const settings = ['merge.verifysignatures', `branch.${NAME}.mergeoptions`];
    const blocker = { kind: 'merge-settings', summary: '-', reason: '-', remedy: '-' } as const;

    return branch(
      {
        ...reads,
        status: statusOf(
          previewOf({ ahead: 149, behind: 3, blockers: [{ ...blocker, settings }] }),
        ),
      },
      { checkout: folder(KNOWN) },
    );
  },
  ready: () => branch(pageStates['pull-ready'](), { checkout: folder(KNOWN) }),
  /** Merged in Git; its pull request is still open. */
  'ready-all-in-main': () =>
    branch({
      ...pageStates['pull-ready'](),
      status: statusOf(previewOf({ ahead: 149, behind: 1 })),
      comparison: comparisonOf({
        commits: { total: 149, merged: [], rest: 0 },
        integration: { state: 'integrated' },
      }),
    }),
  /** The same, confirmed for the commit of the open pull request. */
  'in-main': () => branch(inMain()),
  'in-main-local': () => {
    const reads = inMain(2);

    return branch({
      ...reads,
      comparison: comparisonOf({ commits: { total: 151, merged: [], rest: 2 } }),
      remote: remoteOf({ unpushed: LOCAL }),
      lists: { ...reads.lists, outgoing: LOCAL },
    });
  },
  /** Without the right to merge, which closing needs too. */
  'in-main-no-right': () => branch(hosted(inMain(), { can: { push: true, merge: false } })),
  draft: () => branch(draftOf([{ kind: 'draft' }])),
  'draft-review': () =>
    branch(draftOf([{ kind: 'draft' }, { kind: 'review', approvals: { given: 0, required: 1 } }])),
  'ci-failed': () => branch(pageStates['pull-ci-failed']()),
  /** Who holds the folder is not said by name. */
  'agent-works': () =>
    branch(blocked(pageStates['agent-works'](), 'agent-turn'), { checkout: folder(KNOWN, 3) }),
  'read-only': () => branch(pageStates['read-only'](), { checkout: folder(KNOWN, 0, false) }),
  /** With the right to merge at the host, and no other. */
  'merge-only': () => {
    const { requests } = pageStates.unpushed();

    return branch(
      {
        ...pageStates['read-only'](),
        ...(requests?.status === 'available'
          ? { requests: { ...requests, can: { push: false, merge: true } } }
          : {}),
      },
      { checkout: folder(KNOWN, 0, false) },
    );
  },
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
 * Every read and command of a branch by its name; one of a Specification is refused. `isAny`: of every
 * branch the same, for a page that leads to one.
 */
export function namedBranchApis(
  state: NamedState,
  requests: string[] = [],
  isAny = false,
  folderNow: FolderNow = {},
  refusals: Refusals = {},
) {
  const { checkout, isUnknown } = state;
  const moving = movingBranch(state.name, state, refusals);
  const git = gitOf({
    files: state.reads.git?.files ?? [],
    canViewWorktree: checkout.state === 'present' && checkout.canViewWorktree,
  });
  const count = checkout.state === 'present' ? checkout.uncommittedFiles : 0;
  const known = count > git.files.length ? filesOf(...FILES, 'src/booking/week.ts') : git.files;
  const changes = changesApi({ ...state.reads, git: { ...git, files: known.slice(0, count) } });
  const updates = () => {
    const { status, lists, comparison } = moving.now().reads;

    return fakeBranchUpdateApi(status!, {
      commits: lists?.branch ?? chain(comparison?.commits.total ?? 0),
      ...(lists ? { lists } : {}),
      ...(comparison ? { comparison: () => comparison } : {}),
    });
  };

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
    ...updates(),
    statusByName: ofName('status', (ref) => {
      const { status } = moving.now().reads;
      if (status?.kind !== 'preview') {
        throw new Error('A branch by its name has only a preview');
      }

      const {
        specId: _specId,
        workspaceId: _workspaceId,
        checkout: _checkout,
        startPoint: _startPoint,
        consequences: _consequences,
        head,
        ...preview
      } = status.preview;

      return Promise.resolve({
        kind: 'preview',
        preview: { ...preview, branch: ofBranch(ref).branch!, head: head! },
        canUpdate: status.canUpdate !== false,
        canCompare: status.canCompare !== false,
      });
    }),
    updateByName: ofName('update', moving.updates.updateByName),
    comparison: ofName('comparison', (...input: Parameters<BranchUpdateApi['comparison']>) =>
      updates().comparison(...input),
    ),
    commits: ofName('commits', (...input: Parameters<BranchUpdateApi['commits']>) =>
      updates().commits(...input),
    ),
  };
  const branchRemoteApi: BranchRemoteApi = {
    ...remotes,
    state: ofName('remote', (ref) => {
      const { remote } = moving.now().reads;

      return Promise.resolve(
        remote?.remote && remote.branch
          ? { ...remote, branch: { ...remote.branch, name: ofBranch(ref).branch! } }
          : (remote ?? { remote: null }),
      );
    }),
    push: ofName('push', moving.remote.push),
    pull: ofName('pull', moving.remote.pull),
  };
  const changeRequestsApi: ChangeRequestsApi = {
    ...fakeChangeRequestsApi('running'),
    list: ofName('pulls', () => Promise.resolve(moving.now().reads.requests!)),
    details: ofName('pull-details', moving.host.details),
    form: ofName('form', moving.host.form),
    create: ofName('create', moving.host.create),
    creationStage: ofName('creation-stage', moving.host.creationStage),
    squashMessage: ofName('squash-message', moving.host.squashMessage),
    markReady: ofName('ready', moving.host.markReady),
    merge: ofName('merge', moving.host.merge),
    close: ofName('close', moving.host.close),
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
        await folderNow.files;

        return changes.worktreeManifest(...input);
      },
      'COMMIT_NOT_FOUND',
    ),
  };

  return {
    checkout: ofName('checkout', () =>
      Promise.resolve(folderNow.checkout ?? moving.now().checkout),
    ),
    pullMain: moving.pullMain,
    services: { branchUpdateApi, branchRemoteApi, changeRequestsApi, commitChangesApi },
  };
}
