import type {
  WorktreeFilePatch,
  WorktreePatches,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { executeGit, type GitReadOptions } from '../../../git/process';
import { withFilesReadAnew } from '../../../specs/branch-update/git';
import { DocumentError } from '../../../specs/document-rules/errors';
import { BASE, EXIT_CODE_REASON, PATCH_FORMAT, readGit } from '../commit-changes/git';
import { readWithWholeConflicts } from '../commit-changes/conflict-patch';
import { filePatchOf, quoteGitName } from '../commit-changes/parse';
import {
  inBatches,
  PATCH_CONCURRENCY,
  pathspecsOf,
  readFilePatch,
} from '../commit-changes/patches';
import { contentOf, readHeldNow, type HeldNow } from './content';
import { diffIndexOf, readUncommittedPaths, readWorktreeBase } from './git';
import { hiddenWithPairs } from './hidden';

/** The patch that adds a symbolic link. Git would follow one to a folder (`diff --no-index`). */
function addedLinkPatch(path: string, target: string): string {
  const lines = target.split('\n');
  const name = quoteGitName(`b/${path}`);

  return [
    `diff --git ${quoteGitName(`a/${path}`)} ${name}`,
    'new file mode 120000',
    '--- /dev/null',
    // Git ends a name with a space in it with a tab.
    `+++ ${name}${path.includes(' ') ? '\t' : ''}`,
    `@@ -0,0 +1${lines.length > 1 ? `,${String(lines.length)}` : ''} @@`,
    ...lines.map((line) => `+${line}`),
    '\\ No newline at end of file',
    '',
  ].join('\n');
}

/** The patch that adds a file Git does not know: a comparison with nothing, outside the index. */
async function addedFilePatch(
  root: string,
  path: string,
  options: GitReadOptions,
): Promise<string | undefined> {
  const { exitCode, stdout } = await executeGit(
    root,
    [...BASE, 'diff', '--no-index', '-p', '-U3', ...PATCH_FORMAT, '--', '/dev/null', path],
    { ...options, env: { GIT_ATTR_NOSYSTEM: '1' } },
  );
  // 1 says that they differ, and also that a file could not be read.
  if (exitCode !== 1 || stdout === '') {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      'Git could not read the file.',
      EXIT_CODE_REASON,
    );
  }

  return filePatchOf(stdout, path, undefined);
}

/**
 * The patches of uncommitted files of the checkout at `root`, in the request's order, within the
 * limits of a commit's. A file that is no longer uncommitted, or no longer holds the `content` of the
 * request before or after its patch was read, is `stale` alone. Only a path Git names as uncommitted
 * is read, so no path of a request reaches another file. A hidden file, and one paired with a hidden
 * one by a rename or copy, is `missing` and never read. A staged file is compared as it is on disk, as
 * `content` names it, also when Git would take it from the index. `COMMIT_READ_STALE` when there is another
 * last commit or other diff settings than the manifest's. The request is validated by the caller.
 * Reads only.
 */
export async function readWorktreeFilePatches(
  root: string,
  request: WorktreePatchesRequest,
  isHidden: (path: string) => boolean,
): Promise<WorktreePatches> {
  const { tree, readKey } = await readWorktreeBase(root);
  if (readKey !== request.readKey) {
    throw new DocumentError(
      'COMMIT_READ_STALE',
      'The last commit or the diff settings changed since the files were listed; list them again.',
    );
  }

  const [{ tracked, deleted, staged, untracked }, isNeverShown] = await Promise.all([
    readUncommittedPaths(root),
    hiddenWithPairs(root, tree, isHidden),
  ]);
  const added = new Set(untracked);
  const hidden = (path: string | undefined) => path !== undefined && isNeverShown(path);
  const patchOf = (
    path: string,
    previousPath: string | undefined,
    held: HeldNow,
    env: GitReadOptions['env'],
  ) =>
    readFilePatch(path, request.full === true, async (options) => {
      if (!added.has(path)) {
        // Git could go through the linked folder; for a deletion it reads the last commit alone.
        if (held.state === 'elsewhere' && !deleted.has(path)) {
          return undefined;
        }

        return readWithWholeConflicts(async (context) => {
          const args = [
            ...diffIndexOf(tree, ['-p', '-U3', ...context]),
            '--',
            ...pathspecsOf(path, previousPath),
          ];

          return filePatchOf(
            await readGit(root, args, { ...options, ...(env && { env }) }),
            path,
            previousPath,
          );
        });
      }

      if (held.state === 'link') {
        return addedLinkPatch(path, held.target);
      }

      return held.state === 'file' ? addedFilePatch(root, path, options) : undefined;
    });

  const taken = request.files.flatMap(({ path }) =>
    staged.has(path) && !isNeverShown(path) ? [path] : [],
  );

  return withFilesReadAnew(root, taken, async (env) => ({
    files: await inBatches(
      request.files,
      PATCH_CONCURRENCY,
      async ({ path, previousPath, content }): Promise<WorktreeFilePatch> => {
        if (hidden(path) || hidden(previousPath)) {
          return { path, state: 'missing' };
        }

        if (!tracked.has(path) && !added.has(path)) {
          return { path, state: 'stale' };
        }

        // As the manifest names it: a deletion has none, whatever is left on disk.
        const named = (now: HeldNow) => (deleted.has(path) ? undefined : contentOf(now));
        const held = await readHeldNow(root, path);
        if (named(held) !== content) {
          return { path, state: 'stale' };
        }

        // The copy is newer than the index, so Git would trust the times of a file not prepared in it.
        const patch = await patchOf(path, previousPath, held, staged.has(path) ? env : undefined);

        return named(await readHeldNow(root, path)) === content ? patch : { path, state: 'stale' };
      },
    ),
  }));
}
