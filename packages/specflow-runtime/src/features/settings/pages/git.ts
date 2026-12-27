import type { GitSettings } from '@nevo/specflow-contracts/settings';
import { refDisplayName } from '@nevo/specflow-contracts/specs';
import {
  effectiveAutoCommit,
  GitCapabilityError,
  parseGitWorktreePolicy,
  readProjectGitSettings,
  resolveWorktreesRoot,
  type ProjectGitSettings,
} from '@nevo/specflow-engine';
import { YAMLParseError } from 'yaml';

import { settingOf } from '../preview/setting';
import { yamlPreview } from '../preview/yaml-preview';

const SHAPE = {
  git: {
    enabled: 'text',
    integrationTargetBranch: 'text',
    worktreesRoot: 'text',
    worktrees: { branchPattern: 'text', baseRef: 'text', buildOutput: 'text' },
    commits: {
      protectedBranches: 'text',
      allowedBranches: 'text',
      auto: { documents: 'text' },
    },
  },
} as const;

type ProjectHome = Parameters<typeof readProjectGitSettings>[0];

export interface ProjectGit extends ProjectGitSettings {
  /** The folder new worktrees go to when no file sets one; `undefined` when it would be refused. */
  readonly defaultWorktreesRoot: string | undefined;
}

/** The Git settings of the Project Home with the default the project's own folder decides. */
export async function readProjectGit(context: ProjectHome): Promise<ProjectGit> {
  const settings = await readProjectGitSettings(context);
  const { homeRoot, gitCommonDir } = context.project;
  try {
    return {
      ...settings,
      defaultWorktreesRoot: resolveWorktreesRoot(homeRoot, gitCommonDir, undefined),
    };
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return { ...settings, defaultWorktreesRoot: undefined };
    }

    throw error;
  }
}

/** Why the settings cannot be read. An error of the YAML parser quotes the file, so only its place. */
export function gitProblem(error: unknown): string | undefined {
  if (error instanceof GitCapabilityError) {
    return error.message;
  }

  return error instanceof YAMLParseError && error.linePos
    ? `Invalid YAML in the project configuration at line ${String(error.linePos[0].line)}.`
    : undefined;
}

export function gitSettings(git: ProjectGit): GitSettings {
  const { policy } = git;
  // What the Engine uses for a project whose files have no `git` section.
  const defaults = parseGitWorktreePolicy({});
  const defaultBase = refDisplayName(git.defaultBaseRef);
  const documents = {
    project: { git: git.documents.project },
    local: { git: git.documents.local },
  };
  const setting = <T>(path: string, value: T | undefined, defaultValue?: T) =>
    settingOf({ documents, path: `git.${path}`, value, defaultValue });

  return {
    status: 'available',
    enabled: setting('enabled', policy.enabled, defaults.enabled),
    branchPattern: setting('worktrees.branchPattern', policy.branchPattern, defaults.branchPattern),
    baseRef: setting('worktrees.baseRef', policy.baseRef ?? defaultBase, defaultBase),
    buildOutput: setting(
      'worktrees.buildOutput',
      [...policy.buildOutput],
      [...defaults.buildOutput],
    ),
    integrationTargetBranch: setting('integrationTargetBranch', policy.integrationTargetBranch),
    worktreesRoot: setting('worktreesRoot', git.worktreesRoot, git.defaultWorktreesRoot),
    protectedBranches: setting(
      'commits.protectedBranches',
      [...policy.commits.protectedBranches],
      [...defaults.commits.protectedBranches],
    ),
    allowedBranches: setting(
      'commits.allowedBranches',
      policy.commits.allowedBranches && [...policy.commits.allowedBranches],
    ),
    autoCommitDocuments: setting(
      'commits.auto.documents',
      effectiveAutoCommit(policy, 'documents').auto,
      effectiveAutoCommit(defaults, 'documents').auto,
    ),
    yaml: yamlPreview(documents, SHAPE),
  };
}
