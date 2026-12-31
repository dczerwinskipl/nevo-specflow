import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { COMMIT_PATCH_LARGE_LINES, type CommitFilePatch } from '@nevo/specflow-contracts/documents';
import type {
  BranchUpdateErrorBody,
  ContinueReadiness,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useState } from 'react';
import { createSpecsFixture } from '../../../../test-support/specs/overview/fixtures';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createAuthStore } from '../../../auth/store';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { specificationKeys } from '../../specs/read-model';
import type { BranchUpdateApi } from '../branch-update/api';
import { savedMarksOf, type SavedMarks } from '../branch-update/reviewMarks';
import type { BranchRemoteApi } from '../read-model';
import {
  fakeBranchUpdateApi,
  type BranchUpdateCall,
  PROVIDERS,
  stoppedSession,
} from '../branch-update/BranchUpdate.stories-support';
import {
  fakeChangeRequestsApi,
  squashMessage,
} from '../change-requests/changeRequests.stories-support';
import type { CommitChangesApi } from '../changes/api';
import { fakeChangedFile, fakeManifest, fakeWorktree } from '../changes/api.stories-support';
import { fakeBranchRemoteApi } from '../remote/remote.stories-support';
import {
  pageStates,
  type PageRead,
  type PageState,
  type PageStateName,
} from './pageStates.stories-support';
import { deletionOf, patchOf } from './patches.stories-support';
import { chain, minutesAgo, previewOf, SPEC, statusOf } from './reads.stories-support';

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const noAnswer = () =>
  new ApiError({
    kind: 'server',
    operation: 'git.read',
    outcome: 'not-applied',
    retryable: false,
    status: 500,
    code: 'GIT_UNREADABLE',
    cause: new Error('Git did not answer'),
  });
const never = () => new Promise<never>(() => undefined);

const FEW = [
  'src/app/routes.tsx',
  'src/booking/CalendarPage.tsx',
  'src/booking/SlotPicker.tsx',
  'src/booking/api.ts',
  'src/booking/slots.ts',
  'src/booking/week.ts',
];

/** The files of a merge that a test writes: every read says what they hold when it is asked. */
export interface MergeDisk {
  /** The content by path, `undefined` for a deleted file; one that is not named never changes. */
  readonly files: Map<string, string | undefined>;
  /** These are the same as in the last commit: the list of uncommitted files does not name them. */
  readonly unchanged?: ReadonlySet<string>;
  /** The list of uncommitted files waits for this. */
  listAfter?: Promise<void>;
  /** So do the diffs of the files on that list. */
  readonly diffsAfter?: Promise<void>;
  /** They cannot be read now. */
  diffsFail?: boolean;
  /** Files with too many changed lines to show their diff at once. */
  readonly large?: ReadonlySet<string>;
}

const FIRST = '1'.repeat(64);

function writtenOn({ files }: MergeDisk) {
  const at = <File extends { readonly path: string }>(file: File): File => {
    if (!files.has(file.path)) {
      return file;
    }

    const content = files.get(file.path);

    return {
      ...file,
      content,
      ...('present' in file ? { present: content !== undefined } : {}),
    };
  };

  return (readiness: ContinueReadiness): ContinueReadiness => ({
    ...readiness,
    conflicts: readiness.conflicts.map(at),
    outsideChanges: readiness.outsideChanges.map(at),
    included: readiness.included.map(at),
    reviewFingerprint: [...files].reduce(
      (hash, [, content]) => (content ?? '0').slice(0, 1) + hash.slice(0, -1),
      readiness.reviewFingerprint,
    ),
  });
}

