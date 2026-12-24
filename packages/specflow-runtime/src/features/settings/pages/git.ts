import type { GitSettings } from '@nevo/specflow-contracts/settings';
import { effectiveAutoCommit, type ProjectGitSettings } from '@nevo/specflow-engine';

import { settingOf } from '../preview/setting';
import { yamlPreview } from '../preview/yaml-preview';

const SHAPE = {
  git: {
    enabled: 'text',
    integrationTargetBranch: 'text',
    worktreesRoot: 'text',
    worktrees: { branchPattern: 'text', baseRef: 'text' },
    commits: {
      protectedBranches: 'text',
      allowedBranches: 'text',
      auto: { documents: 'text' },
    },
  },
} as const;

export function gitSettings(git: ProjectGitSettings): GitSettings {
  const { policy } = git;
  const documents = {
    project: { git: git.documents.project },
    local: { git: git.documents.local },
  };
  const setting = <T>(path: string, value: T | undefined) =>
    settingOf({ documents, path: `git.${path}`, value });

  return {
    status: 'available',
    enabled: setting('enabled', policy.enabled),
    branchPattern: setting('worktrees.branchPattern', policy.branchPattern),
    baseRef: setting('worktrees.baseRef', policy.baseRef),
    integrationTargetBranch: setting('integrationTargetBranch', policy.integrationTargetBranch),
    worktreesRoot: setting('worktreesRoot', git.worktreesRoot),
    protectedBranches: setting('commits.protectedBranches', [...policy.commits.protectedBranches]),
    allowedBranches: setting(
      'commits.allowedBranches',
      policy.commits.allowedBranches && [...policy.commits.allowedBranches],
    ),
    autoCommitDocuments: setting(
      'commits.auto.documents',
      effectiveAutoCommit(policy, 'documents').auto,
    ),
    yaml: yamlPreview(documents, SHAPE),
  };
}
