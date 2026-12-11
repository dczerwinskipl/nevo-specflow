import { describe, expect, it } from 'vitest';

import type { Chunk } from '../chunking/chunk';
import { CHUNKER_VERSION, chunkMarkdownUnit } from '../chunking/markdown-chunker';
import { createFakeEmbeddingProvider } from '../embeddings/fake-embedding-provider';
import { createInMemoryVectorStore } from '../indexing/vector-store/in-memory-vector-store';
import type {
  ApplyOutcome,
  IndexIdentity,
  VectorStore,
  VectorStoreChange,
} from '../indexing/vector-store/vector-store';
import { RRF_K } from '../ranking/rrf';
import { SEARCH_REASON, createSearchEngine } from './search';

const units = [
  {
    id: 'locks',
    text: '# Locks\nA single writer holds the index lock.\n## Stale\nDead owners release the lock.',
  },
  { id: 'rename', text: '# Rename\nAtomic rename replaces the manifest on windows.' },
  { id: 'colors', text: '# Colors\nThe palette uses blue and green.' },
].map((unit) => ({ ...unit, contentHash: unit.id, header: unit.id, metadata: { area: unit.id } }));

const chunks = units.flatMap(chunkMarkdownUnit);

async function write(store: VectorStore, change: VectorStoreChange): Promise<ApplyOutcome> {
  const opened = await store.openWriter();
  if (opened.status !== 'opened') {
    throw new Error('vector store busy');
  }

  try {
    return await opened.writer.apply(change);
  } finally {
    await opened.writer.close();
  }
}

async function indexedStore(
  provider = createFakeEmbeddingProvider(),
  indexed: readonly Chunk[] = chunks,
): Promise<VectorStore> {
  const store = createInMemoryVectorStore();
  const embedded = await provider.embed(
    indexed.map((chunk) => chunk.embeddingText),
    'document',
  );
  if (!embedded.ok) {
    throw new Error('fake embedder failed');
  }

  const identity: IndexIdentity = {
    chunkerVersion: CHUNKER_VERSION,
    protocol: provider.protocol,
    model: provider.model,
    space: provider.space,
    dimensions: provider.dimensions!,
  };
  await write(store, {
    baseGeneration: undefined,
    identity,
    reset: true,
    delete: [],
    upsert: indexed.map((chunk, index) => ({
      chunkId: chunk.id,
      contentHash: chunk.contentHash,
      vector: embedded.vectors[index]!,
    })),
  });

  return store;
}

