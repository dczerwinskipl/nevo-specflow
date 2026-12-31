import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { parse as parseYaml, YAMLParseError } from 'yaml';

import type { ResolvedProjectHome } from '../../project/home/home';
import { GitCapabilityError } from '../../git/errors';
import { withholdFromGit } from '../../git/process-shared';
import { readProjectRemote } from '../remote/branches';
import { defaultBaseRef } from './default-base';
import {
  defaultIntegration,
  parseGitWorktreePolicy,
  resolveWorktreesRoot,
  type GitIntegration,
  type GitWorktreePolicy,
} from './policy';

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

/**
 * Whatever fetches, pushes or commits reads the policy first, so this is where the variables with
 * tokens of the Git host are withheld from Git, for every command after it.
 */
function homePolicy(project: unknown, local: unknown): GitWorktreePolicy {
  const policy = parseGitWorktreePolicy(project, local);
  withholdFromGit(Object.values(policy.hosting?.tokenEnv ?? {}));

  return policy;
}

/** Effective Project Home Git policy, pinning project config and any local Git overrides. */
export async function readProjectGitPolicy(
  context: ResolvedProjectHome,
): Promise<{ readonly policy: GitWorktreePolicy; readonly revision: string }> {
  const { raw, project, local } = await readHomeConfig(context);
  const policy = homePolicy(project, local);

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

/** The policy the Project Home would have with `raw` as its committed configuration. */
export async function projectGitPolicyWith(
  context: ResolvedProjectHome,
  raw: string,
): Promise<GitWorktreePolicy> {
  return parseGitWorktreePolicy(
    parseConfig(raw),
    await readYaml(context.project.localConfigPath, true),
  );
}

/** The Git settings of the Project Home as a reader shows them, with what each file sets. */
export interface ProjectGitSettings {
  readonly policy: GitWorktreePolicy;
  /** The ref new worktrees start from when no file sets `git.worktrees.baseRef`. */
  readonly defaultBaseRef: string;
  /** What applies when the project sets no `git.integration`; absent where Git is off or unreadable. */
  readonly defaultIntegration?: GitIntegration;
  /** The absolute folder new worktrees go to; absent when the configured one is refused. */
  readonly worktreesRoot?: string;
  /** The `git` value of each configuration file, valid for its file; absent where there is none. */
  readonly documents: { readonly project?: unknown; readonly local?: unknown };
}

/** The Git settings the Engine applies now; throws what {@link readProjectGitPolicy} throws. */
export async function readProjectGitSettings(
  context: ResolvedProjectHome,
): Promise<ProjectGitSettings> {
  const { project, local } = await readHomeConfig(context);
  const policy = homePolicy(project, local);
  const worktreesRoot = acceptedWorktreesRoot(context, policy);
  const { homeRoot } = context.project;
  const fromGit = policy.enabled
    ? await whereReadable(async () => ({
        defaultBaseRef: await defaultBaseRef(homeRoot, policy),
        defaultIntegration: defaultIntegration(
          (await readProjectRemote(homeRoot, policy.integrationTargetBranch)) !== undefined,
        ),
      }))
    : undefined;

  return {
    policy,
    ...(fromGit ?? { defaultBaseRef: 'HEAD' }),
    ...(worktreesRoot === undefined ? {} : { worktreesRoot }),
    documents: {
      project: isRecord(project) ? project.git : undefined,
      local: isRecord(local) ? local.git : undefined,
    },
  };
}

/** The settings stay readable where Git is not: Create then says what is wrong. */
async function whereReadable<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return undefined;
    }

    throw error;
  }
}

/** A folder inside the repository is refused when a worktree is created, not by the policy. */
function acceptedWorktreesRoot(
  context: ResolvedProjectHome,
  policy: GitWorktreePolicy,
): string | undefined {
  try {
    return effectiveWorktreesRoot(context, policy);
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return undefined;
    }

    throw error;
  }
}

async function readHomeConfig(context: ResolvedProjectHome) {
  const raw = await readVerifiedConfig(context.project.projectConfigPath);

  return {
    raw,
    project: parseConfig(raw),
    local: await readYaml(context.project.localConfigPath, true),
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

    // The parser's own message quotes the file; the line does not.
    throw invalid(
      error instanceof YAMLParseError && error.linePos
        ? `Invalid YAML in the local configuration at line ${String(error.linePos[0].line)}.`
        : 'The local configuration is unavailable or invalid.',
    );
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