/** Every commit and comparison answers with the state's files for its last commit, or with a few. */
export function changesApi(
  state: Partial<Pick<PageState, 'changed' | 'holds' | 'git' | 'status' | 'asInLastCommit'>>,
  disk?: MergeDisk,
): CommitChangesApi {
  const filesOf = (sha: string) =>
    fakeManifest((state.changed?.[sha] ?? FEW).map((path) => fakeChangedFile(path)));
  const patches = (paths: readonly { readonly path: string }[], hasMarkers = false) =>
    paths.map(({ path }): CommitFilePatch => {
      const patch = patchOf(path, hasMarkers);

      return { path, state: 'patch', patch, bytes: patch.length };
    });
  const range = (head: string) => {
    const { sha: _sha, parent: _parent, ...body } = filesOf(head);

    return body;
  };

  const isHeld = state.holds?.includes('files');
  const onDisk = (state.git?.files ?? []).map(({ path }) => path);
  const merge = state.status?.kind === 'operation' ? state.status.readiness : undefined;
  const isDeleted = (path: string) =>
    merge?.conflicts.some((file) => file.path === path && !file.present) === true;
  const hasMarkers = (path: string) =>
    merge?.conflicts.some((file) => file.path === path && file.markers) === true;

  return {
    manifest: (_spec, sha) => Promise.resolve({ ...filesOf(sha), sha }),
    patches: (_spec, sha, { files }) => Promise.resolve({ sha, files: patches(files) }),
    rangeManifest: (_spec, base, head) =>
      isHeld ? never() : Promise.resolve({ base, head, ...range(head) }),
    rangePatches: (_spec, base, head, { files }) =>
      Promise.resolve({ base, head, files: patches(files) }),
    worktreeManifest: async () => {
      if (isHeld) {
        return never();
      }

      if (state.git?.canViewWorktree === false) {
        throw new Error('The page asked for files that this person may not read');
      }

      await disk?.listAfter;

      return fakeWorktree(
        onDisk
          .filter((path) => !disk?.unchanged?.has(path) && !state.asInLastCommit?.includes(path))
          .map((path) => ({
            path,
            ...(path.endsWith('.png')
              ? { binary: true, additions: 0, deletions: 0, oldSize: 48_200, newSize: 51_700 }
              : isDeleted(path)
                ? { status: 'D', additions: 0, deletions: deletionOf(path).deletions }
                : {}),
            ...(disk?.large?.has(path) ? { additions: COMMIT_PATCH_LARGE_LINES + 1 } : {}),
            content: disk?.files.has(path)
              ? disk.files.get(path)
              : isDeleted(path)
                ? undefined
                : FIRST,
          })),
        minutesAgo(0),
      );
    },
    worktreePatches: async (_spec, { files }) => {
      await disk?.diffsAfter;
      if (disk?.diffsFail) {
        throw noAnswer();
      }

      return {
        files: files.map(({ path, content }) => {
          if (disk?.files.has(path) && disk.files.get(path) !== content) {
            return { path, state: 'stale' as const };
          }

          const patch = isDeleted(path) ? deletionOf(path).patch : patchOf(path, hasMarkers(path));

          return { path, state: 'patch' as const, patch, bytes: patch.length };
        }),
      };
    },
    conflictPatches: (_spec, { head, tip, paths }) =>
      Promise.resolve({
        head,
        tip,
        files: patches(
          paths.map((path) => ({ path })),
          true,
        ),
      }),
  };
}

/** What this tab knows of the review before the page is loaded: of the state, and nothing else. */
function saveReview({ status, reviewed = [], changedSince = [] }: PageState, saved: SavedMarks) {
  if (status?.kind !== 'operation' || !status.readiness) {
    return;
  }

  const { conflicts, reviewFingerprint: fingerprint } = status.readiness;
  saved.save(
    status.operation.operationId,
    conflicts
      .filter(({ path }) => reviewed.includes(path))
      .map(({ path, content: now, present }) => {
        const content = changedSince.includes(path) ? 'e'.repeat(64) : now;

        return { path, shown: present ? (content ?? 'not-shown') : 'absent', content, fingerprint };
      }),
  );
}

export interface RepositoryPageStoryProps {
  readonly state: PageStateName;
  /** As in the address: `show=pull&item=80`. */
  readonly search?: string;
  readonly locale?: AppLocale;
  /** In place of a new one, for a test that reads where the application went. */
  readonly history?: RouterHistory;
  /** In place of the reads that fail in this state: a test can let them answer again. */
  readonly fails?: Set<PageRead>;
  /** Reads that have no answer yet: a test can stop them after the first one. */
  readonly hangs?: Set<PageRead>;
  /** Files of the merge that a test writes meanwhile. */
  readonly disk?: MergeDisk;
  /** The next update stops at conflicts. */
  readonly updateStops?: boolean;
  /** The same tab loads the page again. */
  readonly isReload?: boolean;
  /** Receives every command of a branch update. */
  readonly calls?: BranchUpdateCall[];
  /** Commands that the Engine refuses once. */
  readonly refuse?: Partial<Record<string, BranchUpdateErrorBody>>;
}

