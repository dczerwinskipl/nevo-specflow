import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { gitDirectoryOf } from './directory';

/** The Git operation a checkout is in the middle of; `other` one not told apart (`git am`). */
export type GitOperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'other';

/** The reason every action gives that waits for an unfinished Git operation. */
export const GIT_OPERATION_IN_PROGRESS = 'git-operation-in-progress';

export interface UnfinishedGitOperation {
  readonly kind: GitOperationKind;
  /**
   * `specflow`: the merge of an open branch update (#264), which is continued or aborted here;
   * `git`: an operation SpecFlow did not start.
   */
  readonly startedBy: 'specflow' | 'git';
  /** The branch a rebase works on: HEAD is detached until it ends. */
  readonly branch?: string;
}

const NAMES: Readonly<Record<GitOperationKind, string>> = {
  merge: 'a merge',
  rebase: 'a rebase',
  'cherry-pick': 'a cherry-pick',
  revert: 'a revert',
  other: 'a Git operation',
};

export const gitOperationName = ({ kind }: Pick<UnfinishedGitOperation, 'kind'>): string =>
  NAMES[kind];

/** What a refusal says of the operation, after what did not happen. */
export function gitOperationRemedy(operation: Pick<UnfinishedGitOperation, 'kind'>): string {
  return `${gitOperationName(operation)} in this checkout is not finished. Finish or abort it, then try again.`;
}

/**
 * The operation the checkout's own Git directory (a linked worktree has its own) shows. A rebase is
 * judged first: a step it stopped at leaves the `MERGE_HEAD` or `CHERRY_PICK_HEAD` of that step.
 * `REBASE_HEAD` proves nothing, Git leaves it after the rebase ended.
 */
export async function gitOperationIn(
  root: string,
): Promise<Pick<UnfinishedGitOperation, 'kind' | 'branch'> | undefined> {
  const directory = await gitDirectoryOf(root);
  if (directory === undefined) {
    return undefined;
  }

  const has = (entry: string) => existsSync(join(directory, entry));
  // Gone when the operation ended in between.
  const read = (entry: string) => readFile(join(directory, entry), 'utf8').catch(() => '');
  for (const state of ['rebase-merge', 'rebase-apply']) {
    if (!has(state)) {
      continue;
    }

    // `git am` keeps its state in `rebase-apply` too, without this file.
    if (state === 'rebase-apply' && !has('rebase-apply/rebasing')) {
      return { kind: 'other' };
    }

    const branch = /^refs\/heads\/(.+)$/mu.exec(await read(`${state}/head-name`))?.[1];

    return { kind: 'rebase', ...(branch !== undefined ? { branch } : {}) };
  }

  if (has('MERGE_HEAD')) {
    return { kind: 'merge' };
  }

  if (has('CHERRY_PICK_HEAD')) {
    return { kind: 'cherry-pick' };
  }

  if (has('REVERT_HEAD')) {
    return { kind: 'revert' };
  }

  // Between two commits of a cherry-pick or a revert of several only their list is left.
  if (has('sequencer')) {
    return { kind: (await read('sequencer/todo')).startsWith('revert') ? 'revert' : 'cherry-pick' };
  }

  return undefined;
}
