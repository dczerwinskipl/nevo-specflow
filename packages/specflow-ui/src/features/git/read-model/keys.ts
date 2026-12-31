/** The keys of what is read about a Specification's checkout, its branch and its pull requests. */
export const checkoutGitKey = (specId: string) => ['git', 'state', specId] as const;

/**
 * The files of one source, as the changes of it are read: a commit's never change, and those of
 * {@link UNCOMMITTED} do with the checkout, so whoever reads the checkout again reads them too.
 */
export const changedFilesKey = (specId: string, revision: string) =>
  ['git', 'changes', 'manifest', specId, revision] as const;
export const UNCOMMITTED = 'current';

export const branchUpdateKeys = {
  all: (specId: string) => ['git', 'branch-update', specId] as const,
  status: (specId: string) => ['git', 'branch-update', specId, 'status'] as const,
  /** The preview of a merge of the branch of the same name on the remote. */
  upstream: (specId: string) => ['git', 'branch-update', specId, 'upstream'] as const,
  /** The branch and the integration branch against the remote (`../remote`). */
  remote: (specId: string) => ['git', 'branch-update', specId, 'remote'] as const,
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
  commits: (specId: string) => ['git', 'branch-update', specId, 'commits'] as const,
  incoming: (specId: string) => ['git', 'branch-update', specId, 'incoming'] as const,
  /** One list of commits, or what a search in it finds. */
  commitList: (specId: string, range: string, q: string) =>
    ['git', 'branch-update', specId, 'commit-list', range, q] as const,
  /** The commits of a range that say where it begins. */
  rangeBase: (specId: string, range: string, head: string) =>
    ['git', 'branch-update', specId, 'range-base', range, head] as const,
  /** One commit, wherever the branch or what it is compared with has it. */
  commit: (specId: string, sha: string) => ['git', 'branch-update', specId, 'commit', sha] as const,
  /** Of these commits alone: another head or tip is another comparison. */
  comparison: (specId: string, head: string, tip: string) =>
    ['git', 'branch-update', specId, 'comparison', head, tip] as const,
  /** Outside `all`: the invalidation after a command never reads it again. */
  progress: (specId: string, operationId: string) =>
    ['git', 'branch-update-progress', specId, operationId] as const,
};

export const changeRequestKeys = {
  all: (specId: string) => ['git', 'change-requests', specId] as const,
  list: (specId: string) => ['git', 'change-requests', specId, 'list'] as const,
  allDetails: (specId: string) => ['git', 'change-requests', specId, 'details'] as const,
  details: (specId: string, number: number) =>
    ['git', 'change-requests', specId, 'details', number] as const,
  /** Outside `all`: read when its dialog asks for it, not under the user's hands. */
  form: (specId: string) => ['git', 'new-change-request', specId] as const,
  /** Outside `all`: the invalidation after the creation never reads it again. */
  creation: (specId: string, operationId: string) =>
    ['git', 'new-change-request-progress', specId, operationId] as const,
  /** Outside `all`: the text the user confirms does not change under them. */
  squashMessage: (specId: string, number: number, opening: number) =>
    ['git', 'squash-message', specId, number, opening] as const,
  listed: ['git', 'listed-change-requests'] as const,
};

/** The Repository of the whole project, whichever Specification is open. */
export const projectRepositoryKeys = {
  repository: ['git', 'project', 'repository'] as const,
  changeRequests: ['git', 'project', 'change-requests'] as const,
  access: ['git', 'project', 'access'] as const,
};
