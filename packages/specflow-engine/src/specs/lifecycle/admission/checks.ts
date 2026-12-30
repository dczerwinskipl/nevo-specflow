import { executeGit } from '../../../git/process';
import { readMergeBases } from '../../../version-control/git/integration';
import { containsCommit } from '../../branch-update/git';
import type { CloseKind, CloseOperationError } from '../model';
import {
  changesProjectConfig,
  isContained,
  isTargetBehind,
  otherSpecificationPaths,
  readBranchContents,
  type BranchContents,
} from './branch-contents';
import { predictMergeConflicts } from './merge-prediction';
import {
  alreadyMergedRefusal,
  mergeConflictRefusal,
  mergedThroughRequestRefusal,
  otherSpecificationRefusal,
  projectConfigRefusal,
  severalMergeBasesRefusal,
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
  /** Branches go into the target through change requests: this one is never merged here. */
  readonly throughRequest?: boolean;
}

/**
 * What keeps `branch` from being merged, every problem at once. Only commits are compared, and the
 * reservation pins them, so none of this is checked again after it.
 *
 * Content that is already in the target, or a target that lags behind its upstream, is reported alone:
 * its remedy changes what is left to merge. A Specification Close whose
 * content the target already has continues, because its archive is still new. So does a Workspace
 * Close, which has no way to finish after an external merge.
 *
 * With `throughRequest` there is no merge to check: a branch the target does not have everything of is
 * refused, and that is thrown, because nothing else that is in the way here matters then.
 */
export async function branchProblems(
  branch: BranchToMerge,
): Promise<readonly CloseOperationError[]> {
  const { root, source, target, targetBranch } = branch;
  const contents = await readBranchContents(root, source, target);
  if (branch.kind === 'worktree-close' && isContained(contents)) {
    return [alreadyMergedRefusal(targetBranch)];
  }

  const slugs = branch.specifications.map((specification) => specification.slug);
  const upstream =
    contents.incoming.length > 0 ? await readUpstream(root, source, targetBranch) : undefined;
  if (upstream && isTargetBehind(contents, upstream.contents, slugs)) {
    return [targetBehindUpstreamRefusal(targetBranch, upstream.name)];
  }

  if (branch.throughRequest === true) {
    if (contents.incoming.length > 0) {
      throw mergedThroughRequestRefusal(targetBranch);
    }

    // Commits without a change would still make a merge.
    return branch.kind === 'worktree-close' && !(await containsCommit(root, target, source))
      ? [alreadyMergedRefusal(targetBranch)]
      : [];
  }

  const otherSpecifications = otherSpecificationPaths(contents, slugs);
  const mergeBases = await readMergeBases(root, target, source);
  const conflicts = await predictMergeConflicts(
    root,
    source,
    target,
    branch.specifications.map(({ location, slug }) => `specs/${location}/${slug}`),
  );

  return [
    ...(mergeBases.length > 1 ? [severalMergeBasesRefusal(targetBranch)] : []),
    ...(otherSpecifications.length > 0 ? [otherSpecificationRefusal(otherSpecifications)] : []),
    ...(changesProjectConfig(contents) ? [projectConfigRefusal(targetBranch)] : []),
    ...(conflicts.length > 0 ? [mergeConflictRefusal(conflicts, targetBranch)] : []),
  ];
}

/** The upstream of the local target branch, as last fetched, and what the branch would bring to it. */
async function readUpstream(
  root: string,
  source: string,
  targetBranch: string,
): Promise<{ readonly name: string; readonly contents: BranchContents } | undefined> {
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

  // An upstream with another history says nothing about the branch.
  const commit = fetched.stdout.trim();
  if ((await readMergeBases(root, commit, source)).length === 0) {
    return undefined;
  }

  return { name, contents: await readBranchContents(root, source, commit) };
}
