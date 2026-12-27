import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import type { ResolvedProjectHome } from '../../project/home/home';
import { runReadRequest } from '../../project/request-verification-memo';
import { resolveSpecWorkspaceId } from '../../project/workspace/registry/registry';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { openBranchUpdateOf } from '../branch-update/journal-store';
import { BranchUpdateError } from '../branch-update/model';
import { gitDirectoryOf } from '../documents/write/preflight-cache';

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

/**
 * The one rule of what an unfinished Git operation blocks in a checkout, whatever the number of
 * changed files: `undefined` when there is none, or with Git off. While there is one no agent that
 * can write starts (`admitAgentTurn`, `admitWorkspaceExecution`; only the resolver of SpecFlow's own
 * update does), Git refuses every commit, and Close waits. Lock-free; starts no Git process.
 *
 * The working tree can hold older records meanwhile, records with conflict markers or none, so nothing
 * that is kept is decided from them. That holds for the Git policy of the project too: one that cannot
 * be read during an operation counts as Git on.
 */
export async function unfinishedGitOperationOf(
  context: ResolvedProjectHome,
  workspace: { readonly workspaceId: string; readonly root: string },
): Promise<UnfinishedGitOperation | undefined> {
  const found = await operationIn(workspace.root);
  if (found === undefined || !(await isGitOn(context))) {
    return undefined;
  }

  if (found.kind !== 'merge') {
    return { ...found, startedBy: 'git' };
  }

  // An update records itself before its merge starts and settles after it is gone.
  if (await isBranchUpdateOpen(context, workspace.workspaceId)) {
    return { kind: 'merge', startedBy: 'specflow' };
  }

  // Looked at again: an update that settled in between took its merge with it.
  const still = await operationIn(workspace.root);

  return still && { ...still, startedBy: 'git' };
}

/**
 * {@link unfinishedGitOperationOf} of the checkout of a Specification, for a reader in the background
 * that keeps what it reads. The registry names the checkout, never the records of the Specification:
 * an operation can have taken those away.
 */
export async function specificationGitOperationOf(
  engine: SpecFlowEngine,
  specId: string,
): Promise<UnfinishedGitOperation | undefined> {
  const registry = await runReadRequest(() => engine.readRegistry());
  const workspaceId = resolveSpecWorkspaceId(registry, specId);
  const workspace = registry.workspaces.find((item) => item.workspaceId === workspaceId);

  return workspace && unfinishedGitOperationOf(engine.context, workspace);
}

const isGitOn = async (context: ResolvedProjectHome): Promise<boolean> =>
  readProjectGitPolicy(context).then(
    ({ policy }) => policy.enabled,
    () => true,
  );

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
async function operationIn(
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

async function isBranchUpdateOpen(
  context: ResolvedProjectHome,
  workspaceId: string,
): Promise<boolean> {
  try {
    return (await openBranchUpdateOf(context, workspaceId)) !== undefined;
  } catch (error) {
    // Whose merge it is cannot be read: SpecFlow's own, so nobody is sent to end it in Git.
    if (error instanceof BranchUpdateError && error.code === 'BRANCH_UPDATE_JOURNAL_CORRUPT') {
      return true;
    }

    throw error;
  }
}
