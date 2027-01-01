import { realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { executeGit, type GitReadOptions } from '../git/process';

// This is a checkout-local bootstrap layout, NOT the canonical Project Home.
// Linked Git worktrees intentionally return different roots until the T03 resolver lands.
export const PROJECT_CONFIG_RELATIVE_PATH = '.nevo/config.yaml';
export const LOCAL_CONFIG_RELATIVE_PATH = '.nevo/local/config.yaml';
export const LOCAL_IGNORE_ENTRY = '.nevo/local/';

export interface GitCheckoutLayout {
  readonly root: string;
  readonly projectConfigPath: string;
  readonly localConfigPath: string;
}

export async function resolveGitCheckoutLayout(cwd: string): Promise<GitCheckoutLayout> {
  const result = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (result.code !== 0) {
    throw notInRepository(result);
  }

  const root = await realpath(resolve(result.stdout.trim()));

  return {
    root,
    projectConfigPath: join(root, PROJECT_CONFIG_RELATIVE_PATH),
    localConfigPath: join(root, LOCAL_CONFIG_RELATIVE_PATH),
  };
}

/**
 * The physical checkout root and Git common directory of `cwd`, in one Git process. `commonDir` is
 * undefined when Git's answer does not name both.
 */
export async function resolveGitCheckoutIdentity(
  cwd: string,
): Promise<{ readonly root: string; readonly commonDir: string | undefined }> {
  const result = await runGit(cwd, ['rev-parse', '--show-toplevel', '--git-common-dir']);
  if (result.code !== 0) {
    throw notInRepository(result);
  }

  const [root = '', commonDir, ...rest] = result.stdout.trim().split(/\r?\n/u);

  return {
    root: await realpath(resolve(root)),
    // Git prints a relative common directory against the physical directory it runs in.
    commonDir:
      commonDir && rest.length === 0
        ? await realpath(resolve(await realpath(cwd), commonDir))
        : undefined,
  };
}

function notInRepository(result: GitResult): Error {
  return new Error(
    `Nevo SpecFlow must be run inside a Git repository: ${result.stderr.trim() || 'git rev-parse failed'}`,
  );
}

export async function isGitIgnored(root: string, relativePath: string): Promise<boolean> {
  const [ignored = false] = await areGitIgnored(root, [relativePath]);

  return ignored;
}

/**
 * Batched equivalent of {@link isGitIgnored}: one `git check-ignore --stdin -z` process for
 * every path. Using `--stdin -z` avoids Windows CLI length limits and C-quoting of unusual
 * characters while preserving exact Git ignore semantics (nested `.gitignore`, negations,
 * `info/exclude`, global excludes, tracked files, and linked worktrees).
 */
export async function areGitIgnored(
  root: string,
  relativePaths: readonly string[],
): Promise<boolean[]> {
  if (relativePaths.length === 0) {
    return [];
  }

  if (relativePaths.some((path) => path.includes('\0'))) {
    throw new Error('Unable to verify Git ignore rules for paths containing NUL bytes.');
  }

  const result = await runGit(root, ['check-ignore', '--stdin', '-z'], {
    stdin: `${relativePaths.join('\0')}\0`,
  });
  if (result.code !== 0 && result.code !== 1) {
    throw new Error(
      `Unable to verify Git ignore rules for ${relativePaths.join(', ')}: ${result.stderr.trim() || `git check-ignore exited ${String(result.code)}`}`,
    );
  }

  const ignored = new Set(result.stdout.split('\0').filter((entry) => entry.length > 0));

  return relativePaths.map((path) => ignored.has(path));
}

interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Bootstrap and discovery are read-only callers of the bounded Git adapter. */
export async function runGit(
  cwd: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<GitResult> {
  const result = await executeGit(cwd, args, options);

  return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}
