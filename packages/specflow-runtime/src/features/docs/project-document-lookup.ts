import type { ProjectDocumentHit, SpecificationCheckout } from '@nevo/specflow-engine';

import type { WorkspaceDocumentFiles } from './feature';

/**
 * The file of an active document of this stable id in the documentation of a Specification's
 * checkout (its workspace or worktree, as the Engine resolves it for `path` references), for the
 * `project-document` context entries of a Task; `false` when there is none. Same rule as the
 * workspace's docs tree: a deprecated, superseded or skipped document does not resolve. The file
 * (checkout-relative) lets the Engine hash the document and resolve a section of it. Each returned
 * lookup asks once per workspace, on its first call for it, so open one per request (the Engine's
 * `openWorkflow`) to see the documentation as it is now; a request without such a reference reads
 * nothing.
 */
export function openProjectDocumentLookup(
  activeDocumentFiles: WorkspaceDocumentFiles,
): () => (checkout: SpecificationCheckout, id: string) => Promise<false | ProjectDocumentHit> {
  return () => {
    const byWorkspace = new Map<string, Promise<ReadonlyMap<string, string>>>();

    return async (checkout, id) => {
      let active = byWorkspace.get(checkout.workspaceId);
      if (active === undefined) {
        active = activeDocumentFiles(checkout.workspaceId);
        byWorkspace.set(checkout.workspaceId, active);
      }

      const path = (await active).get(id);

      return path === undefined ? false : { path };
    };
  };
}
