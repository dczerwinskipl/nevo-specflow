import { refKey, type BranchRef } from './branchRef';

/**
 * The keys of what is read about a branch, its checkout and its pull requests: a Specification's, or one
 * by its name. The ones that take a `specId` belong to a Specification alone.
 */
export const checkoutGitKey = (ref: BranchRef) => ['git', 'state', refKey(ref)] as const;

/**
 * The files of one source, as the changes of it are read: a commit's never change, and those of
 * {@link UNCOMMITTED} do with the checkout, so whoever reads the checkout again reads them too.
 */
export const changedFilesKey = (ref: BranchRef, revision: string) =>
  ['git', 'changes', 'manifest', refKey(ref), revision] as const;
export const UNCOMMITTED = 'current';

export const branchUpdateKeys = {
  all: (ref: BranchRef) => ['git', 'branch-update', refKey(ref)] as const,
  status: (ref: BranchRef) => ['git', 'branch-update', refKey(ref), 'status'] as const,
  /** The preview of a merge of the branch of the same name on the remote. */
  upstream: (specId: string) => ['git', 'branch-update', specId, 'upstream'] as const,
  /** The branch and the integration branch against the remote (`../remote`). */
  remote: (ref: BranchRef) => ['git', 'branch-update', refKey(ref), 'remote'] as const,
  readiness: (
    specId: string,
    operationId: string,
    choice: { readonly include: readonly string[]; readonly accept: readonly string[] },
    basis: string,
  ) =>
    [
      'git',
      'branch-update',
      specId,
      'readiness',
      operationId,
      [...choice.include].sort(),
      [...choice.accept].sort(),
      basis,
    ] as const,
  commits: (ref: BranchRef) => ['git', 'branch-update', refKey(ref), 'commits'] as const,
  incoming: (ref: BranchRef) => ['git', 'branch-update', refKey(ref), 'incoming'] as const,
  /** One list of commits, or what a search in it finds. */
  commitList: (ref: BranchRef, range: string, q: string) =>
    ['git', 'branch-update', refKey(ref), 'commit-list', range, q] as const,
  /** The commits of a range that say where it begins. */
  rangeBase: (ref: BranchRef, range: string, head: string) =>
    ['git', 'branch-update', refKey(ref), 'range-base', range, head] as const,
  /** One commit, wherever the branch or what it is compared with has it. */
  commit: (ref: BranchRef, sha: string) =>
    ['git', 'branch-update', refKey(ref), 'commit', sha] as const,
  /** Of these commits alone: another head or tip is another comparison. */
  comparison: (ref: BranchRef, head: string, tip: string) =>
    ['git', 'branch-update', refKey(ref), 'comparison', head, tip] as const,
  /** Outside `all`: the invalidation after a command never reads it again. */
  progress: (specId: string, operationId: string) =>
    ['git', 'branch-update-progress', specId, operationId] as const,
};

export const changeRequestKeys = {
  all: (ref: BranchRef) => ['git', 'change-requests', refKey(ref)] as const,
  list: (ref: BranchRef) => ['git', 'change-requests', refKey(ref), 'list'] as const,
  allDetails: (ref: BranchRef) => ['git', 'change-requests', refKey(ref), 'details'] as const,
  details: (ref: BranchRef, number: number) =>
    ['git', 'change-requests', refKey(ref), 'details', number] as const,
  /** Outside `all`: read when its dialog asks for it, not under the user's hands. */
  form: (ref: BranchRef) => ['git', 'new-change-request', refKey(ref)] as const,
  /** Outside `all`: the invalidation after the creation never reads it again. */
  creation: (ref: BranchRef, operationId: string) =>
    ['git', 'new-change-request-progress', refKey(ref), operationId] as const,
  /** Outside `all`: the text the user confirms does not change under them. */
  squashMessage: (ref: BranchRef, number: number, opening: number) =>
    ['git', 'squash-message', refKey(ref), number, opening] as const,
  listed: ['git', 'listed-change-requests'] as const,
};

/** The Repository of the whole project, whichever Specification is open. */
export const projectRepositoryKeys = {
  all: ['git', 'project'] as const,
  repository: ['git', 'project', 'repository'] as const,
  changeRequests: ['git', 'project', 'change-requests'] as const,
  access: ['git', 'project', 'access'] as const,
  /** Outside `all`: what the user confirms does not change under them. */
  commitsMove: (opening: number) => ['git', 'project-commits-move', opening] as const,
};
