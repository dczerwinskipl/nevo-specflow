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

/** Effective Project Home Git policy, pinning project config and any local Git overrides. */
export async function readProjectGitPolicy(
  context: ResolvedProjectHome,
): Promise<{ readonly policy: GitWorktreePolicy; readonly revision: string }> {
  const raw = await readVerifiedConfig(context.project.projectConfigPath);
  const project = parseConfig(raw);
  const local = await readYaml(context.project.localConfigPath, true);
  const policy = parseGitWorktreePolicy(project, local);

  const hasher = createHash('sha256').update(raw, 'utf8');
  const localGit = isRecord(local) && isRecord(local.git) ? local.git : undefined;
  const localPolicyOverrides = localGit
    ? {
        ...(localGit.enabled !== undefined ? { enabled: localGit.enabled } : {}),
        ...(localGit.integrationTargetBranch !== undefined
          ? { integrationTargetBranch: localGit.integrationTargetBranch }
          : {}),
        ...(localGit.worktrees !== undefined ? { worktrees: localGit.worktrees } : {}),
      }
    : undefined;
  if (localPolicyOverrides && Object.keys(localPolicyOverrides).length > 0) {
    hasher.update('\0', 'utf8').update(canonicalJson(localPolicyOverrides), 'utf8');
  }

  return {
    policy,
    revision: hasher.digest('hex'),
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }

  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);

    return `{${entries.join(',')}}`;
  }

  return JSON.stringify(value);
}

async function readYaml(path: string, optional: boolean): Promise<unknown> {
  try {
    return parseConfig(await readVerifiedConfig(path));
  } catch (error) {
    if (optional && isMissing(error)) {
      return undefined;
    }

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
