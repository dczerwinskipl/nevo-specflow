import {
  asString,
  DocsError,
  isInactiveStatus,
  loadReadableDocs,
  openCorpus,
  readCheckoutDocsSettings,
} from '@nevo/specflow-docs';
import type { ProjectDocumentHit, SpecificationCheckout } from '@nevo/specflow-engine';

/**
 * The file of an active document with this stable id in the documentation of a Specification's
 * checkout (its workspace or worktree, as the Engine resolves it for `path` references), for the
 * `project-document` context entries of a Task; `false` when there is none. Same rule as the reader
 * commands run there: the checkout's own `docs` settings, a deprecated, superseded or unreadable
 * document does not resolve. The file (checkout-relative) lets the Engine hash the document and
 * resolve a section of it. Each checkout is read once, on its first lookup, so a command without a
 * project-document reference never scans it. Invalid documentation settings resolve nothing.
 */
export function projectDocumentLookup(): (
  checkout: SpecificationCheckout,
  id: string,
) => Promise<false | ProjectDocumentHit> {
  const byRoot = new Map<string, ReadonlyMap<string, string>>();

  return (checkout, id) => {
    let active = byRoot.get(checkout.root);
    if (active === undefined) {
      active = activeDocumentFiles(checkout.root);
      byRoot.set(checkout.root, active);
    }

    const path = active.get(id);

    return Promise.resolve(path === undefined ? false : { path });
  };
}

function activeDocumentFiles(root: string): ReadonlyMap<string, string> {
  try {
    const settings = readCheckoutDocsSettings(root, { rejectLinks: true });
    if (settings.status === 'not-configured') {
      return new Map();
    }

    return new Map(
      loadReadableDocs(openCorpus(root, settings.corpus))
        .docs.filter((doc) => !isInactiveStatus(doc.status))
        .map((doc) => [asString(doc.id), doc.file]),
    );
  } catch (error) {
    if (error instanceof DocsError) {
      return new Map();
    }

    throw error;
  }
}
