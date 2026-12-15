import type { Chunk, UnitMetadata } from '../chunking/chunk';
import { CHUNKER_VERSION } from '../chunking/markdown-chunker';
import type { EmbeddingFailure, EmbeddingProvider } from '../embeddings/embedding-provider';
import type { IndexIdentity, VectorStore } from '../indexing/vector-store/vector-store';
import { createBm25Index } from '../ranking/bm25';
import { compareIds } from '../compare';
import { reciprocalRankFusion } from '../ranking/rrf';

/** BM25F field weights for a chunk: leaf heading, ancestor headings and section body. */
export const BM25_LEAF_HEADING_WEIGHT = 2.0;
export const BM25_ANCESTOR_HEADING_WEIGHT = 1.0;
export const BM25_BODY_WEIGHT = 1.0;

/**
 * Why a search ran lexical-only. Consumers pass their own codes (for example "not configured");
 * the engine detects the `SEARCH_REASON` codes itself.
 */
export interface SearchReason {
  readonly code: string;
  readonly message: string;
  /** The provider's failure, for `query-embedding-failed`. */
  readonly failure?: EmbeddingFailure;
}

export const SEARCH_REASON = {
  /** The store holds no index yet. */
  indexMissing: 'index-missing',
  /** The stored index was built with another chunker version, protocol, model, space or dimension. */
  indexMismatch: 'index-mismatch',
  /** The store could not be read (for example a locked or damaged index). */
  indexUnreadable: 'index-unreadable',
  /** The provider failed to embed the query. */
  queryEmbeddingFailed: 'query-embedding-failed',
} as const;

/** Vector candidates fused per requested unit; bounds the vector list before fusion. */
export const VECTOR_CANDIDATES_PER_RESULT = 10;

/** Either vectors to search, or the consumer's reason why there are none. */
export type SearchVectors =
  | {
      readonly provider: EmbeddingProvider;
      readonly store: VectorStore;
      /**
       * Relevance floor of the vector ranking: matches whose raw cosine similarity to the query is
       * below it are dropped before fusion (a match exactly at it is kept). This removes weak
       * vector-only candidates; it does not establish whether the query has an answer. `0 <= minSimilarity < 1`. It never removes a
       * lexical match and never applies to fused scores. The scale is model-specific (and depends on
       * a query instruction), so there is no default: absent, every match with a positive similarity
       * is fused.
       */
      readonly minSimilarity?: number;
    }
  | { readonly reason: SearchReason };

export interface SearchRequest {
  readonly query: string;
  /** Opt into bounded completion of an unknown single-word query (at least four characters). */
  readonly lexicalPrefixes?: boolean;
  /**
   * Opt into stripping conversational question frames and pure function words from multi-word
   * lexical queries. Does not alter the query passed to the embedding provider.
   */
  readonly filterQueryTerms?: boolean;
  /**
   * Include separate unit-level lexical and vector rankings (`rankings`) for consumers that perform
   * a single-stage fusion with their own rankings instead of fusing on top of `hits`.
   */
  readonly includeUnitRankings?: boolean;
  /** Maximum number of units returned. */
  readonly limit: number;
  readonly vectors: SearchVectors;
  /**
   * Consumer filter. It applies before any candidate cut: rejected chunks are left out of the BM25
   * ranking and of the vector query (`VectorQuery.accept`), so they take no candidate place and do
   * not shift the ranks that are fused.
   */
  readonly filter?: (chunk: Chunk) => boolean;
}

export interface ChunkHit {
  readonly chunk: Chunk;
  /** BM25 score in lexical mode, reciprocal-rank-fusion score in hybrid mode. */
  readonly score: number;
}

export interface UnitHit {
  readonly unitId: string;
  readonly metadata: UnitMetadata;
  /** The score of the unit's best chunk. */
  readonly score: number;
  /** Matching chunks of the unit, best first. */
  readonly chunks: readonly ChunkHit[];
  /**
   * Whether a chunk of the unit was in the lexical (BM25) ranking, so the query's words matched its
   * heading path or text; `false` for a unit only the vector ranking found. Always `true` in lexical
   * mode.
   */
  readonly lexical: boolean;
}

export interface UnitRankings {
  /** Unique unit ids ordered by their best BM25 chunk (at most `limit`). */
  readonly lexicalUnitIds: readonly string[];
  /** Unique unit ids ordered by their best vector chunk (at most `limit`); present in hybrid mode. */
  readonly vectorUnitIds?: readonly string[];
  /** Candidate units referenced by `lexicalUnitIds` or `vectorUnitIds`, with their best chunks. */
  readonly candidateUnits: readonly UnitHit[];
}

export type SearchResult =
  | {
      readonly mode: 'hybrid';
      readonly hits: readonly UnitHit[];
      readonly rankings?: UnitRankings;
    }
  | {
      readonly mode: 'lexical';
      readonly reason: SearchReason;
      readonly hits: readonly UnitHit[];
      readonly rankings?: UnitRankings;
    };

export interface SearchEngine {
  search(request: SearchRequest): Promise<SearchResult>;
}

