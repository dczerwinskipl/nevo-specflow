import { GitCapabilityError } from '../../git/errors';

const COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
const LOCAL_BRANCH = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;

/** Pure conservative subset, followed by Git check-ref-format inside the adapter. */
export function validateBranchName(branch: string): void {
  if (!isAcceptedBranchName(branch)) {
    throw invalid('Invalid or unsafe Git branch name.');
  }
}

/** Whether SpecFlow writes to a branch of this name; Git itself allows more. */
export const isAcceptedBranchName = (branch: string): boolean => isSafeName(branch);

/** Whether `ref` is the full name of one ref, `refs/pull/82/head`, and nothing else to Git. */
export const isFullRef = (ref: string): boolean =>
  ref.startsWith('refs/') && isSafeName(ref.slice('refs/'.length));

const isSafeName = (name: string): boolean =>
  name.length <= 240 &&
  /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/u.test(name) &&
  !name.includes('//') &&
  !name.includes('..') &&
  !name.endsWith('/') &&
  !name.endsWith('.') &&
  !name.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'));

/**
 * HEAD is relative to Project Home; simple names designate local branches. A branch of a remote is
 * named by its full ref only; whether the remote is the project's is checked where the ref is used.
 */
export function validateBaseRef(baseRef: string): void {
  if (
    baseRef === 'HEAD' ||
    COMMIT.test(baseRef) ||
    /^refs\/(?:heads|tags)\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/u.test(baseRef) ||
    remoteBranchOf(baseRef) !== undefined
  ) {
    if (baseRef.startsWith('refs/')) {
      validateBranchName(baseRef.slice(baseRef.indexOf('/', 5) + 1));
    }

    return;
  }

  if (!LOCAL_BRANCH.test(baseRef) || baseRef.includes('..') || baseRef.endsWith('.lock')) {
    throw invalid('Unsupported Git worktree base ref.');
  }
}

export function normalizeBaseRef(baseRef: string): string {
  validateBaseRef(baseRef);

  return baseRef === 'HEAD' || COMMIT.test(baseRef) || baseRef.startsWith('refs/')
    ? baseRef
    : 'refs/heads/' + baseRef;
}

const REMOTE_BRANCH =
  /^refs\/remotes\/([a-zA-Z0-9][a-zA-Z0-9._-]*)\/([a-zA-Z0-9][a-zA-Z0-9._/-]*)$/u;

export const remoteBranchRef = (remote: string, branch: string): string =>
  `refs/remotes/${remote}/${branch}`;

/** The remote and the branch a `refs/remotes/<remote>/<branch>` ref names. */
export function remoteBranchOf(
  ref: string,
): { readonly remote: string; readonly branch: string } | undefined {
  const match = REMOTE_BRANCH.exec(ref);

  return match ? { remote: match[1]!, branch: match[2]! } : undefined;
}

/**
 * The branch a new branch based on `baseRef` starts from, by its short name: the branch a ref of a
 * local or a remote branch names, or the branch HEAD is attached to when `baseRef` is `HEAD`. A
 * commit, a tag or a detached HEAD starts from no branch.
 */
export function startedFromBranch(
  baseRef: string,
  attachedBranch: string | undefined,
): string | undefined {
  const name = normalizeBaseRef(baseRef);
  if (name === 'HEAD') {
    return attachedBranch;
  }

  return name.startsWith('refs/heads/')
    ? name.slice('refs/heads/'.length)
    : remoteBranchOf(name)?.branch;
}

function invalid(message: string): GitCapabilityError {
  return new GitCapabilityError('GIT_POLICY_INVALID', message);
}
