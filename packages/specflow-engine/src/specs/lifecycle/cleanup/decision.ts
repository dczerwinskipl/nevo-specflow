import type { SpecFlowEngine } from '../../../application';
import { buildOutputMatcher } from '../../../version-control/worktrees/build-output';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { checkoutRemovedByClose } from '../checkout-quiescence';
import { CloseOperationError, type ClosePlan, type GitClosePlan } from '../model';
import { isDecided, type ClassifyOptions } from './classify';
import { inspectWorktree } from './inspect';
import type { CloseCleanup, CloseFilesChoice, WorktreeFiles } from './model';
import { closedFolderName, specificationFolders } from './plan';
import { describeWorktreeFiles } from './worktree-files';

export async function classifyOptions(
  engine: SpecFlowEngine,
  plan: GitClosePlan,
): Promise<ClassifyOptions> {
  return {
    isBuildOutput: buildOutputMatcher(
      (await readProjectGitPolicy(engine.context)).policy.buildOutput,
    ),
    specificationFolders: specificationFolders(plan),
  };
}

/** The files of the worktree the Close removes; undefined when it removes none. */
export async function previewWorktreeFiles(
  engine: SpecFlowEngine,
  plan: ClosePlan,
): Promise<WorktreeFiles | undefined> {
  if (plan.gitOff || !checkoutRemovedByClose(plan)) {
    return undefined;
  }

  const contents = await inspectClosingWorktree(engine, plan);

  return describeWorktreeFiles(plan.source.root, contents, await closedFolderName(plan));
}

/**
 * The cleanup an admitted Close records, for one that removes a worktree. Refused with the current
 * files unless `choice` decides about every file that is neither SpecFlow's nor build output.
 */
export async function decideCleanup(
  engine: SpecFlowEngine,
  plan: ClosePlan,
  choice: CloseFilesChoice | undefined,
): Promise<CloseCleanup | undefined> {
  if (plan.gitOff || !checkoutRemovedByClose(plan)) {
    return undefined;
  }

  const folder = await closedFolderName(plan);
  if (choice?.worktree !== 'keep') {
    const contents = await inspectClosingWorktree(engine, plan);
    if (!isDecided(contents, choice)) {
      throw new CloseOperationError(
        'CLOSE_FILES_NEED_DECISION',
        choice
          ? 'The files of the worktree changed since they were shown. Decide about them again.'
          : 'The worktree has files that are not in Git. Decide whether to copy or delete them, or leave the worktree.',
        { worktree: await describeWorktreeFiles(plan.source.root, contents, folder) },
      );
    }
  }

  return { folder, ...(choice ? { files: choice } : {}) };
}

async function inspectClosingWorktree(engine: SpecFlowEngine, plan: GitClosePlan) {
  const { gitCommonDir } = engine.context.project;
  const options = await classifyOptions(engine, plan);

  return (await inspectWorktree(plan.source.root, gitCommonDir, options)).contents;
}