/**
 * Builds a search engine over the current chunks of a corpus. Lexical ranking is field-weighted
 * BM25F over each chunk's leaf heading, ancestor headings and section body (with the leading ATX
 * heading line stripped from the body so the section's own heading is not double-counted). With
 * vectors, the query embedding is ranked against one snapshot of the store (at most
 * `limit * VECTOR_CANDIDATES_PER_RESULT` matches) and both lists are fused by reciprocal rank
 * fusion. The request filter, and stored vectors whose chunk no longer exists or whose content hash
 * differs from the current chunk, are excluded before that cut; vector matches with a non-positive
 * similarity, or below the vectors' `minSimilarity`, are ignored. Without usable vectors the same
 * call returns BM25 results with `mode: 'lexical'` and a reason; it never fails because embeddings
 * or the index are unavailable.
 */
export function createSearchEngine(chunks: readonly Chunk[]): SearchEngine {
  const byId = new Map<string, Chunk>();
  for (const chunk of chunks) {
    if (byId.has(chunk.id)) {
      throw new Error(`Duplicate chunk id: ${chunk.id}`);
    }

    byId.set(chunk.id, chunk);
  }

  const lexical = createBm25Index(
    chunks.map((chunk) => ({
      id: chunk.id,
      fields: chunkBm25Fields(chunk),
    })),
  );

  return {
    async search(request) {
      if (!Number.isInteger(request.limit) || request.limit < 1) {
        throw new RangeError(`Search limit must be a positive integer, got ${request.limit}.`);
      }

      const floor = 'reason' in request.vectors ? undefined : request.vectors.minSimilarity;
      if (floor !== undefined && !(floor >= 0 && floor < 1)) {
        throw new RangeError(
          `Search minSimilarity must be a number with 0 <= minSimilarity < 1, got ${floor}.`,
        );
      }

      const accepted = (chunk: Chunk) => !request.filter || request.filter(chunk);
      const lexicalRanking = lexical.search(request.query, {
        prefixes: request.lexicalPrefixes === true,
        filterQueryTerms: request.filterQueryTerms === true,
        accept: (id) => accepted(byId.get(id)!),
      });
      const lexicalIds = new Set(lexicalRanking.map((entry) => entry.id));
      const lexicalGrouped = groupAll(lexicalRanking, byId, lexicalIds);
      const lexicalTop = lexicalGrouped.slice(0, request.limit);
      const lexicalUnitIds = lexicalTop.map((unit) => unit.unitId);
      const vectorRanking = await rankByVectors(request, byId, accepted);
      if ('reason' in vectorRanking) {
        return {
          mode: 'lexical',
          reason: vectorRanking.reason,
          hits: lexicalTop,
          ...(request.includeUnitRankings
            ? { rankings: { lexicalUnitIds, candidateUnits: lexicalTop } }
            : {}),
        };
      }

      const vectorUnitIds = uniqueUnitIds(vectorRanking.ids, byId, request.limit);
      const fused = reciprocalRankFusion([
        lexicalRanking.map((entry) => entry.id),
        vectorRanking.ids,
      ]);
      const grouped = groupAll(fused, byId, lexicalIds);
      const candidateSet = new Set([...lexicalUnitIds, ...vectorUnitIds]);

      return {
        mode: 'hybrid',
        hits: grouped.slice(0, request.limit),
        ...(request.includeUnitRankings
          ? {
              rankings: {
                lexicalUnitIds,
                vectorUnitIds,
                candidateUnits: grouped.filter((unit) => candidateSet.has(unit.unitId)),
              },
            }
          : {}),
      };
    },
  };
}

function chunkBm25Fields(chunk: Chunk) {
  const leafHeading = chunk.headingPath.at(-1) ?? '';
  const ancestorHeadings = chunk.headingPath.slice(0, -1).join(' ');
  const body = stripSectionHeading(chunk, leafHeading);

  return [
    { text: leafHeading, weight: BM25_LEAF_HEADING_WEIGHT },
    { text: ancestorHeadings, weight: BM25_ANCESTOR_HEADING_WEIGHT },
    { text: body, weight: BM25_BODY_WEIGHT },
  ];
}

/**
 * Removes the section's own ATX heading line from the body field so it is not double-counted with
 * `headingPath`. Only applies to the first part of a section (never `:2`, `:3`, ...) and only when
 * the leading ATX line's text actually matches the leaf heading, so a `# comment` at the top of a
 * split code block is preserved in `body`.
 */
function stripSectionHeading(chunk: Chunk, leafHeading: string): string {
  if (chunk.headingPath.length === 0) {
    return chunk.text;
  }

  const partSuffix = /:(\d+)$/u.exec(chunk.id);
  if (partSuffix !== null && partSuffix[1] !== '1') {
    return chunk.text;
  }

  const newline = chunk.text.indexOf('\n');
  const firstLine = newline === -1 ? chunk.text : chunk.text.slice(0, newline);
  const headingText = parseAtxHeadingText(firstLine);
  if (headingText === undefined || headingText !== leafHeading) {
    return chunk.text;
  }

  return newline === -1 ? '' : chunk.text.slice(newline + 1);
}

