import { GitCapabilityError } from '../../git/errors';
import { executeGit } from '../../git/process';

const LOCAL = 'refs/heads/';
/** More than the file systems Git keeps refs on take. */
export const LOCAL_BRANCH_NAME_MAX = 1024;

/** What a name from outside is among the local branches. */
export type LocalBranch =
  | { readonly kind: 'branch'; readonly head: string }
  /** Git gives no branch such a name. */
  | { readonly kind: 'malformed' }
  | { readonly kind: 'missing' }
  /** It stands for another ref and has no commits of its own. */
  | { readonly kind: 'symbolic' };

/**
 * Looks up exactly the local branch `name`, also one SpecFlow would not write to
 * (`isAcceptedBranchName`). Git lists the refs and the names are compared here, so neither an option, a
 * pattern, a tag, a revision (`main~1`) nor another spelling on a file system without upper and lower
 * case passes for it.
 */
export async function readLocalBranch(root: string, name: string): Promise<LocalBranch> {
  if (!isBranchName(name)) {
    return { kind: 'malformed' };
  }

  const ref = LOCAL + name;
  const listed = await executeGit(root, [
    'for-each-ref',
    '--format=%(refname)%00%(symref)%00%(objectname)',
    ref,
  ]);
  if (listed.exitCode !== 0) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Unable to read a Git branch.');
  }

  const found = listed.stdout
    .split('\n')
    .map((line) => line.split('\0'))
    .find(([refname]) => refname === ref);
  if (found === undefined) {
    return { kind: 'missing' };
  }

  const [, symref = '', head = ''] = found;

  return symref === '' ? { kind: 'branch', head } : { kind: 'symbolic' };
}

/** The rules of `git check-ref-format` for a part of a ref. */
const isBranchName = (name: string): boolean =>
  name !== '' &&
  name.length <= LOCAL_BRANCH_NAME_MAX &&
  // eslint-disable-next-line no-control-regex -- the characters Git refuses
  !/[\u0000-\u0020\u007f~^:?*[\\]|\.\.|@\{|\.$/u.test(name) &&
  name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
