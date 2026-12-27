import type { SpecFlowEngine } from '../../application';
import type { ResolvedProjectHome } from '../../project/home/home';
import { runReadRequest } from '../../project/request-verification-memo';
import { resolveSpecWorkspaceId } from '../../project/workspace/registry/registry';
import {
  gitOperationIn,
  type UnfinishedGitOperation,
} from '../../version-control/git/unfinished-operation';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { openBranchUpdateOf } from '../branch-update/journal-store';
import { BranchUpdateError } from '../branch-update/model';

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
  const found = await gitOperationIn(workspace.root);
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
  const still = await gitOperationIn(workspace.root);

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