/** Linear-time ATX heading text parser (avoids polynomial regex backtracking). */
function parseAtxHeadingText(line: string): string | undefined {
  let index = 0;
  while (index < line.length && index < 3 && line[index] === ' ') {
    index += 1;
  }

  const hashStart = index;
  while (index < line.length && line[index] === '#') {
    index += 1;
  }

  const level = index - hashStart;
  if (level < 1 || level > 6) {
    return undefined;
  }

  if (index < line.length && line[index] !== ' ' && line[index] !== '\t') {
    return undefined;
  }

  let end = line.length;
  while (end > index && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    end -= 1;
  }

  let closing = end;
  while (closing > index && line[closing - 1] === '#') {
    closing -= 1;
  }

  if (
    closing < end &&
    (closing === index || line[closing - 1] === ' ' || line[closing - 1] === '\t')
  ) {
    end = closing;
  }

  return line.slice(index, end).trim();
}

function uniqueUnitIds(
  chunkIds: readonly string[],
  byId: ReadonlyMap<string, Chunk>,
  limit: number,
): string[] {
  const seen = new Set<string>();
  const units: string[] = [];
  for (const chunkId of chunkIds) {
    const unitId = byId.get(chunkId)!.unitId;
    if (seen.has(unitId)) {
      continue;
    }

    seen.add(unitId);
    units.push(unitId);
    if (units.length === limit) {
      break;
    }
  }

  return units;
}

async function rankByVectors(
  request: SearchRequest,
  byId: ReadonlyMap<string, Chunk>,
  accepted: (chunk: Chunk) => boolean,
): Promise<{ readonly ids: readonly string[] } | { readonly reason: SearchReason }> {
  const { vectors } = request;
  if ('reason' in vectors) {
    return { reason: vectors.reason };
  }

  const embedded = await vectors.provider.embed([request.query], 'query');
  if (!embedded.ok) {
    return {
      reason: {
        code: SEARCH_REASON.queryEmbeddingFailed,
        message: `Query embedding failed (${embedded.failure.code}): ${embedded.failure.message}`,
        failure: embedded.failure,
      },
    };
  }

  const vector = embedded.vectors[0]!;
  const identity: IndexIdentity = {
    chunkerVersion: CHUNKER_VERSION,
    protocol: vectors.provider.protocol,
    model: vectors.provider.model,
    space: vectors.provider.space,
    dimensions: vector.length,
  };
  const outcome = await vectors.store.query({
    identity,
    vector,
    limit: request.limit * VECTOR_CANDIDATES_PER_RESULT,
    accept: (chunkId, contentHash) => {
      const chunk = byId.get(chunkId);

      return chunk?.contentHash === contentHash && accepted(chunk);
    },
  });

  switch (outcome.status) {
    case 'missing':
      return {
        reason: {
          code: SEARCH_REASON.indexMissing,
          message: 'No vector index has been built yet.',
        },
      };
    case 'unreadable':
      return {
        reason: {
          code: SEARCH_REASON.indexUnreadable,
          message: `The vector index cannot be read: ${outcome.message}`,
        },
      };
    case 'mismatch':
      return {
        reason: {
          code: SEARCH_REASON.indexMismatch,
          message: describeMismatch(outcome.stored, identity),
        },
      };
    case 'ok': {
      const floor = vectors.minSimilarity ?? 0;

      return {
        ids: outcome.matches
          .filter((match) => match.score > 0 && match.score >= floor)
          .map((match) => match.chunkId),
      };
    }
  }
}

function describeMismatch(stored: IndexIdentity, expected: IndexIdentity): string {
  for (const field of ['chunkerVersion', 'protocol', 'model', 'space', 'dimensions'] as const) {
    if (stored[field] !== expected[field]) {
      return `The index was built with ${field} ${String(stored[field])}; the current value is ${String(expected[field])}.`;
    }
  }

  return 'The index identity differs from the current one.';
}

/** Chunks of the ranking per unit; `lexicalIds` are the chunks of the lexical ranking. */
function groupAll(
  ranking: readonly { readonly id: string; readonly score: number }[],
  byId: ReadonlyMap<string, Chunk>,
  lexicalIds: ReadonlySet<string>,
): UnitHit[] {
  const units = new Map<string, { metadata: UnitMetadata; chunks: ChunkHit[]; lexical: boolean }>();
  for (const { id, score } of ranking) {
    const chunk = byId.get(id)!;
    const lexical = lexicalIds.has(id);
    const unit = units.get(chunk.unitId);
    if (unit) {
      unit.chunks.push({ chunk, score });
      unit.lexical ||= lexical;
    } else {
      units.set(chunk.unitId, { metadata: chunk.metadata, chunks: [{ chunk, score }], lexical });
    }
  }

  // The ranking is already ordered by score then chunk id, so each unit's first chunk is its best.
  return [...units]
    .map(([unitId, unit]) => ({
      unitId,
      metadata: unit.metadata,
      score: unit.chunks[0]!.score,
      chunks: unit.chunks,
      lexical: unit.lexical,
    }))
    .sort((a, b) => b.score - a.score || compareIds(a.unitId, b.unitId));
}
