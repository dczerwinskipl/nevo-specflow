import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { GitCapabilityError } from '../../../git/errors';
import { sha256Hex } from '../../../hash';
import { OUTPUT_LIMIT_REASON, executeGit, type GitReadOptions } from '../../../git/process';
import { DocumentError } from '../../../specs/document-rules/errors';
import { UNEXPECTED_OUTPUT_REASON, parseCommitObject } from './parse';

/** The output cap of a read that is not a patch (the manifest, the objects). */
const READ_MAX_BYTES = 16 * 1024 * 1024;
/** The deadline of a read over a whole commit: a commit of thousands of files takes a while. */
export const COMMIT_READ_TIMEOUT_MS = 60_000;

/**
 * Every read is plumbing with the result fixed by these options, never by the user's Git config:
 * no replace objects, unquoted non-ASCII paths, no user (`core.attributesFile`) or system
 * (`GIT_ATTR_NOSYSTEM`) attributes file, no external diff or textconv, no colour, the `a/` and `b/`
 * prefixes. A path is named by {@link literalPathspec}; the Git environment (`GIT_*_PATHSPECS`
 * included) is never inherited.
 */
const BASE = [
  '--no-replace-objects',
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

/**
 * A repository path as a pathspec that names exactly it: from the repository's top, no wildcards.
 * The `:(top,literal)` magic rather than the global `--literal-pathspecs`: Git for Windows turns a
 * `\` of a plain pathspec into `/`, so a path containing `\` (a commit made outside Windows) would
 * name another path; with the magic it keeps its `\`.
 */
export const literalPathspec = (path: string): string => `:(top,literal)${path}`;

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

/**
 * The settings of the repository and the user that change what a read answers and that no option
 * of the read can switch off: a diff driver's `diff.<driver>.*` (a committed `diff=<driver>`
 * attribute names it; `binary` and `xfuncname` change the answer), `diff.renameLimit`, and
 * `core.bigFileThreshold` (a larger blob reads as binary).
 */
const SETTINGS_PATTERN = '^diff\\.|^core\\.bigfilethreshold$';

/**
 * The read key of the repository of `root`: a digest of what a read of a commit's changes depends
 * on beyond the commit, `$GIT_DIR/info/attributes` (Git has no option to skip it) and the settings
 * of {@link SETTINGS_PATTERN} as the read sees them (every config scope). Equal keys mean the same
 * commit reads the same; a changed key means the earlier answers may differ from a fresh read.
 */
export async function readSettingsKey(root: string): Promise<string> {
  const [attributesPath, settings] = await Promise.all([
    readGit(root, ['rev-parse', '--git-path', 'info/attributes']),
    executeGit(root, [...BASE, 'config', '-z', '--get-regexp', SETTINGS_PATTERN], {
      timeoutMs: COMMIT_READ_TIMEOUT_MS,
    }),
  ]);
  // `git config --get-regexp` ends with 1 when nothing matches.
  if (settings.exitCode !== 0 && settings.exitCode !== 1) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      'Git could not read the settings.',
      EXIT_CODE_REASON,
    );
  }

  let attributes: string | null = null;
  try {
    attributes = (await readFile(resolve(root, attributesPath.trim()))).toString('base64');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw new GitCapabilityError(
        'GIT_OPERATION_FAILED',
        'Git attributes could not be read.',
        'info-attributes',
      );
    }
  }

  return sha256Hex(
    JSON.stringify([attributes, settings.exitCode === 0 ? settings.stdout : '']),
  ).slice(0, 32);
}

/**
 * Whether the commit `sha` is reachable from the HEAD of the checkout of `root` (`git merge-base
 * --is-ancestor`, replace objects off): HEAD itself and every commit of its history, a merged one
 * included. Any other answer, an unknown object or one that is not a commit included, is `false`.
 */
export function isReachableFromHead(root: string, sha: string): Promise<boolean> {
  return isAncestor(root, sha, 'HEAD');
}

/**
 * Whether the commit `ancestor` is `descendant` or in its history (`git merge-base --is-ancestor`,
 * replace objects off). Any other answer, an unknown object included, is `false`.
 */
async function isAncestor(root: string, ancestor: string, descendant: string): Promise<boolean> {
  const result = await executeGit(
    root,
    [...BASE, 'merge-base', '--is-ancestor', ancestor, descendant],
    { timeoutMs: COMMIT_READ_TIMEOUT_MS },
  );

  return result.exitCode === 0;
}

/**
 * Whether the range `base`..`head` is one of the checkout's comparisons with its integration
 * branch `integration` (a local branch name): `head` is reachable from the checkout's HEAD or from
 * the integration branch, and `base` is a common ancestor of `head`, HEAD and the integration
 * branch. The merge base the client pinned stays readable while both branches only move forward,
 * so a pinned range keeps reading the same after either branch moved on. `false` for anything
 * else, a missing integration branch included.
 */
export async function isComparisonOf(
  root: string,
  base: string,
  head: string,
  integration: string,
): Promise<boolean> {
  const tip = await executeGit(
    root,
    // A full ref name: it never reads as an option.
    [...BASE, 'rev-parse', '--verify', '--quiet', `refs/heads/${integration}^{commit}`],
    { timeoutMs: COMMIT_READ_TIMEOUT_MS },
  );
  const integrationTip = tip.stdout.trim();
  if (tip.exitCode !== 0 || integrationTip === '') {
    return false;
  }

  if (!(await isAncestor(root, base, head))) {
    return false;
  }

  // `base` is in `head`'s history: it is then in the history of the branch `head` is on, so only
  // the other branch is left to check.
  const [onBranch, baseOnIntegration] = await Promise.all([
    isAncestor(root, head, 'HEAD'),
    isAncestor(root, base, integrationTip),
  ]);
  if (onBranch) {
    return baseOnIntegration;
  }

  const [onIntegration, baseOnBranch] = await Promise.all([
    isAncestor(root, head, integrationTip),
    isAncestor(root, base, 'HEAD'),
  ]);

  return onIntegration && baseOnBranch;
}

/**
 * The one refusal of a commit that cannot be read, whatever the reason (unknown, not readable under
 * the reader's access, gone, or an object that is not a commit), so a reader cannot tell them apart.
 */
export function commitNotFound(): DocumentError {
  return new DocumentError(
    'COMMIT_NOT_FOUND',
    'The commit is not readable through this Specification.',
  );
}

/**
 * The commit `sha` and its first parent (`null`: a root commit); {@link commitNotFound} without it,
 * an object that is not a commit included (`merge-base --is-ancestor` accepts an annotated tag).
 */
export async function readCommitParent(root: string, sha: string): Promise<string | null> {
  const found = parseCommitObject(
    await readGit(root, ['cat-file', '--batch'], { stdin: `${sha}\n` }),
    sha,
  );
  if (found.state === 'missing') {
    throw commitNotFound();
  }

  return found.parent;
}

/**
 * The `git diff-tree` of the commit `sha` against `parent` (its first parent, or the base of a
 * range), or the empty tree (`--root`), with `options` (the output format). Attributes (`-diff`, `binary`, a diff driver) come from the
 * commit's own tree (`--attr-source`, Git 2.40 or newer), never from the checkout's working tree or
 * index, so the same commit reads the same in any checkout state. The commit's tree, not its
 * parent's: a commit that adds `*.dat -diff` with a `.dat` file is shown as its author declared,
 * as `git show` in a checkout of that commit would. `$GIT_DIR/info/attributes` still applies (Git
 * has no option to skip it), as do diff driver settings: both are in the read key
 * ({@link readSettingsKey}).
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