function createApplication({
  state: name,
  search = '',
  history,
  ...props
}: RepositoryPageStoryProps) {
  const state: PageState = pageStates[name]();
  const fails = props.fails ?? new Set(state.fails);
  /** `answer`, unless this read fails or hangs now. */
  const unlessFails =
    <Input extends readonly unknown[], Answer>(
      read: PageRead,
      answer: (...input: Input) => Promise<Answer>,
    ) =>
    (...input: Input): Promise<Answer> =>
      props.hangs?.has(read)
        ? never()
        : fails.has(read)
          ? Promise.reject(noAnswer())
          : answer(...input);
  const { status, remote, requests, comparison, lists, holds } = state;
  const isHeld = holds?.includes('all') === true;
  const held = <T extends object>(api: T, ...reads: readonly (keyof T)[]): T =>
    isHeld ? { ...api, ...Object.fromEntries(reads.map((read) => [read, never])) } : api;
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  // As the project Runtime answers: a checkout, and no repository projection.
  const { repoContext: _none, ...workspace } = createSpecificationWorkspaceFixture('working', SPEC);
  queryClient.setQueryData(specificationKeys.detail(SPEC), {
    ...workspace,
    key: SPEC,
    title: 'Kalendarz rezerwacji',
    checkout: { kind: 'linked' },
    hasCheckout: true,
  });
  const answers = fakeBranchUpdateApi(status!, {
    ...(props.calls ? { calls: props.calls } : {}),
    ...(props.refuse ? { refuse: props.refuse } : {}),
    commits: lists?.branch ?? chain(comparison?.commits.total ?? 0),
    ...(lists ? { lists } : {}),
    ...(comparison ? { comparison: () => comparison } : {}),
    ...(state.runs === 'update'
      ? { runsAt: { stage: 'merge-initiated' as const } }
      : { merges: props.updateStops !== true }),
  });
  const written = props.disk ? writtenOn(props.disk) : (readiness: ContinueReadiness) => readiness;
  let isAborted = false;
  const branches: BranchUpdateApi = {
    ...answers,
    abort: async (...input) => {
      const report = await answers.abort(...input);
      isAborted = true;

      return report;
    },
    status: async (...input) => {
      const read = await answers.status(...input);
      // After an operation of the story it is still this branch.
      if (read !== status && read.kind === 'preview' && input[2] === undefined) {
        return statusOf(
          previewOf({
            ahead: comparison?.commits.total ?? 0,
            behind: isAborted ? (lists?.incoming?.length ?? 0) : 0,
            fingerprint: read.preview.fingerprint,
          }),
        );
      }

      return read.kind === 'operation' && read.readiness
        ? { ...read, readiness: written(read.readiness) }
        : read;
    },
    readiness: async (...input) => written(await answers.readiness(...input)),
  };
  /** Of a merge that ended in the story, nothing is left on the disk. */
  const gitState = async () => {
    const isOver = status?.kind === 'operation' && (await branches.status(SPEC)).kind === 'preview';
    const { operation: _over, ...git } = state.git!;

    return isOver ? { ...git, files: [], waits: {} } : state.git!;
  };

  const changes = changesApi(state, props.disk);
  const remotes = fakeBranchRemoteApi(remote?.remote ? remote : undefined);
  /** An update that ended does not hold the branch any more. */
  const remoteState = async () => {
    const read = await remotes.state(SPEC);
    const isOver = status?.kind === 'operation' && (await branches.status(SPEC)).kind === 'preview';

    return isOver && read.remote
      ? {
          ...read,
          blockers: read.blockers.filter(({ kind }) => kind !== 'operation-in-progress'),
        }
      : read;
  };

  let wasPushed = false;
  let listedAfterPush = 0;
  /** The host has the pushed commit from its second answer on. */
  const pulls = async (): Promise<SpecChangeRequests> => {
    const read = await remotes.state(SPEC);
    if (!wasPushed || !read.remote || requests?.status !== 'available') {
      return requests!;
    }

    const headCommit = read.branch?.head;

    listedAfterPush += 1;

    return state.hostStays || listedAfterPush === 1
      ? requests
      : {
          ...requests,
          changeRequests: requests.changeRequests.map((pull) =>
            pull.state === 'open' && headCommit
              ? { ...pull, headCommit, headline: 'ci-running' as const }
              : pull,
          ),
        };
  };

  let isMerged = false;
  /** The list, and one of it with its details, say the same. */
  const hosted = async (): Promise<SpecChangeRequests> => {
    const read = await pulls();
    if (!isMerged || read.status !== 'available') {
      return read;
    }

    return {
      ...read,
      changeRequests: read.changeRequests.map(({ merge: _merge, headline: _headline, ...pull }) =>
        pull.state === 'open' ? { ...pull, state: 'merged', endedAt: minutesAgo(0) } : pull,
      ),
    };
  };

  const pullOf = async (number: number) => {
    const read = await hosted();

    return read.status === 'available'
      ? { ...read, one: read.changeRequests.find((pull) => pull.number === number) }
      : undefined;
  };

  const authStore = createAuthStore(
    {
      getSession: () => Promise.resolve(localSession),
      loginWithPassword: () => Promise.reject(new Error('No sign-in in this story')),
      startOidc: () => Promise.reject(new Error('No sign-in in this story')),
      logout: () => Promise.reject(new Error('No sign-out in this story')),
    },
    localSession,
  );
  if (props.isReload !== true) {
    saveReview(state, savedMarksOf(authStore));
  }

  const services = createSpecFlowAppServices({
    authStore,
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: { getOverview: () => Promise.resolve(createSpecsFixture()) },
    specificationApi: { getSpecificationWorkspace: never },
    // The agent of a merge that waits was stopped.
    managedSessionsApi: {
      ...createSpecFlowAppServices().managedSessionsApi,
      providers: () => Promise.resolve({ items: PROVIDERS }),
      snapshot: () => Promise.resolve(stoppedSession('interrupted')),
    },
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
    commitChangesApi: {
      ...changes,
      worktreeManifest: unlessFails(
        'files',
        (...input: Parameters<CommitChangesApi['worktreeManifest']>) =>
          changes.worktreeManifest(...input),
      ),
    },
    checkoutGitApi: held(
      {
        state: unlessFails('git', gitState),
        commit: () => Promise.reject(new Error('Nothing is committed in this story')),
      },
      'state',
    ),
    branchUpdateApi: {
      ...held(
        {
          ...branches,
          status: (spec, signal, from) =>
            unlessFails(
              from === 'upstream' ? 'upstream' : 'branch',
              (...input: Parameters<BranchUpdateApi['status']>) => branches.status(...input),
            )(spec, signal, from),
          commits: unlessFails('commits', (...input: Parameters<BranchUpdateApi['commits']>) =>
            branches.commits(...input),
          ),
        },
        'status',
        'comparison',
        'commits',
      ),
      ...(holds?.includes('comparison') ? { comparison: never } : {}),
    },
    branchRemoteApi: held(
      {
        ...remotes,
        push: async (...input: Parameters<BranchRemoteApi['push']>) => {
          const answer = await remotes.push(...input);
          wasPushed = true;

          return answer;
        },
        state: unlessFails('remote', remoteState),
      },
      'state',
    ),
    changeRequestsApi: held(
      {
        ...fakeChangeRequestsApi('running'),
        list: unlessFails('pulls', hosted),
        details: async (_spec, number) => {
          const read = await pullOf(number);

          return read
            ? {
                status: 'available',
                provider: read.provider,
                readAt: minutesAgo(0),
                ...(read.one ? { changeRequest: read.one } : {}),
              }
            : { status: 'unavailable', reason: 'no-remote' };
        },
        squashMessage: async (_spec, number) => squashMessage((await pullOf(number))?.one),
        merge: () => {
          isMerged = true;

          return Promise.resolve({ result: 'merged' });
        },
      },
      'list',
    ),
  });
  const address = `/specs/${SPEC}/repository${search ? `?${search}` : ''}`;

  return {
    queryClient,
    router: createSpecFlowRouter(
      history ?? createMemoryHistory({ initialEntries: [address] }),
      services,
    ),
  };
}

/** The application at the Repository page of a Specification, with the Runtime's answers. */
export function RepositoryPageStory(props: RepositoryPageStoryProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));

  return (
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={props.locale ?? 'pl'}>
          <RouterProvider router={router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
