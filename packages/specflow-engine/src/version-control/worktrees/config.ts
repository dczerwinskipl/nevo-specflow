import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';

import type { ResolvedProjectHome } from '../../project/home/home';
import { GitCapabilityError } from '../../git/errors';
import { parseGitWorktreePolicy, resolveWorktreesRoot, type GitWorktreePolicy } from './policy';

/** Reads only home-owned committed and local configuration. */
export async function loadGitWorktreePolicy(
  context: ResolvedProjectHome,
): Promise<GitWorktreePolicy> {
  return (await readProjectGitPolicy(context)).policy;
}

/** Effective, validated worktree folder for NEW worktrees (local config or the default). */
export function effectiveWorktreesRoot(
  context: ResolvedProjectHome,
  policy: GitWorktreePolicy,
): string {
  return resolveWorktreesRoot(
    context.project.homeRoot,
    context.project.gitCommonDir,
    policy.worktreesRoot,
  );
}

/** Effective Project Home Git policy, including exact bytes of project and local config pinned by lifecycle. */
export async function readProjectGitPolicy(
  context: ResolvedProjectHome,
): Promise<{ readonly policy: GitWorktreePolicy; readonly revision: string }> {
  const raw = await readVerifiedConfig(context.project.projectConfigPath);
  const project = parseConfig(raw);
  const localFile = await readOptionalVerifiedConfig(context.project.localConfigPath);
  const local = localFile === undefined ? undefined : parseYamlOrThrow(localFile);

  const hasher = createHash('sha256').update(raw, 'utf8');
  if (localFile !== undefined) {
    hasher.update('\0', 'utf8').update(localFile, 'utf8');
  }

  return {
    policy: parseGitWorktreePolicy(project, local),
    revision: hasher.digest('hex'),
  };
}

async function readOptionalVerifiedConfig(path: string): Promise<string | undefined> {
  try {
    return await readVerifiedConfig(path);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    if (error instanceof GitCapabilityError) {
      throw error;
    }

    throw invalid('Project Home configuration is unavailable or invalid.');
  }
}

function parseYamlOrThrow(raw: string): unknown {
  try {
    return parseConfig(raw);
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      throw error;
    }

    throw invalid('Project Home configuration is unavailable or invalid.');
  }
}

async function readVerifiedConfig(path: string): Promise<string> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw invalid('Redirected configuration file.');
  }

  return readFile(path, 'utf8');
}

function parseConfig(raw: string): unknown {
  const parsed = parseYaml(raw) as unknown;
  if (!isRecord(parsed)) {
    throw invalid('Configuration must be a YAML object.');
  }

  return parsed;
}

function invalid(message: string): GitCapabilityError {
  return new GitCapabilityError('GIT_POLICY_INVALID', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissing(value: unknown): boolean {
  return isRecord(value) && value.code === 'ENOENT';
}
