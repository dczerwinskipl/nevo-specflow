import type { GitHostingSettings, GitSettings, Setting } from '@nevo/specflow-contracts/settings';
import { refDisplayName } from '@nevo/specflow-contracts/specs';
import {
  effectiveAutoCommit,
  GitCapabilityError,
  parseGitWorktreePolicy,
  readProjectGitSettings,
  readProjectHosting,
  resolveWorktreesRoot,
  type ProjectGitSettings,
  type ProjectHosting,
} from '@nevo/specflow-engine';
import { YAMLParseError } from 'yaml';

import type { HostingFacts } from '../../git';
import { settingOf } from '../preview/setting';
import { yamlPreview } from '../preview/yaml-preview';

const SHAPE = {
  git: {
    enabled: 'text',
    integrationTargetBranch: 'text',
    integration: 'text',
    worktreesRoot: 'text',
    worktrees: { branchPattern: 'text', baseRef: 'text', buildOutput: 'text' },
    commits: {
      protectedBranches: 'text',
      allowedBranches: 'text',
      auto: { documents: 'text' },
    },
    hosting: { provider: 'text', host: 'address', tokenEnv: { '*': 'text' } },
  },
} as const;

type ProjectHome = Parameters<typeof readProjectGitSettings>[0];

export interface ProjectGit extends ProjectGitSettings {
  /** The folder new worktrees go to when no file sets one; `undefined` when it would be refused. */
  readonly defaultWorktreesRoot: string | undefined;
  /** The project's repository on its Git host. */
  readonly hosting: ProjectHosting;
}

/** The Git settings of the Project Home with the default the project's own folder decides. */
export async function readProjectGit(context: ProjectHome): Promise<ProjectGit> {
  const git = await readProjectGitSettings(context);
  const settings = { ...git, hosting: await readableHosting(context, git) };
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

/** The settings stay readable where Git is not: there is no remote to see then. */
async function readableHosting(
  context: ProjectHome,
  { policy }: ProjectGitSettings,
): Promise<ProjectHosting> {
  try {
    return await readProjectHosting({ context });
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return { enabled: policy.enabled, settings: policy.hosting ?? {} };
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

export function gitSettings(git: ProjectGit, hosting: HostingFacts): GitSettings {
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
    integration: setting(
      'integration',
      policy.integration ?? git.defaultIntegration,
      git.defaultIntegration,
    ),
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
    hosting: hostingSettings(hosting, git.policy.hosting, setting),
    yaml: yamlPreview(documents, SHAPE),
  };
}

function hostingSettings(
  { status, provider, host, fromRemote, signIn }: HostingFacts,
  policy: ProjectGit['policy']['hosting'],
  setting: <T>(path: string, value: T | undefined, defaultValue?: T) => Setting<T>,
): GitHostingSettings {
  return {
    status,
    provider: setting<'github' | 'gitlab' | 'none'>(
      'hosting.provider',
      policy?.provider ?? provider?.id,
      fromRemote.provider?.id,
    ),
    ...(provider !== undefined ? { providerName: provider.name } : {}),
    host: setting('hosting.host', policy?.host ?? host ?? fromRemote.host, fromRemote.host),
    ...(signIn === undefined
      ? {}
      : {
          // Only the local file may name a variable, so there is no project value to look for.
          signIn:
            signIn.kind === 'variable'
              ? { ...signIn, variable: { value: signIn.variable, source: 'local' } }
              : signIn,
        }),
  };
}
