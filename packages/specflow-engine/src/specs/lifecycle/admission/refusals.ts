import {
  CloseOperationError,
  REPOSITORY_PATHS_NAMED,
  type CloseRepositoryBlocker,
  type NotIntegrated,
  type NotIntegratedReason,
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

export function mergedThroughRequestRefusal(targetBranch: string): CloseOperationError {
  return refusal(
    `Branches go into ${targetBranch} through a pull request. Update the branch, or merge its pull request.`,
    { kind: 'merged-through-request' },
  );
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

const NOT_INTEGRATED: Readonly<
  Record<NotIntegratedReason, (branch: string, facts: NotIntegrated) => string>
> = {
  'no-remote': () => 'The project has no remote SpecFlow can use.',
  'not-fetched': () => 'The remote cannot be read. Try again.',
  'no-integration-branch': (branch) => `The remote has no branch ${branch}.`,
  'signed-out': () => 'SpecFlow is not signed in to the Git host.',
  'no-access': () =>
    "The Git host does not let SpecFlow read the repository. Check the account and the remote's address.",
  'host-silent': () => 'The Git host does not answer. Try again.',
  'request-open': () => 'The pull request of the branch is not merged.',
  'push-first': (branch) => `The branch has work that is not in ${branch}. Push it.`,
  'push-blocked': (_branch, { blocker }) =>
    blocker === undefined ? 'Nothing can be pushed now.' : `${blocker.summary} ${blocker.remedy}`,
  'pull-first': () => 'The branch on the remote has commits that are not here. Pull them.',
  'update-first': (branch) => `Update the branch from ${branch}.`,
  'agent-working': () => 'An agent is still working.',
  'request-missing': (branch) =>
    `The branch has work that is not in ${branch}. Create a pull request.`,
  'merge-by-hand': (branch) =>
    `Merge the branch into ${branch} on the Git host. If it is merged already, update the branch from ${branch}.`,
  unknown: (branch) =>
    `SpecFlow cannot tell whether everything is in ${branch}. Update the branch from it.`,
  'taken-back': (branch) =>
    `Work of the branch was taken back in ${branch}. Update the branch: it asks what to do with that work.`,
  'records-missing': (branch) =>
    `Files of the branch in specs/ are not in ${branch}. Merge them with a pull request made on the Git host.`,
  'specification-changed-in-main': (branch) =>
    `The Specification was changed in ${branch}. Update the branch.`,
  'other-archive-in-main': (branch) =>
    `${branch} already has another archive of the Specification. Update the branch and settle it there.`,
};

export function notIntegrated(facts: NotIntegrated): CloseOperationError {
  return new CloseOperationError(
    'CLOSE_PREFLIGHT',
    NOT_INTEGRATED[facts.reason](facts.branch, facts),
    {
      notIntegrated: facts,
    },
  );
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
