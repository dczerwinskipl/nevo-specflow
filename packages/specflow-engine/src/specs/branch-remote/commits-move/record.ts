import { join } from 'node:path';

import { readFileWindowsSafe } from '../../../project/fs';
import { writeJsonAtomically } from '../../../project/fs/atomic-json';
import { removeFileWindowsSafe } from '../../../project/fs/windows-safe-fs';
import type { ResolvedProjectHome } from '../../../project/home/home';
import { readCheckouts, samePath } from '../../../version-control/git/checkouts';
import { isObjectId } from '../../branch-update';

/** The commits of `branch` that are moved: it was at `from`, and goes to `to` of the remote. */
export interface CommitsMove {
  readonly branch: string;
  /** The new branch, at `from`. */
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

/** A move that has begun. It is there until the last step is done, so a stop in between is known. */
export interface CommitsMoveRecord extends CommitsMove {
  /** The checkout that has `branch`; absent: none had it, or it is no worktree of Git any more. */
  readonly root?: string;
}

const pathOf = (context: ResolvedProjectHome) =>
  join(context.project.stateRoot, 'commits-move.json');

/** The move that did not end; `undefined`: none. */
export async function readCommitsMoveRecord(
  context: ResolvedProjectHome,
): Promise<CommitsMoveRecord | undefined> {
  let text: string;
  try {
    text = await readFileWindowsSafe(pathOf(context));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }

  const record = JSON.parse(text) as Partial<CommitsMoveRecord>;
  const { branch, name, from, to, root } = record;
  if (
    typeof branch !== 'string' ||
    typeof name !== 'string' ||
    from === undefined ||
    to === undefined ||
    !isObjectId(from) ||
    !isObjectId(to) ||
    (root !== undefined && typeof root !== 'string')
  ) {
    throw new Error('The record of the moved commits is not valid.');
  }

  const isThere =
    root !== undefined &&
    (await readCheckouts(context.project.homeRoot)).some(
      (entry) => !entry.missing && samePath(entry.root, root),
    );

  // A folder that Git does not know any more can still be there, with a `.git` that leads nowhere.
  return { branch, name, from, to, ...(isThere ? { root } : {}) };
}

export const writeCommitsMoveRecord = (
  context: ResolvedProjectHome,
  record: CommitsMoveRecord,
): Promise<void> => writeJsonAtomically(pathOf(context), record);

export const removeCommitsMoveRecord = (context: ResolvedProjectHome): Promise<void> =>
  removeFileWindowsSafe(pathOf(context));
