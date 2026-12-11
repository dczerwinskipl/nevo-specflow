export type {
  Chunk,
  ChunkSource,
  SourceUnit,
  UnitMetadata,
  UnitMetadataValue,
} from './chunking/chunk';
export type {
  EmbeddingFailure,
  EmbeddingFailureCode,
  EmbeddingProvider,
  EmbeddingPurpose,
  EmbeddingResult,
  ProbeResult,
} from './embeddings/embedding-provider';
export { PROBE_TEXT } from './embeddings/embedding-provider';
export type {
  ApplyOutcome,
  EntriesOutcome,
  IndexIdentity,
  IndexManifest,
  ManifestOutcome,
  OpenWriterOutcome,
  StoreUnreadable,
  VectorEntry,
  VectorMatch,
  VectorQuery,
  VectorQueryOutcome,
  VectorStore,
  VectorStoreChange,
  VectorStoreWriter,
} from './indexing/vector-store/vector-store';
export {
  CHUNKER_VERSION,
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  PREAMBLE_SECTION_ID,
  chunkMarkdownUnit,
  markdownSectionEndLine,
  splitMarkdownSections,
  type MarkdownSection,
} from './chunking/markdown-chunker';
export {
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_TIMEOUT_MS,
  OPENAI_COMPATIBLE_PROTOCOL,
  createOpenAiCompatibleEmbeddingProvider,
  embeddingSpaceFingerprint,
  type OpenAiCompatibleEmbeddingDependencies,
  type OpenAiCompatibleEmbeddingSettings,
} from './embeddings/openai-compatible-embeddings';
export {
  createFileVectorStore,
  inspectFileStoreWriter,
  type FileVectorStoreOptions,
} from './indexing/vector-store/file-store/file-vector-store';
export { FILE_INDEX_SCHEMA_VERSION } from './indexing/vector-store/file-store/manifest-file';
export type {
  WriterLockDependencies,
  WriterLockState,
} from './indexing/vector-store/file-store/writer-lock';
export { planRefresh, type RefreshPlan } from './indexing/refresh/plan-refresh';
export {
  PROBE_MIN_SIMILARITY,
  REFRESH_COMMIT_CHUNKS,
  refreshIndex,
  type RefreshOutcome,
  type RefreshProgress,
  type RefreshRequest,
} from './indexing/refresh/refresh-index';
export {
  SEARCH_REASON,
  VECTOR_CANDIDATES_PER_RESULT,
  createSearchEngine,
  type ChunkHit,
  type SearchEngine,
  type SearchReason,
  type SearchRequest,
  type SearchResult,
  type SearchVectors,
  type UnitHit,
  type UnitRankings,
} from './search/search';
export {
  RRF_K,
  reciprocalRankFusion,
  weightedReciprocalRankFusion,
  type WeightedRanking,
} from './ranking/rrf';
export { filterLexicalQueryTerms } from './ranking/query-terms';
export { tokenize } from './ranking/tokenize';
export { sameIdentity, validateChange } from './indexing/vector-store/vector-store';
export {
  cosineSimilarity,
  nearestNeighbours,
  type VectorCandidate,
} from './indexing/vector-store/vector-math';

export {
  createTeiRerankingProvider,
  type RerankingProvider,
  type RerankingResult,
} from './reranking/reranking-provider';
