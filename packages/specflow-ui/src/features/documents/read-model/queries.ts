import type { Query, QueryClient } from '@tanstack/react-query';

/** Document cache stays under the Specification identity for scoped invalidation. */
export const documentKeys = {
  detail: (specId: string, documentId: string, revision?: string) =>
    ['specifications', specId, 'document', documentId, { revision: revision ?? null }] as const,
};
/** The `meta` of a document read whose text an editor holds open ({@link dropDocumentReads}). */
export const openInEditor = { openInEditor: true } as const;

/**
 * Forgets the documents read of one scope, because they changed: an open one shows that it loads and
 * the next one opened is read, so the text before the change is never shown as the current one. A
 * document open in an editor is read again in place: its editor stays, with the text typed there. While it
 * still loads nothing is typed, and the request already sent may bring the earlier text: it starts anew.
 */
export function dropDocumentReads(cache: QueryClient, scope: string): void {
  const queryKey = ['specifications', scope, 'document'] as const;
  const edited = (query: Query) =>
    query.state.data !== undefined &&
    query.observers.some(({ options }) => options.meta?.openInEditor === true);
  void cache.invalidateQueries({ queryKey, predicate: edited });
  void cache.resetQueries({ queryKey, predicate: (query) => !edited(query) });
}

export const documentTreeKeys = {
  tree: (specId: string) => ['specifications', specId, 'document-tree'] as const,
};
/** The archetype catalogue as the documents feature reads it (type titles and instructions). */
export const documentCatalogueKeys = {
  all: ['documents', 'archetype-catalogue'] as const,
  /** Per documents adapter: the demo catalogue and the project one never share an entry. */
  catalogue: (adapter: 'demo' | 'project') =>
    ['documents', 'archetype-catalogue', adapter] as const,
};
