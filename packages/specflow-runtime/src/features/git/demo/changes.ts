import type {
  CommitChangedFile,
  CommitFilePatch,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';
import { DocumentError, type CommitReadAccess } from '@nevo/specflow-engine';

import type { DemoBranch, DemoFileChange } from '../../specs';
import type { CheckoutGitSource } from '../source';

const LIST = { repository: 'demo', readKey: '0'.repeat(32) } as const;

type ChangeReads = Pick<
  CheckoutGitSource,
  | 'commitChanges'
  | 'commitPatches'
  | 'rangeChanges'
  | 'rangePatches'
  | 'worktreeChanges'
  | 'worktreePatches'
>;

/** The changed files of the demo's branches, by the commits that the reads of a branch name. */
export function createDemoChanges(
  branchOf: (specId: string) => Promise<DemoBranch>,
  now: () => number,
): ChangeReads {
  /** What `base`..`head` changes, with the parent of `head`: both are commits of the branch, or its start. */
  async function range(
    specId: string,
    base: string | undefined,
    head: string,
    access: CommitReadAccess,
  ) {
    const { base: start, commits } = await branchOf(specId);
    const line = [...commits.map(({ sha }) => sha), start];
    const from = line.indexOf(head);
    const to = base === undefined ? from + 1 : line.indexOf(base);
    // The demo has no commit of an agent's attempt.
    if (access !== 'branch' || from < 0 || to <= from || to >= line.length) {
      throw new DocumentError(
        'COMMIT_NOT_FOUND',
        'The commit is not readable through this Specification.',
      );
    }

    return {
      parent: line[to]!,
      changes: commits.slice(from, to).flatMap(({ changes }) => changes),
    };
  }

  return {
    async commitChanges(specId, sha, access) {
      const { parent, changes } = await range(specId, undefined, sha, access);

      return { ...LIST, sha, parent, ...listed(changes.map(withoutContent)) };
    },
    async commitPatches(specId, sha, request, access) {
      const { changes } = await range(specId, undefined, sha, access);

      return { sha, files: patchesOf(changes, request) };
    },
    async rangeChanges(specId, base, head, access) {
      const { changes } = await range(specId, base, head, access);

      return { ...LIST, base, head, ...listed(changes.map(withoutContent)) };
    },
    async rangePatches(specId, base, head, request, access) {
      const { changes } = await range(specId, base, head, access);

      return { base, head, files: patchesOf(changes, request) };
    },
    async worktreeChanges(specId) {
      const { uncommitted } = await branchOf(specId);

      return {
        ...LIST,
        readAt: new Date(now()).toISOString(),
        ...listed(uncommitted.map(({ file }) => file)),
      };
    },
    async worktreePatches(specId, request) {
      const { uncommitted } = await branchOf(specId);

      return { files: patchesOf(uncommitted, request) };
    },
  };
}

/** Only an uncommitted file has it. */
function withoutContent({ file }: DemoFileChange): CommitChangedFile {
  const { content: _content, ...rest } = file;

  return rest;
}

function listed<T extends CommitChangedFile>(files: readonly T[]) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const sum = (field: 'additions' | 'deletions') =>
    sorted.reduce((total, file) => total + file[field], 0);

  return {
    totals: { files: sorted.length, additions: sum('additions'), deletions: sum('deletions') },
    files: sorted,
  };
}

const patchesOf = (
  changes: readonly DemoFileChange[],
  { files }: Pick<CommitPatchesRequest, 'files'>,
): CommitFilePatch[] =>
  files.map(({ path }) => {
    const patch = changes.find(({ file }) => file.path === path)?.patch;

    return patch === undefined
      ? { path, state: 'missing' }
      : { path, state: 'patch', patch, bytes: Buffer.byteLength(patch) };
  });
