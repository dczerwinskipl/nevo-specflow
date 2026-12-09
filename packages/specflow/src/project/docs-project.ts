import { join } from 'node:path';

import type { DocsProject } from '@nevo/specflow-docs/cli';
import {
  inspectLocalConfigCopy,
  LOCAL_CONFIG_RELATIVE_PATH,
  PROJECT_CONFIG_RELATIVE_PATH,
  resolveProjectHome,
} from '@nevo/specflow-engine';

import { resolveProjectLayout } from './layout';

/**
 * The project of a `docs` command: the checkout `cwd` belongs to. In a linked worktree, CLI
 * inherits the effective Project Home AI infrastructure (`ai.embeddings`, `ai.reranking`) and
 * workstation `docs.search.semantic`, while keeping `docs.root`, `docs.yaml` and project-level
 * `docs.search.semantic` checkout-specific (ADR 0022 §3). An unmodified historical Create copy of
 * `.nevo/local/config.yaml` is ignored so Project Home updates propagate automatically.
 */
export async function resolveDocsProject(cwd: string): Promise<DocsProject> {
  const layout = await resolveProjectLayout(cwd);
  const homeRoot = await resolveLinkedHomeRoot(layout.root);
  if (homeRoot === undefined) {
    return { ...layout, seedFrom: () => Promise.resolve(undefined) };
  }

  const localConfigState = await inspectLocalConfigCopy(layout.root);

  return {
    ...layout,
    homeProjectConfigPath: join(homeRoot, PROJECT_CONFIG_RELATIVE_PATH),
    homeLocalConfigPath: join(homeRoot, LOCAL_CONFIG_RELATIVE_PATH),
    localConfigState,
    seedFrom: () => Promise.resolve(homeRoot),
  };
}

/**
 * The designated Project Home when `root` is another worktree of its repository, through the
 * Engine's read-only resolution (Git common directory, worktree list and home marker). `undefined`
 * in the Project Home itself and whenever the home cannot be resolved.
 */
async function resolveLinkedHomeRoot(root: string): Promise<string | undefined> {
  try {
    const { project, workspace } = await resolveProjectHome({ cwd: root });

    return project.homeRoot === workspace.root ? undefined : project.homeRoot;
  } catch {
    // No single designated home, or Git cannot answer: treat checkout as standalone.
    return undefined;
  }
}
