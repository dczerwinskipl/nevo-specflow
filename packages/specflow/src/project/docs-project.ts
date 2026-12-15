import { join } from 'node:path';

import { DocsConfigError } from '@nevo/specflow-docs';
import type { DocsProject } from '@nevo/specflow-docs/cli';
import {
  inspectLocalConfigCopy,
  LOCAL_CONFIG_RELATIVE_PATH,
  PROJECT_CONFIG_RELATIVE_PATH,
  ProjectHomeError,
  resolveProjectHome,
} from '@nevo/specflow-engine';

import { isGitTracked, resolveProjectLayout } from './layout';

/**
 * The project of a `docs` command: the checkout `cwd` belongs to. In a linked worktree, CLI
 * inherits the effective Project Home AI infrastructure (`ai.embeddings`, `ai.reranking`) and
 * workstation `docs.search.semantic`, while keeping `docs.root`, `docs.yaml` and project-level
 * `docs.search.semantic` checkout-specific (ADR 0022 §3). An unmodified historical Create copy of
 * `.nevo/local/config.yaml` is ignored so Project Home updates propagate automatically; a
 * Git-tracked `.nevo/local/config.yaml` is rejected so a branch checkout cannot inject a
 * workstation-local override.
 */
export async function resolveDocsProject(cwd: string): Promise<DocsProject> {
  const layout = await resolveProjectLayout(cwd);
  const homeRoot = await resolveLinkedHomeRoot(layout.root);
  if (homeRoot === undefined) {
    return { ...layout, seedFrom: () => Promise.resolve(undefined) };
  }

  const localConfigState = await inspectLocalConfigCopy(layout.root);
  if (localConfigState === 'changed' || localConfigState === 'unrecorded') {
    if (await isGitTracked(layout.root, LOCAL_CONFIG_RELATIVE_PATH)) {
      throw new DocsConfigError(
        `${layout.localConfigPath} is tracked by Git and cannot be used as workstation-local configuration; remove it from Git tracking and ignore .nevo/local/.`,
      );
    }
  }

  return {
    ...layout,
    homeRoot,
    homeProjectConfigPath: join(homeRoot, PROJECT_CONFIG_RELATIVE_PATH),
    homeLocalConfigPath: join(homeRoot, LOCAL_CONFIG_RELATIVE_PATH),
    localConfigState,
    seedFrom: () => Promise.resolve(homeRoot),
  };
}

/**
 * The designated Project Home when `root` is another worktree of its repository, through the
 * Engine's read-only resolution (Git common directory, worktree list and home marker). Returns
 * `undefined` in Project Home itself or when no Project Home has been designated for the
 * repository (`PROJECT_HOME_NOT_FOUND`). Fails closed for ambiguous/invalid home markers or Git
 * metadata errors rather than silently falling back to the worktree's own configuration.
 */
async function resolveLinkedHomeRoot(root: string): Promise<string | undefined> {
  try {
    const { project, workspace } = await resolveProjectHome({ cwd: root });

    return project.homeRoot === workspace.root ? undefined : project.homeRoot;
  } catch (error) {
    if (error instanceof ProjectHomeError && error.code === 'PROJECT_HOME_NOT_FOUND') {
      return undefined;
    }

    throw new DocsConfigError(
      `Cannot resolve Project Home for ${root}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