describe('createSearchEngine', () => {
  const engine = createSearchEngine(chunks);

  it('returns BM25 results grouped by unit with the caller reason when there are no vectors', async () => {
    const reason = { code: 'not-configured', message: 'Semantic search is off.' };
    const result = await engine.search({ query: 'lock', limit: 5, vectors: { reason } });

    expect(result).toMatchObject({ mode: 'lexical', reason });
    expect(result.hits.map((hit) => hit.unitId)).toEqual(['locks']);
    expect(result.hits[0]!.chunks.map((hit) => hit.chunk.id)).toEqual([
      'locks#locks/stale',
      'locks#locks',
    ]);
    expect(result.hits[0]!.score).toBe(result.hits[0]!.chunks[0]!.score);
  });

  it('fuses lexical and vector rankings in hybrid mode, then filters and limits units', async () => {
    const provider = createFakeEmbeddingProvider();
    const vectors = { provider, store: await indexedStore(provider) };

    const all = await engine.search({ query: 'windows lock', limit: 5, vectors });
    expect(all.mode).toBe('hybrid');
    expect(
      all.hits
        .map((hit) => hit.unitId)
        .slice(0, 2)
        .sort(),
    ).toEqual(['locks', 'rename']);
    expect(provider.calls.at(-1)).toEqual({ texts: ['windows lock'], purpose: 'query' });

    const filtered = await engine.search({
      query: 'windows lock',
      limit: 1,
      vectors,
      filter: (chunk) => chunk.metadata.area !== 'locks',
    });
    expect(filtered.hits.map((hit) => hit.unitId)).toEqual(['rename']);

    const again = await engine.search({ query: 'windows lock', limit: 5, vectors });
    expect(again).toEqual(all);
  });

  it('marks the units the lexical ranking contained, in both modes', async () => {
    // Every text embeds alike, so the vector ranking holds every unit and only `colors` has the word.
    const fake = createFakeEmbeddingProvider();
    const provider: typeof fake = {
      ...fake,
      embed: (texts, purpose) =>
        fake.embed(
          texts.map(() => 'same'),
          purpose,
        ),
    };
    const vectors = { provider, store: await indexedStore(provider) };

    const hybrid = await engine.search({ query: 'palette', limit: 5, vectors });
    expect(hybrid.mode).toBe('hybrid');
    expect(Object.fromEntries(hybrid.hits.map((hit) => [hit.unitId, hit.lexical]))).toEqual({
      colors: true,
      locks: false,
      rename: false,
    });

    const lexical = await engine.search({
      query: 'palette',
      limit: 5,
      vectors: { reason: { code: 'off', message: 'off' } },
    });
    expect(lexical.hits.map((hit) => [hit.unitId, hit.lexical])).toEqual([['colors', true]]);
  });

  it('applies the filter before the vector candidate cut', async () => {
    // Twelve rejected units closer to the query than any accepted one would fill all ten vector
    // candidates of a one-unit search if the filter ran after the cut.
    const noise = Array.from({ length: 12 }, (_, index) => ({
      id: `noise-${index}`,
      text: '# Noise\nlock lock lock',
      contentHash: `noise-${index}`,
      header: '',
      metadata: { area: 'noise' },
    })).flatMap(chunkMarkdownUnit);
    const corpus = [...chunks, ...noise];
    const provider = createFakeEmbeddingProvider();
    const store = await indexedStore(provider, corpus);
    const matched: string[] = [];
    const spy: VectorStore = {
      ...store,
      query: async (query) => {
        const outcome = await store.query(query);
        if (outcome.status === 'ok') {
          matched.push(...outcome.matches.map((match) => match.chunkId));
        }

        return outcome;
      },
    };

    const result = await createSearchEngine(corpus).search({
      query: 'lock',
      limit: 1,
      vectors: { provider, store: spy },
      filter: (chunk) => chunk.metadata.area !== 'noise',
    });
    expect(matched.length).toBeGreaterThan(0);
    expect(matched.filter((id) => id.startsWith('noise-'))).toEqual([]);
    expect(result.hits.map((hit) => hit.unitId)).toEqual(['locks']);
  });

  it('ignores stored vectors of removed or changed chunks', async () => {
    const provider = createFakeEmbeddingProvider();
    const stale = chunks.map((chunk) =>
      chunk.unitId === 'colors' ? { ...chunk, contentHash: 'old' } : chunk,
    );
    const vectors = { provider, store: await indexedStore(provider, stale) };

    const result = await engine.search({ query: 'palette', limit: 5, vectors });
    expect(result.mode).toBe('hybrid');
    const colors = result.hits.find((hit) => hit.unitId === 'colors')!;
    // Only the lexical rank contributes: the stale vector is not fused.
    expect(colors.score).toBe(1 / (RRF_K + 1));
  });

  it('detects a missing index, an identity mismatch and a failing query embedding', async () => {
    const provider = createFakeEmbeddingProvider();
    const search = (vectors: { provider: typeof provider; store: VectorStore }) =>
      engine.search({ query: 'lock', limit: 5, vectors });

    const missing = await search({ provider, store: createInMemoryVectorStore() });
    expect(missing).toMatchObject({
      mode: 'lexical',
      reason: { code: SEARCH_REASON.indexMissing },
    });
    expect(missing.hits.map((hit) => hit.unitId)).toEqual(['locks']);

    const otherModel = createFakeEmbeddingProvider({ model: 'other' });
    const mismatch = await search({ provider: otherModel, store: await indexedStore(provider) });
    expect(mismatch).toMatchObject({
      mode: 'lexical',
      reason: { code: SEARCH_REASON.indexMismatch },
    });

    const store = await indexedStore(provider);
    provider.failWith({ code: 'timeout', message: 'slow' });
    const failed = await search({ provider, store });
    expect(failed).toMatchObject({
      mode: 'lexical',
      reason: { code: SEARCH_REASON.queryEmbeddingFailed },
    });
    expect(failed.hits).not.toHaveLength(0);
  });

  it('degrades to lexical when the store cannot be read', async () => {
    const unreadable: VectorStore = {
      readManifest: () => Promise.resolve({ status: 'unreadable', message: 'EBUSY' }),
      readEntries: () => Promise.resolve({ status: 'unreadable', message: 'EBUSY' }),
      openWriter: () => Promise.reject(new Error('read-only')),
      query: () => Promise.resolve({ status: 'unreadable', message: 'EBUSY' }),
    };
    const result = await engine.search({
      query: 'lock',
      limit: 5,
      vectors: { provider: createFakeEmbeddingProvider(), store: unreadable },
    });

    expect(result).toMatchObject({
      mode: 'lexical',
      reason: {
        code: SEARCH_REASON.indexUnreadable,
        message: expect.stringContaining('EBUSY') as unknown,
      },
    });
    expect(result.hits.map((hit) => hit.unitId)).toEqual(['locks']);
  });

  describe('minSimilarity', () => {
    // 2-D vectors with exact cosine similarities to the query (1, 0): (4, 3) is 0.8, (3, 4) is 0.6,
    // (7, 24) is 0.28, (0, 1) is 0. Only `low-word` contains the query's word.
    const fixed = [
      { id: 'high', text: '# High\nAlpha beta.', vector: [4, 3] },
      { id: 'edge', text: '# Edge\nGamma delta.', vector: [3, 4] },
      { id: 'low-word', text: '# Low\nThe palette.', vector: [7, 24] },
      { id: 'far', text: '# Far\nEpsilon zeta.', vector: [7, 24] },
      { id: 'orthogonal', text: '# Orthogonal\nEta theta.', vector: [0, 1] },
    ];
    const fixedChunks = fixed
      .map((unit) => ({ ...unit, contentHash: unit.id, header: '', metadata: {} }))
      .flatMap(chunkMarkdownUnit);
    const provider = {
      protocol: 'fixed',
      model: 'fixed',
      space: 'fixed',
      dimensions: 2,
      embed: (texts: readonly string[]) =>
        Promise.resolve({ ok: true as const, vectors: texts.map(() => new Float32Array([1, 0])) }),
      probe: () => Promise.resolve({ ok: true as const, latencyMs: 0, dimensions: 2 }),
    };
    const fixedEngine = createSearchEngine(fixedChunks);
    const fixedStore = async (): Promise<VectorStore> => {
      const store = createInMemoryVectorStore();
      await write(store, {
        baseGeneration: undefined,
        identity: {
          chunkerVersion: CHUNKER_VERSION,
          protocol: 'fixed',
          model: 'fixed',
          space: 'fixed',
          dimensions: 2,
        },
        reset: true,
        delete: [],
        upsert: fixedChunks.map((chunk) => ({
          chunkId: chunk.id,
          contentHash: chunk.contentHash,
          vector: new Float32Array(fixed.find((unit) => unit.id === chunk.unitId)!.vector),
        })),
      });

      return store;
    };

    const search = async (query: string, minSimilarity?: number) =>
      fixedEngine.search({
        query,
        limit: 10,
        vectors: {
          provider,
          store: await fixedStore(),
          ...(minSimilarity === undefined ? {} : { minSimilarity }),
        },
      });

    it('keeps every positive similarity without a floor', async () => {
      const result = await search('palette');

      expect(result.mode).toBe('hybrid');
      expect(result.hits.map((hit) => hit.unitId).sort()).toEqual([
        'edge',
        'far',
        'high',
        'low-word',
      ]);
    });

    it('drops vector matches below the floor, keeps one exactly at it and every lexical match', async () => {
      const result = await search('palette', 0.6);

      expect(result.mode).toBe('hybrid');
      expect(Object.fromEntries(result.hits.map((hit) => [hit.unitId, hit.lexical]))).toEqual({
        high: false,
        edge: false,
        'low-word': true,
      });
    });

    it('answers hybrid with no hits when nothing passes the floor and no word matches', async () => {
      const result = await search('unrelated', 0.9);

      expect(result).toEqual({ mode: 'hybrid', hits: [] });
    });

    it('keeps an opted-in prefix match below the vector floor, without changing the embedded query', async () => {
      const texts: string[][] = [];
      const recordingProvider = {
        ...provider,
        embed: (input: readonly string[]) => {
          texts.push([...input]);

          return provider.embed(input);
        },
      };
      const vectors = {
        provider: recordingProvider,
        store: await fixedStore(),
        minSimilarity: 0.9,
      };
      const exact = await fixedEngine.search({ query: 'pale', limit: 10, vectors });
      expect(exact.hits).toEqual([]);

      const prefix = await fixedEngine.search({
        query: 'pale',
        limit: 10,
        vectors,
        lexicalPrefixes: true,
      });
      expect(prefix.mode).toBe('hybrid');
      expect(prefix.hits.map((hit) => [hit.unitId, hit.lexical])).toEqual([['low-word', true]]);
      expect(texts).toEqual([['pale'], ['pale']]);
    });

    it('rejects a floor outside 0 <= minSimilarity < 1', async () => {
      for (const invalid of [-0.01, 1, 1.5, Number.NaN]) {
        await expect(search('palette', invalid)).rejects.toThrow(RangeError);
      }

      await expect(search('palette', 0)).resolves.toMatchObject({ mode: 'hybrid' });
    });
  });

  it('rejects duplicate chunk ids and invalid limits at the boundary', async () => {
    expect(() => createSearchEngine([chunks[0]!, chunks[0]!])).toThrow(/Duplicate chunk id/);
    await expect(
      engine.search({ query: 'x', limit: 0, vectors: { reason: { code: 'c', message: 'm' } } }),
    ).rejects.toThrow(RangeError);
  });
});

