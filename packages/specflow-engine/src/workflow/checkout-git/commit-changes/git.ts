import { GitCapabilityError } from '../../../git/errors';
import { OUTPUT_LIMIT_REASON, executeGit, type GitReadOptions } from '../../../git/process';
import { DocumentError } from '../../../specs/document-rules/errors';
import { UNEXPECTED_OUTPUT_REASON, parseCommitObject } from './parse';

/** The output cap of a read that is not a patch (the manifest, the objects). */
const READ_MAX_BYTES = 16 * 1024 * 1024;
/** The deadline of a read over a whole commit: a commit of thousands of files takes a while. */
export const COMMIT_READ_TIMEOUT_MS = 60_000;

/**
 * Every read is plumbing with the result fixed by these options, never by the user's Git config:
 * no replace objects, literal pathspecs, unquoted non-ASCII paths, no user (`core.attributesFile`)
 * or system (`GIT_ATTR_NOSYSTEM`) attributes file, no external diff or textconv, no colour, the
 * `a/` and `b/` prefixes.
 */
const BASE = [
  '--no-replace-objects',
  '--literal-pathspecs',
  '-c',
  'core.quotePath=false',
  '-c',
  'core.attributesFile=',
] as const;
const DIFF_OPTIONS = [
  '-r',
  '-M',
  '-C',
  '--no-commit-id',
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
] as const;

/** The reason of a read Git ended with a non-zero exit. */
const EXIT_CODE_REASON = 'exit-code';

/** A read-only Git process in `root`; a non-zero exit is a failure of the read. */
export async function readGit(
  root: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<string> {
  const result = await executeGit(root, [...BASE, ...args], {
    maxOutputBytes: READ_MAX_BYTES,
    timeoutMs: COMMIT_READ_TIMEOUT_MS,
    ...options,
    env: { ...options.env, GIT_ATTR_NOSYSTEM: '1' },
  });
  if (result.exitCode !== 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      'Git could not read the commit.',
      EXIT_CODE_REASON,
    );
  }

  return result.stdout;
}

/** The commit `sha` and its first parent (`null`: a root commit); `COMMIT_NOT_FOUND` without it. */
export async function readCommitParent(root: string, sha: string): Promise<string | null> {
  const found = parseCommitObject(
    await readGit(root, ['cat-file', '--batch'], { stdin: `${sha}\n` }),
    sha,
  );
  if (found.state === 'missing') {
    throw new DocumentError('COMMIT_NOT_FOUND', 'The commit is not in the repository.');
  }

  return found.parent;
}

/**
 * The `git diff-tree` of the commit `sha` against its first parent, or the empty tree (`--root`),
 * with `options` (the output format). Attributes (`-diff`, `binary`, a diff driver) come from the
 * commit's own tree (`--attr-source`, Git 2.40 or newer), never from the checkout's working tree or
 * index, so the same commit reads the same in any checkout state. The commit's tree, not its
 * parent's: a commit that adds `*.dat -diff` with a `.dat` file is shown as its author declared,
 * as `git show` in a checkout of that commit would. `$GIT_DIR/info/attributes` still applies: Git
 * has no option to skip it.
 */
export function diffTreeOf(
  sha: string,
  parent: string | null,
  options: readonly string[],
): string[] {
  return [
    `--attr-source=${sha}`,
    'diff-tree',
    ...options,
    ...DIFF_OPTIONS,
    ...(parent === null ? ['--root', sha] : [parent, sha]),
  ];
}

/**
 * Why a Git read failed, as a client can tell it (`details.cause`, a patch's `cause`):
 * `git-timeout`, `output-limit`, `git-output-unexpected`, `repository-unavailable` (no repository at
 * the checkout), `git-unavailable` (no Git to run) or `git-failed`.
 */
export function gitFailureCause(error: GitCapabilityError): string {
  if (error.reason === 'timeout') {
    return 'git-timeout';
  }

  if (error.reason === OUTPUT_LIMIT_REASON) {
    return 'output-limit';
  }

  if (error.reason === UNEXPECTED_OUTPUT_REASON) {
    return 'git-output-unexpected';
  }

  if (error.code === 'NOT_GIT_REPOSITORY') {
    return 'repository-unavailable';
  }

  return error.code === 'GIT_UNAVAILABLE' ? 'git-unavailable' : 'git-failed';
}
