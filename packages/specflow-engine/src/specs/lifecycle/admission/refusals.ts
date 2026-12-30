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
  return { paths: paths.slice(0, REPOSITORY_PATHS_NAMED), count: paths.length };
}

export function otherSpecificationRefusal(paths: readonly string[]): CloseOperationError {
  return refusal('The branch also changes another Specification.', {
    kind: 'other-specification-changes',
    ...named(paths),
  });
}

export function projectConfigRefusal(targetBranch: string): CloseOperationError {
  return refusal(
    `The branch changes .nevo/config.yaml. Merge that change into ${targetBranch} first.`,
    { kind: 'project-config-changed' },
  );
}

export function mergeConflictRefusal(
  paths: readonly string[],
  targetBranch: string,
): CloseOperationError {
  return refusal(`Conflicts with ${targetBranch}. Update the branch.`, {
    kind: 'merge-conflict',
    ...named(paths),
  });
}

export function ignoredFileRefusal(
  { paths, count }: { readonly paths: readonly string[]; readonly count: number },
  targetBranch: string,
): CloseOperationError {
  return refusal(
    `The merge would overwrite files where ${targetBranch} is checked out. Move them.`,
    {
      kind: 'ignored-file-in-the-way',
      ...named(paths),
      count,
    },
  );
}

export function severalMergeBasesRefusal(targetBranch: string): CloseOperationError {
  return refusal(`The branch and ${targetBranch} were merged into each other. Update the branch.`, {
    kind: 'several-merge-bases',
  });
}

export function targetBehindUpstreamRefusal(branch: string, upstream: string): CloseOperationError {
  return refusal(`Local ${branch} is out of date.`, {
    kind: 'target-behind-upstream',
    branch,
    upstream,
  });
}

export function alreadyMergedRefusal(targetBranch: string): CloseOperationError {
  return refusal(`The branch is already in ${targetBranch}.`, { kind: 'already-merged' });
}

const FOLDER_PROBLEMS: Readonly<Record<SpecificationFolderProblem, string>> = {
  'archive-exists': 'The archive already has a folder with the name of the Specification. Move it.',
  'ignored-files':
    'The Specification folder has a file that Git ignores. Commit it or move it out of the folder.',
  'special-file': 'The Specification folder has a link or a special file. Remove it.',
  'too-many-files': 'The Specification folder has too many files to archive. Remove some.',
  'file-too-large':
    'A file of the Specification is too large to archive. Make it smaller or move it out of the folder.',
};

export function specificationFolderRefusal(
  reason: SpecificationFolderProblem,
  path: string,
): CloseOperationError {
  return refusal(FOLDER_PROBLEMS[reason], { kind: 'specification-folder', reason, path });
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