describe('in-memory vector store contract', () => {
  const identity: IndexIdentity = {
    chunkerVersion: 1,
    protocol: 'p',
    model: 'm',
    space: 's',
    dimensions: 2,
  };
  const entry = (chunkId: string, vector: number[]) => ({
    chunkId,
    contentHash: chunkId,
    vector: Float32Array.from(vector),
  });

  const change = (baseGeneration: number | undefined, rest: Partial<VectorStoreChange> = {}) => ({
    baseGeneration,
    identity,
    reset: false,
    delete: [],
    upsert: [],
    ...rest,
  });

  it('upserts, deletes and resets under one identity, answering from one snapshot', async () => {
    const store = createInMemoryVectorStore();
    expect(
      await write(
        store,
        change(undefined, { reset: true, upsert: [entry('a', [1, 0]), entry('b', [0, 1])] }),
      ),
    ).toEqual({ status: 'applied', generation: 1 });
    await write(store, change(1, { delete: ['a'], upsert: [entry('c', [1, 1])] }));

    const manifest = await store.readManifest();
    expect(manifest.status === 'ok' && [...manifest.manifest.chunks.keys()]).toEqual(['b', 'c']);
    expect(await store.query({ identity, vector: Float32Array.of(0, 1), limit: 1 })).toEqual({
      status: 'ok',
      matches: [{ chunkId: 'b', contentHash: 'b', score: 1 }],
    });
    expect(
      await store.query({
        identity: { ...identity, model: 'x' },
        vector: Float32Array.of(0, 1),
        limit: 1,
      }),
    ).toEqual({ status: 'mismatch', stored: identity });
  });

  it('answers conflict to a change computed from an older generation', async () => {
    const store = createInMemoryVectorStore();
    const held = await store.openWriter();
    expect((await store.openWriter()).status).toBe('busy');
    if (held.status === 'opened') {
      await held.writer.close();
    }

    await write(store, change(undefined, { reset: true }));
    await write(store, change(1, { reset: true, identity: { ...identity, model: 'new' } }));

    expect(await write(store, change(1, { upsert: [entry('a', [1, 0])] }))).toEqual({
      status: 'conflict',
    });
    expect(await write(store, change(undefined, { reset: true }))).toEqual({ status: 'conflict' });
  });

  it('rejects a first change without reset, another identity without reset and wrong dimensions', async () => {
    const store = createInMemoryVectorStore();
    await expect(write(store, change(undefined))).rejects.toThrow();
    await write(store, change(undefined, { reset: true }));
    await expect(
      write(store, change(1, { identity: { ...identity, model: 'x' } })),
    ).rejects.toThrow(/reset/);
    await expect(write(store, change(1, { upsert: [entry('a', [1, 2, 3])] }))).rejects.toThrow(
      RangeError,
    );
  });
});

