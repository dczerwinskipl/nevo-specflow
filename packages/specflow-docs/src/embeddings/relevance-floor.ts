// The relevance floor of the vector ranking: the configured `ai.embeddings.minSimilarity`, else a
// built-in default measured for one exact model and query instruction, else none. The engine has no
// default (ADR 0021); the table lives here, where models are configuration.

import type { EmbeddingsSettings } from './embeddings-settings';

/** Built-in relevance floors, each measured for one model and one exact query instruction. */
export const BUILT_IN_RELEVANCE_FLOORS: readonly {
  readonly model: string;
  readonly queryInstruction: string;
  readonly minSimilarity: number;
  /** Repository path of the eval report it was measured in. */
  readonly report: string;
}[] = [];

export type RelevanceFloor =
  | { readonly source: 'configured'; readonly minSimilarity: number }
  | { readonly source: 'default'; readonly minSimilarity: number }
  | { readonly source: 'none' };

/**
 * The floor a search applies: a configured value wins (including `0`); otherwise the built-in value
 * of the exact model and query instruction pair (plain string comparison); otherwise none.
 */
export function effectiveRelevanceFloor(
  settings: EmbeddingsSettings,
  table: typeof BUILT_IN_RELEVANCE_FLOORS = BUILT_IN_RELEVANCE_FLOORS,
): RelevanceFloor {
  if (settings.minSimilarity !== undefined) {
    return { source: 'configured', minSimilarity: settings.minSimilarity };
  }

  const entry =
    settings.queryInstruction === undefined
      ? undefined
      : table.find(
          (candidate) =>
            candidate.model === settings.model &&
            candidate.queryInstruction === settings.queryInstruction,
        );

  return entry === undefined
    ? { source: 'none' }
    : { source: 'default', minSimilarity: entry.minSimilarity };
}
