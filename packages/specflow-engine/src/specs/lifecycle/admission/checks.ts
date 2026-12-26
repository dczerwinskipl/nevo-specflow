import { executeGit } from '../../../git/process';
import type { CloseKind, CloseOperationError } from '../model';
import {
  changesProjectConfig,
  isContained,
  otherSpecificationPaths,
  readBranchContents,
  type BranchContents,
} from './branch-contents';
import { predictMergeConflicts } from './merge-prediction';
import {
  alreadyMergedRefusal,
  mergeConflictRefusal,
  otherSpecificationRefusal,
  projectConfigRefusal,
  targetBehindUpstreamRefusal,
} from './refusals';

/** A branch a Close would merge, by commits: neither checkout is read. */
export interface BranchToMerge {
  readonly kind: CloseKind;
  /** Any checkout of the repository. */
  readonly root: string;
  readonly source: string;
  readonly target: string;
  readonly targetBranch: string;
  /** The Specifications the Close closes (the occupants of a Workspace Close). */
  readonly specifications: readonly {
    readonly slug: string;
    readonly location: 'active' | 'archive';
  }[];
}

/**
 * What keeps `branch` from being merged, every problem at once. Only commits are compared, and the
 * reservation pins them, so none of this is checked again after it.
 *
 * Content that is already in the upstream of the target, or in the target itself, is reported alone:
 * once the owner follows that remedy there is nothing left to merge. A Specification Close whose
 * content the target already has continues, because its archive is still new. So does a Workspace
 * Close, which has no way to finish after an external merge.
 */
export async function branchProblems(
  branch: BranchToMerge,
): Promise<readonly CloseOperationError[]> {
  const { root, source, target, targetBranch } = branch;
  const contents = await readBranchContents(root, source, target);
  if (branch.kind === 'worktree-close' && isContained(contents)) {
    return [alreadyMergedRefusal(targetBranch)];
  }

  const upstream = await upstreamWithContents(root, source, targetBranch, contents);
  if (upstream !== undefined) {
    return [targetBehindUpstreamRefusal(targetBranch, upstream)];
  }

  const otherSpecifications = otherSpecificationPaths(
    contents,
    branch.specifications.map((specification) => specification.slug),
  );
  const conflicts = await predictMergeConflicts(
    root,
    source,
    target,
    branch.specifications.map(({ location, slug }) => `specs/${location}/${slug}`),
  );

  return [
    ...(otherSpecifications.length > 0
      ? [otherSpecificationRefusal(otherSpecifications, targetBranch)]
      : []),
    ...(changesProjectConfig(contents) ? [projectConfigRefusal(targetBranch)] : []),
    ...(conflicts.length > 0 ? [mergeConflictRefusal(conflicts, targetBranch)] : []),
  ];
}

/**
 * The upstream of the local target branch, as last fetched, when it has everything the branch
 * changed and the target does not.
 */
async function upstreamWithContents(
  root: string,
  source: string,
  targetBranch: string,
  contents: BranchContents,
): Promise<string | undefined> {
  if (contents.incoming.length === 0) {
    return undefined;
  }

  const configured = await executeGit(root, [
    'for-each-ref',
    '--format=%(upstream)%00%(upstream:short)',
    'refs/heads/' + targetBranch,
  ]);
  const [ref, name] = configured.stdout.trim().split('\0');
  if (configured.exitCode !== 0 || !ref || !name) {
    return undefined;
  }

  // A configured upstream may have no local ref yet (never fetched, or deleted by a prune).
  const fetched = await executeGit(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']);
  if (fetched.exitCode !== 0) {
    return undefined;
  }

  const inUpstream = await readBranchContents(root, source, fetched.stdout.trim());

  return inUpstream.changed.length === 0 || isContained(inUpstream) ? name : undefined;
}
