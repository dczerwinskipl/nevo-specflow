import { useEffect, useMemo, useRef, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { HttpClientError } from '@nevo/http-client';
import type {
  CommitChangedFile,
  CommitChanges,
  CommitFilePatch,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';
import {
  AppShell,
  AppWorkspace,
  AppWorkspaceProvider,
  Typography,
  WorkspaceHeader,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
  useTheme,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import type { CommitChangesApi } from './api';
import { changesStack } from './changesStack';
import {
  DENIED_SHA,
  NOT_FOUND_SHA,
  STATE_FILES,
  UNAVAILABLE_SHA,
  commitFixture,
  largeLockfilePatch,
  type ChangedFile,
  type CommitFixture,
} from './fixtures.stories-support';
import type { ChangesIdentity } from './identity/identity';
import type { ChangesSource } from './source';
import { ChangesViewerStateProvider } from './state/changesTabState';

/*
 * The Changes viewer (#418) against an in-memory Runtime: the fixture commits as the Runtime's
 * manifests and patches, opened in a real `AppWorkspace` as a Session opens it (a stand-in Primary;
 * where it splits, the pinned Context tab and the viewer's tab opened wide; on a phone, pushed).
 * The entry points in the real
 * hosts are in `features/tasks/execution/changes/ChangesEntryPoints.stories.tsx`.
 */

export const STORY_SPEC_ID = 'example-app-messaging';

/** A short id from a fixture's text ("a1b2c3d") as a full object id. */
const fullId = (short: string) => short.padEnd(40, '0');

/** "12 KB" → 12 000 bytes. */
const bytesOf = (size: string | undefined) =>
  size === undefined ? undefined : Math.round(parseFloat(size) * 1000);

/** One fixture file as the Runtime's manifest describes it. */
function changedFile(file: ChangedFile): CommitChangedFile {
  const base: CommitChangedFile = {
    path: file.path,
    ...(file.previousPath ? { previousPath: file.previousPath } : {}),
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    binary: false,
    object: 'file',
    kind: file.kind === 'specflow-record' ? 'specflow-record' : 'code',
  };
  switch (file.special) {
    case 'binary': {
      const oldSize = bytesOf(file.detail?.from);
      const newSize = bytesOf(file.detail?.to);

      return {
        ...base,
        binary: true,
        additions: 0,
        deletions: 0,
        ...(oldSize !== undefined ? { oldSize } : {}),
        ...(newSize !== undefined ? { newSize } : {}),
      };
    }

    case 'mode-only':
      return {
        ...base,
        status: 'M',
        oldMode: file.detail?.from ?? '100644',
        newMode: file.detail?.to ?? '100755',
      };
    case 'submodule':
      return {
        ...base,
        object: 'submodule',
        submodule: { old: fullId(file.detail?.from ?? ''), new: fullId(file.detail?.to ?? '') },
      };
    case 'symlink':
      return {
        ...base,
        object: 'symlink',
        symlink: {
          ...(file.detail?.from ? { oldTarget: file.detail.from } : {}),
          ...(file.detail?.to ? { newTarget: file.detail.to } : {}),
        },
      };
    default:
      return base;
  }
}

/** A fixture commit as the Runtime's manifest. */
export function manifestOf(commit: CommitFixture): CommitChanges {
  const files = commit.files.map(changedFile);

  return {
    repository: 'story-repository',
    readKey: '0'.repeat(32),
    sha: commit.sha,
    parent: 'f'.repeat(40),
    totals: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
    files,
  };
}

/** The host's identity of a fixture commit. */
export function identityOf(commit: CommitFixture): ChangesIdentity {
  return {
    kind: 'attempt',
    step: commit.stepTitle,
    attempt: commit.attempt,
    ...(commit.workInProgress ? { workInProgress: true } : {}),
  };
}

function refusal(sha: string): ApiError | undefined {
  const http = (status: number, code: string, details?: object) =>
    new HttpClientError(code, { kind: 'http', status, data: { code, error: code, details } });
  switch (sha) {
    case NOT_FOUND_SHA:
      return new ApiError({
        kind: 'not-found',
        operation: 'git.changes',
        outcome: 'not-applied',
        retryable: false,
        status: 404,
        code: 'COMMIT_NOT_FOUND',
        cause: http(404, 'COMMIT_NOT_FOUND'),
      });
    case DENIED_SHA:
      return new ApiError({
        kind: 'forbidden',
        operation: 'git.changes',
        outcome: 'not-applied',
        retryable: false,
        status: 403,
        code: 'FORBIDDEN',
        cause: http(403, 'FORBIDDEN'),
      });
    case UNAVAILABLE_SHA:
      return new ApiError({
        kind: 'unavailable',
        operation: 'git.changes',
        outcome: 'not-applied',
        retryable: true,
        status: 503,
        code: 'SPEC_SOURCE_UNAVAILABLE',
        cause: http(503, 'SPEC_SOURCE_UNAVAILABLE', { cause: 'git-timeout' }),
      });
    default:
      return undefined;
  }
}

export interface StoryApiOptions {
  /** The manifest never answers: its skeleton stays. */
  readonly holdManifest?: boolean;
  /** No patch ever answers: every expanded card keeps its skeleton. */
  readonly holdPatches?: boolean;
  /** How long a manifest read or a patches request takes, in ms. */
  readonly delayMs?: number;
}

const never = () => new Promise<never>(() => undefined);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One patches request the story's Runtime answered, in order. */
export interface StoryPatchesCall {
  readonly paths: readonly string[];
  readonly full: boolean;
}

/**
 * The story's Runtime: the fixture commits' manifests and patches. The failing file of the states
 * commit answers `unavailable` until its third read (its own retry, then the owner's Retry).
 */
export function storyCommitChangesApi(
  options: StoryApiOptions = {},
): CommitChangesApi & { readonly calls: StoryPatchesCall[]; readonly inFlight: () => number } {
  const calls: StoryPatchesCall[] = [];
  let inFlight = 0;
  const reads = new Map<string, number>();
  const delay = options.delayMs ?? 150;

  const manifest = async (sha: string) => {
    if (options.holdManifest) {
      return never();
    }

    await wait(delay);
    const refused = refusal(sha);
    if (refused) {
      throw refused;
    }

    const commit = commitFixture(sha);
    if (!commit) {
      throw new Error(`No story commit ${sha}`);
    }

    const answer = manifestOf(commit);
    // The benchmark's first view starts here.
    performance.mark('changes-manifest');

    return answer;
  };

  const patches = async (sha: string, request: CommitPatchesRequest) => {
    calls.push({ paths: request.files.map((file) => file.path), full: request.full === true });
    if (options.holdPatches) {
      return never();
    }

    inFlight += 1;
    try {
      await wait(delay);
    } finally {
      inFlight -= 1;
    }

    const commit = commitFixture(sha);

    return request.files.map(({ path }): CommitFilePatch => {
      const count = (reads.get(path) ?? 0) + 1;
      reads.set(path, count);
      if (path === STATE_FILES.error && count < 3) {
        return { path, state: 'unavailable', cause: 'git-timeout' };
      }

      if (path === STATE_FILES.large) {
        const patch = largeLockfilePatch();

        return { path, state: 'patch', patch, bytes: patch.length };
      }

      const patch = commit?.patches[path];

      return patch === undefined
        ? { path, state: 'missing' }
        : { path, state: 'patch', patch, bytes: patch.length };
    });
  };

  // The uncommitted files and a conflict have stories of their own (`sources.stories-support.tsx`).
  const notServed = () => Promise.reject(new Error('not served by this story'));

  // A range is read as the fixture commit of its head, under the range's shas.
  return {
    worktreeManifest: notServed,
    worktreePatches: notServed,
    conflictPatches: notServed,
    calls,
    inFlight: () => inFlight,
    manifest: (_specId, sha) => manifest(sha),
    patches: async (_specId, sha, request) => ({ sha, files: await patches(sha, request) }),
    rangeManifest: async (_specId, base, head) => {
      const { sha: _sha, parent: _parent, ...body } = await manifest(head);

      return { base, head, ...body };
    },
    rangePatches: async (_specId, base, head, request) => ({
      base,
      head,
      files: await patches(head, request),
    }),
  };
}

export interface ChangesStoryArgs {
  readonly sha: string;
  readonly locale: 'en' | 'pl';
  /** Opens the commit as one side of the branch's comparison, from {@link STORY_RANGE_BASE}. */
  readonly range?: 'branch' | 'incoming';
  readonly holdManifest?: boolean;
  readonly holdPatches?: boolean;
  /** How long the story's Runtime takes to answer a manifest or patches request, in ms (150). */
  readonly delayMs?: number;
  /**
   * Overrides the theme once rendered: a screenshot run shows a story in the other theme (the
   * story's own globals win over the URL's).
   */
  readonly theme?: 'dark' | 'light';
}

/** The merge base a range story is pinned from. */
export const STORY_RANGE_BASE = '3c1a2b4'.padEnd(40, '0');

function ThemeOverride({ theme }: { readonly theme: 'dark' | 'light' | undefined }) {
  const { setPreference } = useTheme();
  useEffect(() => {
    if (theme) {
      setPreference(theme);
    }
  }, [setPreference, theme]);

  return null;
}

/**
 * The workspace around the viewer: a stand-in Primary and the viewer, opened as a Session opens
 * it (`ManagedSession`): where the workspace splits, a root tab beside the pinned Context; on a
 * phone, pushed with `open` (no pinned tab, so no tab strip replaces the screen's header).
 */
function StoryWorkspace({ args }: { readonly args: ChangesStoryArgs }) {
  const navigation = useSecondaryNavigation();
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const commit = commitFixture(args.sha);
  const identity = useMemo((): ChangesIdentity => {
    if (args.range) {
      return {
        kind: 'range',
        direction: args.range,
        headRef: args.range === 'branch' ? 'feat/checkout-retry' : 'main',
        integration: 'main',
      };
    }

    return commit ? identityOf(commit) : { kind: 'attempt', step: 'Implementation', attempt: 1 };
  }, [commit, args.range]);
  const opened = useRef(false);
  useRegisterPinnedSecondaryTab(
    supportsSplit ? { title: args.locale === 'pl' ? 'Kontekst' : 'Context' } : null,
  );
  useEffect(() => {
    if (!measured || opened.current) {
      return;
    }

    opened.current = true;
    const source: ChangesSource = args.range
      ? { kind: 'range', specId: STORY_SPEC_ID, base: STORY_RANGE_BASE, head: args.sha }
      : { kind: 'commit', specId: STORY_SPEC_ID, sha: args.sha };
    const params = { source, identity, onOpenCurrentVersion: () => undefined };
    void (supportsSplit
      ? navigation.openTab(changesStack, params)
      : navigation.open(changesStack, params));
  }, [navigation, measured, supportsSplit, args.sha, args.range, identity]);

  return (
    <AppWorkspace fit="available" split="dynamic">
      <AppWorkspace.Primary
        header={
          <WorkspaceHeader
            title={args.locale === 'pl' ? 'Sesja implementacji' : 'Implementation session'}
          />
        }
      >
        <div className="grid gap-2 p-4">
          <Typography variant="body-md" className="text-content-secondary">
            {args.locale === 'pl' ? 'Rozmowa z agentem.' : 'The conversation with the agent.'}
          </Typography>
        </div>
      </AppWorkspace.Primary>
      <AppWorkspace.Secondary header={<WorkspaceHeader title="Context" />}>
        <div className="p-4" />
      </AppWorkspace.Secondary>
    </AppWorkspace>
  );
}

export function StoryProviders({
  args,
  api,
  children,
}: {
  readonly args: Pick<ChangesStoryArgs, 'locale' | 'theme'>;
  readonly api: CommitChangesApi;
  readonly children: React.ReactNode;
}) {
  const [queryClient] = useState(() => createSpecFlowQueryClient());
  const services = useMemo(() => createSpecFlowAppServices({ commitChangesApi: api }), [api]);

  return (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale={args.locale}>
          <ThemeOverride theme={args.theme} />
          {/* The visit's viewer state, as the application keeps it: a tab shown again comes back as it was left. */}
          <ChangesViewerStateProvider>{children}</ChangesViewerStateProvider>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/** One commit in the viewer's tab, as a Session opens it beside its conversation. */
export function ChangesViewerFixture(args: ChangesStoryArgs) {
  const api = useMemo(
    () =>
      storyCommitChangesApi({
        ...(args.holdManifest ? { holdManifest: true } : {}),
        ...(args.holdPatches ? { holdPatches: true } : {}),
        // A URL's args arrive as text (the benchmark's `args=delayMs:0`).
        ...(args.delayMs !== undefined ? { delayMs: Number(args.delayMs) } : {}),
      }),
    [args.holdManifest, args.holdPatches, args.delayMs],
  );
  // The benchmark (tools/storybook/scripts/measure-changes-viewer.mjs) reads the patches requests.
  useEffect(() => {
    const page = window as Window & { __changesViewerStoryApi?: typeof api };
    page.__changesViewerStoryApi = api;

    return () => {
      delete page.__changesViewerStoryApi;
    };
  }, [api]);

  return (
    <StoryProviders args={args} api={api}>
      <div className="h-dvh">
        <AppShell navigation={<div className="p-4">SpecFlow</div>}>
          <AppWorkspaceProvider>
            <StoryWorkspace key={JSON.stringify({ ...args, theme: undefined })} args={args} />
          </AppWorkspaceProvider>
        </AppShell>
      </div>
    </StoryProviders>
  );
}
