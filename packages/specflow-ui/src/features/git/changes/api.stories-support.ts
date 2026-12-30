import type {
  CommitChangedFile,
  CommitChanges,
  CommitFilePatch,
  CommitPatchesRequest,
  WorktreeChangedFile,
  WorktreeChanges,
  WorktreeFilePatch,
} from '@nevo/specflow-contracts/documents';
import { ApiError } from '../../../api';
import type { CommitChangesApi } from './api';

/** One patches request the fake answered: the paths in request order, and whether it was full. */
export interface FakePatchesCall {
  readonly paths: readonly string[];
  readonly previousPaths: readonly (string | undefined)[];
  readonly full: boolean;
}

/** The Runtime's refusal of a patches request for a list that is not current any more. */
export function fakeRefusal(code: 'COMMIT_READ_STALE' | 'BRANCH_UPDATE_STALE'): ApiError {
  return new ApiError({
    kind: 'conflict',
    operation: 'git.changes.patches',
    outcome: 'not-applied',
    retryable: false,
    status: 409,
    code,
  });
}

export interface FakeCommitChangesOptions {
  /** The manifest of each commit, by sha; an unknown sha is refused as the Runtime would. */
  readonly commits: Readonly<Record<string, CommitChanges>>;
  /** A file's answer; the default is a small patch of the file. */
  readonly answer?: (
    file: CommitChangedFile | undefined,
    path: string,
    full: boolean,
  ) => CommitFilePatch;
  /** The uncommitted files as they are when a manifest or patches request is answered. */
  readonly worktree?: () => WorktreeChanges;
  /** An uncommitted file's patch; the default is a small patch of the file. */
  readonly worktreePatch?: (file: WorktreeChangedFile) => string;
  /** A file's patch in the conflict of any two commits, or the refusal of moved ones. */
  readonly conflictPatch?: (path: string) => string;
  /** Answers the manifest and each patches request after this many ms (default at once). */
  readonly delayMs?: number;
}

export const FAKE_SHA = 'a'.repeat(40);
export const FAKE_READ_KEY = '0'.repeat(32);

/** A changed text file of the fake commit. */
export function fakeChangedFile(
  path: string,
  change: Partial<CommitChangedFile> = {},
): CommitChangedFile {
  return {
    path,
    status: 'M',
    additions: 3,
    deletions: 1,
    binary: false,
    object: 'file',
    kind: 'code',
    ...change,
  };
}

/** The manifest of {@link FAKE_SHA} with these files, read in `repository` under `readKey`. */
export function fakeManifest(
  files: CommitChangedFile[],
  repository = 'repo-1',
  readKey = FAKE_READ_KEY,
): CommitChanges {
  return {
    repository,
    readKey,
    sha: FAKE_SHA,
    parent: 'b'.repeat(40),
    totals: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
    files,
  };
}

/** A small, valid unified patch of a file, from its manifest line counts. */
export function samplePatch(file: Pick<CommitChangedFile, 'path' | 'additions' | 'deletions'>) {
  const removed = Array.from({ length: file.deletions }, (_, line) => `-old line ${line + 1}`);
  const added = Array.from({ length: file.additions }, (_, line) => `+new line ${line + 1}`);

  return [
    `diff --git a/${file.path} b/${file.path}`,
    `--- a/${file.path}`,
    `+++ b/${file.path}`,
    `@@ -1,${file.deletions} +1,${file.additions} @@`,
    ...removed,
    ...added,
    '',
  ].join('\n');
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The uncommitted files read at `readAt`; a file that changes gets another `content`. */
export function fakeWorktree(
  files: readonly (Partial<WorktreeChangedFile> & { readonly path: string })[],
  readAt = '2026-12-30T21:14:00.000Z',
  readKey = FAKE_READ_KEY,
): WorktreeChanges {
  const changed = files.map((file): WorktreeChangedFile => ({
    ...fakeChangedFile(file.path),
    content: '1'.repeat(64),
    ...file,
  }));
  const { repository, totals } = fakeManifest(changed);

  return { repository, readKey, readAt, totals, files: changed };
}

/**
 * A `CommitChangesApi` over fixed manifests, for stories and tests: it records every patches
 * request (`calls`) so a test can assert batching and order. Like the Runtime, it refuses a patches
 * request whose `readKey` is not the current manifest's (`COMMIT_READ_STALE`).
 */
export function createFakeCommitChangesApi(options: FakeCommitChangesOptions): CommitChangesApi & {
  readonly calls: FakePatchesCall[];
} {
  const calls: FakePatchesCall[] = [];
  const delay = async () => {
    if (options.delayMs !== undefined) {
      await wait(options.delayMs);
    }
  };

  const manifestOf = (sha: string) => {
    const manifest = options.commits[sha];
    if (!manifest) {
      throw new Error(`no fake commit ${sha}`);
    }

    return manifest;
  };

  const record = (request: Pick<CommitPatchesRequest, 'files' | 'full'>) =>
    calls.push({
      paths: request.files.map((file) => file.path),
      previousPaths: request.files.map((file) => file.previousPath),
      full: request.full === true,
    });

  const worktree = () => {
    if (!options.worktree) {
      throw new Error('no fake worktree');
    }

    return options.worktree();
  };

  const patches = async (sha: string, request: CommitPatchesRequest) => {
    record(request);
    await delay();
    if (request.readKey !== manifestOf(sha).readKey) {
      throw fakeRefusal('COMMIT_READ_STALE');
    }

    const files = manifestOf(sha).files;

    return request.files.map(({ path }): CommitFilePatch => {
      const file = files.find((candidate) => candidate.path === path);
      if (options.answer) {
        return options.answer(file, path, request.full === true);
      }

      return file
        ? { path, state: 'patch', patch: samplePatch(file), bytes: 0 }
        : { path, state: 'missing' };
    });
  };

  // A range is read as the fixture of its head: its manifest and patches, under the range's shas.
  return {
    calls,
    manifest: async (_specId, sha) => {
      await delay();

      return manifestOf(sha);
    },
    patches: async (_specId, sha, request) => ({ sha, files: await patches(sha, request) }),
    rangeManifest: async (_specId, base, head) => {
      await delay();
      const { sha: _sha, parent: _parent, ...body } = manifestOf(head);

      return { base, head, ...body };
    },
    rangePatches: async (_specId, base, head, request) => ({
      base,
      head,
      files: await patches(head, request),
    }),
    worktreeManifest: async () => {
      await delay();

      return worktree();
    },
    worktreePatches: async (_specId, request) => {
      record(request);
      await delay();
      const { readKey, files } = worktree();
      if (request.readKey !== readKey) {
        throw fakeRefusal('COMMIT_READ_STALE');
      }

      return {
        files: request.files.map(({ path, content }): WorktreeFilePatch => {
          const file = files.find((candidate) => candidate.path === path);
          if (!file || file.content !== content) {
            return { path, state: 'stale' };
          }

          const patch = (options.worktreePatch ?? samplePatch)(file);

          return { path, state: 'patch', patch, bytes: patch.length };
        }),
      };
    },
    conflictPatches: async (_specId, { head, tip, paths, full }) => {
      record({ files: paths.map((path) => ({ path })), ...(full ? { full } : {}) });
      await delay();

      return {
        head,
        tip,
        files: paths.map((path): CommitFilePatch => {
          const patch = options.conflictPatch?.(path);

          return patch === undefined
            ? { path, state: 'missing' }
            : { path, state: 'patch', patch, bytes: patch.length };
        }),
      };
    },
  };
}