describe('section heading stripping and unit ranking consistency', () => {
  it('preserves a leading hash comment in a continuation chunk of a split section', async () => {
    const engine = createSearchEngine([
      {
        id: 'guide#setup:1',
        unitId: 'guide',
        headingPath: ['Setup'],
        sectionId: 'setup',
        startLine: 1,
        text: '## Setup\n\nInitial overview paragraph.',
        embeddingText: '## Setup\n\nInitial overview paragraph.',
        contentHash: 'h1',
        metadata: {},
      },
      {
        id: 'guide#setup:2',
        unitId: 'guide',
        headingPath: ['Setup'],
        sectionId: 'setup',
        startLine: 20,
        text: '# Configure transactional message processing\nrun_worker()',
        embeddingText: '# Configure transactional message processing\nrun_worker()',
        contentHash: 'h2',
        metadata: {},
      },
    ]);

    const result = await engine.search({
      query: 'transactional message processing',
      limit: 5,
      vectors: { reason: { code: 'off', message: 'off' } },
    });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]?.chunks[0]?.chunk.id).toBe('guide#setup:2');
  });

  it('keeps lexicalUnitIds and candidateUnits consistent when scores tie at the limit boundary', async () => {
    // Deliberately order chunk ids inversely to unit ids so chunk-id tie breaking differs from
    // unit-id tie breaking if the two lists were derived independently.
    const engine = createSearchEngine([
      {
        id: 'z-chunk',
        unitId: 'alpha-unit',
        headingPath: ['Topic'],
        sectionId: 'topic',
        startLine: 1,
        text: '## Topic\n\nIdentical body content for tie test.',
        embeddingText: '## Topic\n\nIdentical body content for tie test.',
        contentHash: 'ha',
        metadata: {},
      },
      {
        id: 'a-chunk',
        unitId: 'zeta-unit',
        headingPath: ['Topic'],
        sectionId: 'topic',
        startLine: 1,
        text: '## Topic\n\nIdentical body content for tie test.',
        embeddingText: '## Topic\n\nIdentical body content for tie test.',
        contentHash: 'hz',
        metadata: {},
      },
    ]);

    const result = await engine.search({
      query: 'identical body content',
      limit: 1,
      includeUnitRankings: true,
      vectors: { reason: { code: 'off', message: 'off' } },
    });

    expect(result.rankings?.lexicalUnitIds).toEqual(['alpha-unit']);
    expect(result.rankings?.candidateUnits.map((unit) => unit.unitId)).toEqual(
      result.rankings?.lexicalUnitIds,
    );
  });
});
