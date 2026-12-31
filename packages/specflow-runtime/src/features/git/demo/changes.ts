import type {
  CommitChangedFile,
  CommitFilePatch,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';
import { DocumentError, type CommitReadAccess } from '@nevo/specflow-engine';

import type { DemoBranch, DemoFileChange } from '../../specs';
import type { CheckoutGitSource } from '../source';

const LIST = { repository: 'demo', readKey: '0'.repeat(32) } as const;

/** The change reads of `CheckoutGitSource` for a branch as `Ref` says it. */
type ChangeReads<Ref> = {
  readonly [
    Name in
      | 'commitChanges'
      | 'commitPatches'
      | 'rangeChanges'
      | 'rangePatches'
      | 'worktreeChanges'
      | 'worktreePatches'
  ]: CheckoutGitSource[Name] extends (specId: string, ...rest: infer Rest) => infer Result
    ? (ref: Ref, ...rest: Rest) => Result
    : never;
};

/**
 * The changed files of the demo's branches, by the commits that the reads of a branch name. `linesOf`: the
 * branch, then the others whose commits are read through it.
 */
export function createDemoChanges<Ref>(
  linesOf: (ref: Ref) => Promise<readonly DemoBranch[]>,
  now: () => number,
): ChangeReads<Ref> {
  const branchOf = async (ref: Ref) => (await linesOf(ref))[0]!;

  /** What `base`..`head` changes, with the parent of `head`: both are commits of the branch, or its start. */
  async function range(ref: Ref, base: string | undefined, head: string, access: CommitReadAccess) {
    const lines = await linesOf(ref);
    const { base: start, commits } =
      lines.find((one) => one.commits.some(({ sha }) => sha === head)) ?? lines[0]!;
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
    async commitChanges(ref, sha, access) {
      const { parent, changes } = await range(ref, undefined, sha, access);

      return { ...LIST, sha, parent, ...listed(changes.map(withoutContent)) };
    },
    async commitPatches(ref, sha, request, access) {
      const { changes } = await range(ref, undefined, sha, access);

      return { sha, files: patchesOf(changes, request) };
    },
    async rangeChanges(ref, base, head, access) {
      const { changes } = await range(ref, base, head, access);

      return { ...LIST, base, head, ...listed(changes.map(withoutContent)) };
    },
    async rangePatches(ref, base, head, request, access) {
      const { changes } = await range(ref, base, head, access);

      return { base, head, files: patchesOf(changes, request) };
    },
    async worktreeChanges(ref) {
      const { uncommitted } = await branchOf(ref);

      return {
        ...LIST,
        readAt: new Date(now()).toISOString(),
        ...listed(uncommitted.map(({ file }) => file)),
      };
    },
    async worktreePatches(ref, request) {
      const { uncommitted } = await branchOf(ref);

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
