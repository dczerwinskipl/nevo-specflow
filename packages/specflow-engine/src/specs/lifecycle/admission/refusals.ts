import {
  CloseOperationError,
  REPOSITORY_PATHS_NAMED,
  type CloseRepositoryBlocker,
  type SpecificationFolderProblem,
} from '../model';

function refusal(message: string, blocker: CloseRepositoryBlocker): CloseOperationError {
  return new CloseOperationError('CLOSE_PREFLIGHT', message, { repository: [blocker] });
}

function named(paths: readonly string[]) {
  const shown = paths.slice(0, REPOSITORY_PATHS_NAMED);
  const more = paths.length - shown.length;

  return {
    text: shown.join(', ') + (more > 0 ? ` and ${more} more` : ''),
    facts: { paths: shown, count: paths.length },
  };
}

export function otherSpecificationRefusal(
  paths: readonly string[],
  targetBranch: string,
): CloseOperationError {
  const { text, facts } = named(paths);

  return refusal(
    `The branch changes files of another Specification: ${text}. Bring these changes to ${targetBranch} separately or undo them on the branch, then check again.`,
    { kind: 'other-specification-changes', ...facts },
  );
}

export function projectConfigRefusal(targetBranch: string): CloseOperationError {
  return refusal(
    `The branch changes .nevo/config.yaml. Merge that change into ${targetBranch} first, then check again.`,
    { kind: 'project-config-changed' },
  );
}

export function mergeConflictRefusal(
  paths: readonly string[],
  targetBranch: string,
): CloseOperationError {
  const { text, facts } = named(paths);

  return refusal(
    `The branch and ${targetBranch} both changed: ${text}. Merge ${targetBranch} into the branch and resolve the conflicts, then check again.`,
    { kind: 'merge-conflict', ...facts },
  );
}

export function severalMergeBasesRefusal(targetBranch: string): CloseOperationError {
  return refusal(
    `The branch and ${targetBranch} were merged into each other, so they have no single common commit to merge from. Merge ${targetBranch} into the branch, then check again.`,
    { kind: 'several-merge-bases' },
  );
}

export function targetBehindUpstreamRefusal(branch: string, upstream: string): CloseOperationError {
  return refusal(
    `${upstream} has changes that are on the branch and not on the local ${branch}. Update ${branch} with git pull, then check again.`,
    { kind: 'target-behind-upstream', branch, upstream },
  );
}

export function alreadyMergedRefusal(targetBranch: string): CloseOperationError {
  return refusal(
    `${targetBranch} already has every change of the branch, merged outside SpecFlow. Close the worktree with finishAfterExternalMerge (--finish-after-external-merge).`,
    { kind: 'already-merged' },
  );
}

const FOLDER_PROBLEMS: Readonly<Record<SpecificationFolderProblem, (path: string) => string>> = {
  'archive-exists': (path) =>
    `The archive already has a folder with this name: ${path}. Move or rename it, then check again.`,
  'ignored-files': (path) =>
    `The Specification folder has a file that Git ignores: ${path}. Move it out of the folder or commit it, then check again.`,
  'special-file': (path) =>
    `The Specification folder has a link or a special file: ${path}. Replace it with a regular file or remove it, then check again.`,
  'too-many-files': (path) =>
    `The Specification folder has more files than a Close archives: ${path}. Remove files from it, then check again.`,
  'file-too-large': (path) =>
    `A file of the Specification is too large to archive: ${path}. Make it smaller or move it out of the folder, then check again.`,
};

export function specificationFolderRefusal(
  reason: SpecificationFolderProblem,
  path: string,
): CloseOperationError {
  return refusal(FOLDER_PROBLEMS[reason](path), { kind: 'specification-folder', reason, path });
}

/** One refusal with everything `problems` (at least one) report. */
export function combinedRefusal(problems: readonly CloseOperationError[]): CloseOperationError {
  return new CloseOperationError(
    'CLOSE_PREFLIGHT',
    problems.map((problem) => problem.message).join(' '),
    {
      paths: problems.flatMap((problem) => problem.paths),
      repository: problems.flatMap((problem) => problem.repository),
    },
  );
}
