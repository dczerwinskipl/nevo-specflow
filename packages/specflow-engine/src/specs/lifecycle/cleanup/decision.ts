import type { SpecFlowEngine } from '../../../application';
import { buildOutputMatcher } from '../../../version-control/worktrees/build-output';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { checkoutRemovedByClose } from '../checkout-quiescence';
import { CloseOperationError, type ClosePlan, type GitClosePlan } from '../model';
import { isDecided, type ClassifyOptions } from './classify';
import { inspectWorktree } from './inspect';
import type { CloseCleanup, CloseFilesChoice, KeepOnlyReason, WorktreeFiles } from './model';
import { closedFolderName, specificationFolders } from './plan';
import { describeWorktreeFiles } from './worktree-files';

/** Why the Close cannot remove the worktree, for the person who closes. */
export const KEEP_ONLY: Readonly<Record<KeepOnlyReason, string>> = {
  'too-many-files': 'The worktree has too many files to copy. Keep the worktree.',
  'too-large': 'The files to copy take too much space. Keep the worktree.',
  'nested-repository': 'The worktree contains another Git repository. Keep the worktree.',
  locked: 'The worktree is locked in Git. Unlock it or keep it.',
};

export async function classifyOptions(
  engine: SpecFlowEngine,
  plan: GitClosePlan,
): Promise<ClassifyOptions> {
  return {
    matchBuildOutput: buildOutputMatcher(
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
        contents.keepOnly
          ? KEEP_ONLY[contents.keepOnly]
          : choice
            ? 'The files of the worktree changed. Decide about them again.'
            : 'The worktree has files that are not in Git.',
        {
          explained: true,
          worktree: await describeWorktreeFiles(plan.source.root, contents, folder),
        },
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
