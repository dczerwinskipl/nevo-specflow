import type {
  CloseCleanup,
  CloseResult,
  RepositoryBlocker,
  WorktreeFiles,
} from '@nevo/specflow-contracts/specs';
import { SPEC } from '../../projections.stories-support';

/** The Close of the stories: closed, and its worktree is still on disk. */
export const pendingClose = (cleanup: Omit<CloseCleanup, 'worktree'>): CloseResult => ({
  operationId: '6f1c1f43-6c4e-4c5c-9f60-1d3f3a9a1b20',
  specId: SPEC,
  kind: 'specification-close',
  status: 'cleanup-pending',
  outcome: 'integrated-and-removed',
  cleanup: { worktree: 'nevo-1', ...cleanup },
});

/** Archived, and its branch is not merged. */
export const notMergedClose: CloseResult = {
  operationId: '6f1c1f43-6c4e-4c5c-9f60-1d3f3a9a1b20',
  specId: SPEC,
  kind: 'specification-close',
  status: 'requires-resolution',
  reason: 'archived-not-merged',
  outcome: 'archived-linked-awaiting-integration',
};

/** Archived, and the Close stopped before the merge was done. */
export const interruptedClose: CloseResult = {
  operationId: '6f1c1f43-6c4e-4c5c-9f60-1d3f3a9a1b20',
  specId: SPEC,
  kind: 'specification-close',
  status: 'recovery-required',
};

const quiet: WorktreeFiles = {
  remove: {
    entries: ['node_modules/', 'apps/portal/dist/', '.turbo/'].map((path) => ({ path })),
    count: 3,
  },
  copy: {
    entries: [
      { path: '.nevo/local/notes/', files: 1201, bytes: 8_400_000 },
      { path: '.nevo/local/logs/', files: 12, bytes: 96_000 },
    ],
    count: 2,
    destination: '.nevo/local/closed/nevo-1',
  },
  ask: { entries: [], count: 0, seen: '0'.repeat(64) },
};

/** Agents tried things out: the build output of the scratch folder is deleted, the rest is copied. */
export const scratchWorktree: WorktreeFiles = {
  ...quiet,
  remove: {
    entries: [
      {
        path: '.nevo/local/scratch/portal-prototype/',
        buildOutput: {
          names: ['*.tsbuildinfo', '.turbo', 'coverage', 'dist', 'node_modules'],
          count: 34,
        },
      },
      {
        path: '.nevo/local/scratch/token-refresh/',
        buildOutput: { names: ['bin', 'dist', 'obj'], count: 13 },
      },
      { path: '.nevo/local/scratch/import-check/node_modules/' },
      ...quiet.remove.entries,
    ],
    count: 6,
  },
  copy: {
    ...quiet.copy,
    entries: [{ path: '.nevo/local/scratch', files: 320, bytes: 6_400_000 }, ...quiet.copy.entries],
    count: 3,
  },
};

/** Only build output and agent notes: nothing to decide. */
export const quietWorktree = quiet;

export const askingWorktree: WorktreeFiles = {
  ...quiet,
  ask: {
    entries: [
      { path: 'tools/local-seed.json', kind: 'untracked', files: 1, bytes: 14_200 },
      { path: 'web/.env.local', kind: 'ignored', files: 1, bytes: 940 },
    ],
    count: 2,
    seen: 'a'.repeat(64),
  },
};

/** The same worktree after a file was added. */
export const changedWorktree: WorktreeFiles = {
  ...askingWorktree,
  ask: {
    entries: [
      ...askingWorktree.ask.entries,
      { path: 'web/coverage/', kind: 'ignored', files: 340, bytes: 5_200_000 },
    ],
    count: 3,
    seen: 'b'.repeat(64),
  },
};

/** Long paths, a size that was not counted to its end, a link, and more rows than fit. */
export const longWorktree: WorktreeFiles = {
  remove: {
    entries: Array.from({ length: 40 }, (_, index) => ({
      path: `packages/module-${index + 1}/dist/`,
    })),
    count: 64,
  },
  copy: quiet.copy,
  ask: {
    entries: [
      {
        path: 'packages/identity/integration-tests/fixtures/recorded-provider-responses/2026-11-token-exchange-with-refresh.json',
        kind: 'untracked',
        files: 1,
        bytes: 1_840_000,
      },
      {
        path: 'data/exports/',
        kind: 'ignored',
        files: 100_000,
        bytes: 3_900_000_000,
        partial: true,
      },
      { path: 'shared', kind: 'link', files: 0, bytes: 0 },
      ...Array.from({ length: 40 }, (_, index) => ({
        path: `scratch/notes-${index + 1}.txt`,
        kind: 'untracked' as const,
        files: 1,
        bytes: 1200 * (index + 1),
      })),
    ],
    count: 43,
    seen: 'c'.repeat(64),
  },
};

export const keepOnlyWorktree: WorktreeFiles = {
  ...askingWorktree,
  keepOnly: 'too-many-files',
  mostFilesIn: '.nevo/local/scratch',
};

/** What the branch itself makes the Close wait for. */
export const branchBlockers: readonly RepositoryBlocker[] = [
  {
    kind: 'other-specification-changes',
    paths: [
      'specs/active/passkeys-spike/overview.md',
      'specs/active/passkeys-spike/tasks/index.yaml',
    ],
    count: 2,
  },
  { kind: 'project-config-changed' },
  {
    kind: 'merge-conflict',
    paths: Array.from({ length: 10 }, (_, index) => `src/auth/session-${index + 1}.ts`),
    count: 14,
  },
  { kind: 'target-behind-upstream', branch: 'main', upstream: 'origin/main' },
];
