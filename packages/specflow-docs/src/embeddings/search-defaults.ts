import {
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_TIMEOUT_MS,
} from '@nevo/ai-semantic-search';

import { QUERY_TIMEOUT_MS } from './embedding-providers';
import { DEFAULT_EMBEDDINGS_PROTOCOL } from './embeddings-settings';

/** What search uses where `ai.embeddings` and `ai.reranking` set nothing. */
export const SEARCH_DEFAULTS = {
  embeddings: {
    protocol: DEFAULT_EMBEDDINGS_PROTOCOL,
    batchSize: DEFAULT_EMBEDDING_BATCH_SIZE,
    timeoutMs: DEFAULT_EMBEDDING_TIMEOUT_MS,
  },
  reranking: { minQueryLength: 0, timeoutMs: QUERY_TIMEOUT_MS },
} as const;
