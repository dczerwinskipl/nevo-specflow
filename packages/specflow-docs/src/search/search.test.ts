import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSearchEngine, refreshIndex, type EmbeddingProvider } from '@nevo/ai-semantic-search';
import {
  createFakeEmbeddingProvider,
  createInMemoryVectorStore,
} from '@nevo/ai-semantic-search/testing';
import { DOCS_SEARCH_ANSWER_BUDGET_MS } from '@nevo/specflow-contracts/docs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_DOCS_SETTINGS, parseDocsConfig } from '../config/docs-settings';
import { QUERY_TIMEOUT_MS } from '../embeddings/embedding-providers';
import { openFileSystemCorpus } from '../corpus/corpus';
import { contextualHeader, createDocsChunkSource } from '../semantic-index/chunk-source';
import { openDocsIndex, openProjectIndex } from '../semantic-index/index-store';
import { READ_REFRESH_MAX_CHUNKS } from '../semantic-index/refresh-policy';
import { cacheNotIgnoredReason } from '../semantic-index/reasons';
import { createIndexWrites } from '../semantic-index/write-admission';
import { toHit } from './result';
import {
  openDocsSearch,
  searchDocumentation,
  searchDocumentationWithLeftOut,
  type DocsSearch,
} from './search';

const root = mkdtempSync(join(tmpdir(), 'specflow-docs-search-'));
mkdirSync(join(root, 'docs', 'ideas'), { recursive: true });
const doc = (id: string, status: string, body: string) =>
  `---\nid: ${id}\ntype: hub\ntitle: ${id} title\nstatus: ${status}\n---\n\n${body}\n`;
writeFileSync(
  join(root, 'docs', 'guide.md'),
  doc(
    'guide',
    'current',
    '# Guide\n\n## Install\n\nInstall the widget with pnpm.\n\n## Configure\n\nPoint the embedding endpoint at a local model.',
  ),
);
writeFileSync(
  join(root, 'docs', 'old.md'),
  doc('old', 'superseded', '# Old\n\nInstall the widget by hand.'),
);
writeFileSync(
  join(root, 'docs', 'ideas', 'draft.md'),
  doc('draft', 'draft', '# Draft\n\nA widget install idea.'),
);
// Only the frontmatter names tasks; no section does.
writeFileSync(
  join(root, 'docs', 'engine.md'),
  '---\nid: engine\ntype: hub\ntitle: Engine\nstatus: current\nsummary: Tasks are handled by the engine.\nread_when: [changing work items]\n---\n\n# Engine\n\nWork items move through states.\n',
);

writeFileSync(join(root, 'docs', 'docs.yaml'), 'proposals: [ideas]\n');

afterAll(() => rmSync(root, { recursive: true, force: true }));

const settings = parseDocsConfig({ search: { semantic: true } });
const corpus = openFileSystemCorpus(root, settings);
// An index held in memory: every write is admitted.
const admitted = () => createIndexWrites(() => Promise.resolve(undefined));
const cachedSource = (file: string) =>
  createDocsChunkSource({ corpus, cache: { file, admitWrite: () => Promise.resolve(true) } });

function semanticSearch() {
  const provider = createFakeEmbeddingProvider();
  const store = createInMemoryVectorStore();
  const search: DocsSearch = {
    chunks: createDocsChunkSource({ corpus }),
    vectors: {
      store,
      writes: admitted(),
      providers: { query: provider, documents: provider },
      providersAbortedBy: () => ({ query: provider, documents: provider }),
    },
  };

  return { provider, store, search };
}

const request = {
  query: 'install widget',
  limit: 5,
  includeProposals: false,
  snippets: false,
  refresh: true,
};

describe('searchDocumentationWithLeftOut', () => {
  it('uses body prefixes for visible hits and the left-out proposal count', async () => {
    const search: DocsSearch = {
      chunks: createDocsChunkSource({ corpus }),
      vectors: { reason: { code: 'semantic-disabled', message: 'off' } },
    };
    const result = await searchDocumentationWithLeftOut(search, {
      ...request,
      query: 'insta',
      snippets: true,
    });
    expect(result.mode).toBe('lexical');
    expect(result.results.map((hit) => [hit.id, hit.wordMatch])).toEqual([['guide', true]]);
    expect(result.proposalsLeftOut).toBe(1);
    expect(result.results[0]!.sections[0]!.snippet).toContain('Install');
    expect(result.results[0]!.sections[0]!.snippetMatches).toContainEqual({ start: 0, end: 7 });
  });

  it('counts the proposals the same query would add, embedding the query once', async () => {
    const { provider, search } = semanticSearch();
    const source = createDocsChunkSource({ corpus });
    const before = (await source.load()).revision;
    await searchDocumentation(search, request);
    const calls = provider.calls.length;

    const result = await searchDocumentationWithLeftOut(search, request);
    expect(result.results.map((hit) => hit.id)).toEqual(['guide']);
    expect(result.proposalsLeftOut).toBe(1);
    expect(provider.calls.slice(calls).map((call) => call.purpose)).toEqual(['query']);
    // Building the vector index does not change the corpus revision.
    expect((await source.load()).revision).toBe(before);

    expect(
      await searchDocumentationWithLeftOut(search, { ...request, includeProposals: true }),
    ).toMatchObject({ proposalsLeftOut: 0 });
  });

  it('applies ai.embeddings.minSimilarity to both runs, so the count matches the filtering', async () => {
    // Exact 2-D vectors: the query is (1, 0); the proposal's sections (4, 3), similarity 0.8; every
    // other section (0, 1), similarity 0. No word of the query is in any document.
    const vector = (values: readonly number[]) => new Float32Array(values);
    const provider: EmbeddingProvider = {
      protocol: 'fixed',
      model: 'fixed',
      space: 'fixed',
      dimensions: 2,
      embed: (texts, purpose) =>
        Promise.resolve({
          ok: true,
          vectors: texts.map((text) =>
            vector(purpose === 'query' ? [1, 0] : text.includes('idea') ? [4, 3] : [0, 1]),
          ),
        }),
      probe: () => Promise.resolve({ ok: true, latencyMs: 0, dimensions: 2 }),
    };
    const leftOut = async (minSimilarity?: number) => {
      const search = openDocsSearch({
        corpus,
        configuration: {
          docs: settings,
          embeddings: {
            protocol: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:1/v1',
            model: 'fixed',
            ...(minSimilarity === undefined ? {} : { minSimilarity }),
          },
        },
        env: {},
        createProvider: () => provider,
        index: {
          chunks: createDocsChunkSource({ corpus }),
          store: createInMemoryVectorStore(),
          writes: admitted(),
        },
      });

      return searchDocumentationWithLeftOut(search, { ...request, query: 'zebra' });
    };

    expect(await leftOut()).toMatchObject({ mode: 'hybrid', results: [], proposalsLeftOut: 1 });
    expect(await leftOut(0.8)).toMatchObject({ mode: 'hybrid', results: [], proposalsLeftOut: 1 });
    expect(await leftOut(0.81)).toMatchObject({
      mode: 'hybrid',
      results: [],
      proposalsLeftOut: 0,
    });
  });

  it('counts on the lexical path too', async () => {
    const search: DocsSearch = {
      chunks: createDocsChunkSource({ corpus }),
      vectors: { reason: { code: 'semantic-disabled', message: 'off' } },
    };
    const result = await searchDocumentationWithLeftOut(search, request);
    expect(result).toMatchObject({ mode: 'lexical', proposalsLeftOut: 1 });
  });
});

describe('searchDocumentation', () => {
  it('builds the index on read, answers hybrid and then embeds only the query', async () => {
    const { provider, search } = semanticSearch();
    const first = await searchDocumentation(search, request);
    expect(first.mode).toBe('hybrid');
    expect(first.results.map((hit) => hit.id)).toEqual(['guide']);
    expect(first.results[0]).toEqual({
      id: 'guide',
      title: 'guide title',
      type: 'hub',
      status: 'current',
      file: 'docs/guide.md',
      score: expect.any(Number) as unknown,
      wordMatch: true,
      sections: [
        {
          headingPath: ['Guide', 'Install'],
          sectionId: 'guide/install',
          line: 10,
          score: expect.any(Number) as unknown,
        },
      ],
    });

    const embedCalls = provider.calls.length;
    expect(await searchDocumentation(search, request)).toEqual(first);
    expect(provider.calls.slice(embedCalls).map((call) => call.purpose)).toEqual(['query']);

    const withSnippets = await searchDocumentation(search, { ...request, snippets: true });
    expect(withSnippets.results[0]!.sections[0]).toMatchObject({
      headingPath: ['Guide', 'Install'],
      snippet: 'Install the widget with pnpm.',
      snippetMatches: [
        { start: 0, end: 7 },
        { start: 12, end: 18 },
      ],
    });
  });

  it('finds a document by its frontmatter lexically, singular or plural', async () => {
    const search = openDocsSearch({
      index: openDocsIndex(root, corpus, { writable: true }),
      corpus: openFileSystemCorpus(root, DEFAULT_DOCS_SETTINGS),
      configuration: { docs: DEFAULT_DOCS_SETTINGS, embeddings: undefined },
      env: {},
    });
    for (const query of ['tasks', 'task']) {
      const result = await searchDocumentation(search, { ...request, query });
      expect(result.mode).toBe('lexical');
      expect(result.results).toEqual([
        expect.objectContaining({
          id: 'engine',
          summary: 'Tasks are handled by the engine.',
          readWhen: ['changing work items'],
          sections: [],
        }),
      ]);
    }
  });

  it('says which documents matched words: by a heading or the frontmatter, not by meaning only', async () => {
    // Every text embeds alike, so the vector ranking holds every section.
    const fake = createFakeEmbeddingProvider();
    const provider: EmbeddingProvider = {
      ...fake,
      embed: (texts, purpose) =>
        fake.embed(
          texts.map(() => 'same'),
          purpose,
        ),
    };
    const search: DocsSearch = {
      chunks: createDocsChunkSource({ corpus }),
      vectors: {
        store: createInMemoryVectorStore(),
        writes: admitted(),
        providers: { query: provider, documents: provider },
        providersAbortedBy: () => ({ query: provider, documents: provider }),
      },
    };
    const wordMatches = async (query: string) => {
      const result = await searchDocumentation(search, { ...request, query, snippets: true });
      expect(result.mode).toBe('hybrid');

      return result.results;
    };

    // Only the heading "Configure" has the word; the excerpt shows the body, unmarked.
    const byHeading = await wordMatches('configure');
    expect(byHeading.filter((hit) => hit.wordMatch).map((hit) => hit.id)).toEqual(['guide']);
    expect(byHeading.find((hit) => hit.id === 'guide')!.sections[0]).toMatchObject({
      headingPath: ['Guide', 'Configure'],
      snippet: 'Point the embedding endpoint at a local model.',
      snippetMatches: [],
    });
    expect(byHeading.length).toBeGreaterThan(1);

    // Only the frontmatter of `engine` names tasks.
    const byFrontmatter = await wordMatches('tasks');
    expect(byFrontmatter.filter((hit) => hit.wordMatch).map((hit) => hit.id)).toEqual(['engine']);
    expect(byFrontmatter.length).toBeGreaterThan(1);

    // `installing` is in no ranking's exact tokens; the excerpt's prefix rule still finds
    // "Install", but a hit found by meaning only has no marks.
    const byMeaning = await wordMatches('installing');
    expect(byMeaning.some((hit) => hit.wordMatch)).toBe(false);
    const sections = byMeaning.flatMap((hit) => hit.sections);
    expect(sections).toContainEqual(
      expect.objectContaining({ snippet: 'Install the widget with pnpm.' }),
    );
    expect(sections.every((section) => section.snippetMatches?.length === 0)).toBe(true);
  });

  it('includes proposals only with the switch; inactive ones never', async () => {
    const { search } = semanticSearch();
    const result = await searchDocumentation(search, { ...request, includeProposals: true });
    expect(result.results.map((hit) => hit.id).sort()).toEqual(['draft', 'guide']);
  });

  it('answers lexically with BM25 results when the endpoint fails, without a document embed', async () => {
    const { provider, search } = semanticSearch();
    provider.failWith({ code: 'unreachable', message: 'connection refused' });
    const result = await searchDocumentation(search, request);
    expect(result).toMatchObject({ mode: 'lexical', reason: { code: 'endpoint-unreachable' } });
    expect(result.results.map((hit) => hit.id)).toEqual(['guide']);
    expect(provider.calls.map((call) => call.texts)).toEqual([['probe']]);
  });

  it('answers lexically with index-building while another writer holds the index', async () => {
    const { store, search } = semanticSearch();
    const held = await store.openWriter();
    const result = await searchDocumentation(search, request);
    expect(result).toMatchObject({ mode: 'lexical', reason: { code: 'index-building' } });
    expect(result.results).not.toHaveLength(0);
    if (held.status === 'opened') {
      await held.writer.close();
    }
  });

  it('with refresh skipped, a missing index answers lexically without embedding documents', async () => {
    const { provider, search } = semanticSearch();
    const result = await searchDocumentation(search, { ...request, refresh: false });
    expect(result).toMatchObject({ mode: 'lexical', reason: { code: 'index-building' } });
    expect(provider.calls).toEqual([]);
  });

  it('does not build a large gap on read: lexical index-building until the index is complete', async () => {
    const { provider, store } = semanticSearch();
    const loaded = await createDocsChunkSource({ corpus }).load();
    const { chunks: base } = loaded;
    const many = Array.from({ length: 2 * READ_REFRESH_MAX_CHUNKS + 2 }, (_, index) => ({
      ...base[index % base.length]!,
      id: `${base[index % base.length]!.id}/${String(index)}`,
    }));
    const search: DocsSearch = {
      chunks: {
        load: () =>
          Promise.resolve({
            ...loaded,
            chunks: many,
            searchEngine: () => createSearchEngine(many),
          }),
      },
      vectors: {
        store,
        writes: admitted(),
        providers: { query: provider, documents: provider },
        providersAbortedBy: () => ({ query: provider, documents: provider }),
      },
    };

    const empty = await searchDocumentation(search, request);
    expect(empty).toMatchObject({ mode: 'lexical', reason: { code: 'index-building' } });
    expect(empty.mode === 'lexical' && empty.reason.message).toMatch(/docs semantic index/);
    expect(empty.results).not.toHaveLength(0);
    expect(provider.calls).toEqual([]);

    // A partial index (an interrupted build) is not complete either; once it is, search is hybrid.
    await refreshIndex({ chunks: many.slice(0, 2), provider, store });
    expect(await searchDocumentation(search, request)).toMatchObject({
      mode: 'lexical',
      reason: { code: 'index-building' },
    });
    await refreshIndex({ chunks: many, provider, store });
    expect((await searchDocumentation(search, request)).mode).toBe('hybrid');
  });

  it('turns a query vector of another dimension into a rebuild run by the catch-up', async () => {
    const store = createInMemoryVectorStore();
    // Same model name, no declared dimension: the endpoint now answers 16 instead of 8 dimensions.
    const before = { ...createFakeEmbeddingProvider({ dimensions: 8 }), dimensions: undefined };
    const after = { ...createFakeEmbeddingProvider({ dimensions: 16 }), dimensions: undefined };
    const chunks = createDocsChunkSource({ corpus });
    await refreshIndex({ chunks: (await chunks.load()).chunks, provider: before, store });
    let starts = 0;
    const search: DocsSearch = {
      chunks,
      vectors: {
        store,
        writes: admitted(),
        providers: { query: after, documents: after },
        providersAbortedBy: () => ({ query: after, documents: after }),
        catchUp: {
          running: () => Promise.resolve(undefined),
          start: () => {
            starts += 1;

            return Promise.resolve('a background rebuild started');
          },
        },
      },
    };

    const result = await searchDocumentation(search, request);
    expect(result).toMatchObject({
      mode: 'lexical',
      reason: {
        code: 'index-building',
        message: expect.stringMatching(/dimensions 8.*16.*a background rebuild started/) as unknown,
      },
    });
    expect(result.results).not.toHaveLength(0);
    expect(starts).toBe(1);
    // The search itself embedded only the query: no slow probe and no document embedding.
    expect(after.calls.map((call) => call.purpose)).toEqual(['query']);
  });
});

describe('openDocsSearch', () => {
  const endpoint = {
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1/v1',
    model: 'm',
  } as const;

  it('writes nothing under .nevo when semantic search is not enabled', async () => {
    const search = openDocsSearch({
      index: openDocsIndex(root, corpus, { writable: true }),
      corpus: openFileSystemCorpus(root, DEFAULT_DOCS_SETTINGS),
      configuration: { docs: DEFAULT_DOCS_SETTINGS, embeddings: endpoint },
      env: {},
    });
    const result = await searchDocumentation(search, request);
    expect(result).toMatchObject({ mode: 'lexical', reason: { code: 'semantic-disabled' } });
    expect(existsSync(join(root, '.nevo'))).toBe(false);
  });

  it('answers lexically when the API key variable is not set, without calling the endpoint', () => {
    let created = 0;
    const search = openDocsSearch({
      index: openDocsIndex(root, corpus, { writable: true }),
      corpus,
      configuration: { docs: settings, embeddings: { ...endpoint, apiKeyEnv: 'DOCS_TEST_KEY' } },
      env: {},
      createProvider: () => {
        created += 1;

        return createFakeEmbeddingProvider();
      },
    });
    expect('reason' in search.vectors && search.vectors.reason.code).toBe('endpoint-unreachable');
    expect(created).toBe(0);
  });
  it('writes no index where Git does not ignore it and answers lexically with the cause', async () => {
    const index = await openProjectIndex(
      root,
      corpus,
      { docs: settings, embeddings: endpoint },
      () => Promise.resolve({ status: 'not-ignored' }),
    );
    const search = openDocsSearch({
      corpus,
      configuration: { docs: settings, embeddings: endpoint },
      env: {},
      createProvider: () => createFakeEmbeddingProvider(),
      index,
    });
    const result = await searchDocumentation(search, request);
    expect(result).toMatchObject({
      mode: 'lexical',
      reason: {
        code: 'index-unavailable',
        message: expect.stringContaining('add `.nevo/local/` to the project') as unknown,
      },
    });
    expect(existsSync(join(root, '.nevo'))).toBe(false);
  });

  it('reuses an index the process already holds instead of opening another store', () => {
    const index = {
      chunks: createDocsChunkSource({ corpus }),
      store: createInMemoryVectorStore(),
      writes: admitted(),
    };
    const search = openDocsSearch({
      corpus,
      configuration: { docs: settings, embeddings: endpoint },
      env: {},
      createProvider: () => createFakeEmbeddingProvider(),
      index,
    });
    expect(search.chunks).toBe(index.chunks);
    expect('store' in search.vectors && search.vectors.store).toBe(index.store);
  });
});

describe('toHit', () => {
  it('shows one section per heading path, the best-ranked part first', () => {
    const part = (id: string, headingPath: string[], score: number) => ({
      chunk: {
        id,
        unitId: 'guide',
        headingPath,
        sectionId: headingPath.join('/').toLowerCase(),
        startLine: headingPath.length,
        text: id,
        embeddingText: id,
        contentHash: id,
        metadata: {},
      },
      score,
    });
    const hit = toHit(
      {
        id: 'guide',
        type: 'hub',
        title: 'Guide',
        status: 'current',
        file: 'docs/guide.md',
        body: '',
      },
      {
        unitId: 'guide',
        metadata: {},
        score: 3,
        chunks: [
          part('a/1', ['Guide', 'A'], 3),
          part('a/2', ['Guide', 'A'], 2),
          part('b', ['Guide', 'B'], 1),
        ],
        lexical: true,
      },
      0.5,
      true,
      undefined,
    );
    expect(hit.sections).toEqual([
      { headingPath: ['Guide', 'A'], sectionId: 'guide/a', line: 2, score: 3 },
      { headingPath: ['Guide', 'B'], sectionId: 'guide/b', line: 2, score: 1 },
    ]);
  });
});

describe('docs chunk source', () => {
  it('embeds what the frontmatter says the document is about, without empty fields', () => {
    expect(
      contextualHeader({
        id: 'guide',
        title: 'Guide',
        summary: 'How to\n  install.',
        scope: 'specflow',
        areas: ['cli', 'docs'],
        tags: [],
        read_when: ['installing', 'configuring'],
      }),
    ).toBe(
      [
        'Title: Guide',
        'ID: guide',
        'Summary: How to install.',
        'Scope: specflow',
        'Areas: cli, docs',
        'Read when: installing; configuring',
      ].join('\n'),
    );
  });

  it('re-chunks only changed content, also when size and mtime stay, across instances', async () => {
    const cacheFile = join(root, 'cache', 'units.json');
    const source = cachedSource(cacheFile);
    const first = await source.load();
    expect(first.reparsed).toBe(4);
    const second = await source.load();
    expect(second.reparsed).toBe(0);
    // An unchanged corpus keeps its chunks and its BM25 engine.
    expect(second.chunks).toBe(first.chunks);
    expect(second.searchEngine()).toBe(first.searchEngine());

    // Same content, new mtime: hashed, not re-chunked.
    const file = join(root, 'docs', 'old.md');
    utimesSync(file, new Date(2001, 1, 1), new Date(2001, 1, 1));
    expect((await source.load()).reparsed).toBe(0);

    // Same size and mtime, other content (a metadata-preserving copy): still detected.
    const { atime, mtime, size } = statSync(file);
    writeFileSync(file, doc('old', 'superseded', '# Old\n\nInstall the widget by HAND.'));
    utimesSync(file, atime, mtime);
    expect(statSync(file).size).toBe(size);
    const third = await source.load();
    expect(third.reparsed).toBe(1);
    expect(third.searchEngine()).not.toBe(first.searchEngine());
    expect((await cachedSource(cacheFile).load()).reparsed).toBe(0);
  });

  it('shares a pending load between concurrent calls and skips a file that vanished', async () => {
    let listings = 0;
    const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
    const source = createDocsChunkSource({
      corpus: {
        ...corpus,
        repo: {
          ...corpus.repo,
          listMarkdownFiles: async () => {
            listings += 1;

            return [...(await corpus.repo.listMarkdownFiles()), 'docs/gone.md'];
          },
          readMarkdownFileAsync: (file) =>
            file === 'docs/gone.md'
              ? Promise.reject(gone)
              : corpus.repo.readMarkdownFileAsync(file),
        },
      },
    });
    const loads = await Promise.all([source.load(), source.load(), source.load(), source.load()]);
    expect(listings).toBe(2);
    expect(loads[3]).toBe(loads[1]);
    expect(loads[0].documents.map((document) => document.record.file)).not.toContain(
      'docs/gone.md',
    );
  });

  it('treats a cache file of the wrong shape as an empty cache', async () => {
    const cacheFile = join(root, 'cache', 'null.json');
    mkdirSync(join(root, 'cache'), { recursive: true });
    writeFileSync(cacheFile, 'null');
    expect((await cachedSource(cacheFile).load()).reparsed).toBe(4);
  });
});

describe('answer budget', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Document embeddings that answer only once their signal aborts (a slow endpoint). */
  function slowSearch() {
    const provider = createFakeEmbeddingProvider();
    let reached!: () => void;
    const embedding = new Promise<void>((resolve) => (reached = resolve));
    const documents = (signal: AbortSignal): EmbeddingProvider => ({
      ...provider,
      probe: () => provider.probe(),
      embed: () => {
        reached();

        return new Promise((resolve) =>
          signal.addEventListener(
            'abort',
            () => resolve({ ok: false, failure: { code: 'timeout', message: 'aborted' } }),
            { once: true },
          ),
        );
      },
    });
    let starts = 0;
    const search: DocsSearch = {
      chunks: createDocsChunkSource({ corpus }),
      vectors: {
        store: createInMemoryVectorStore(),
        writes: admitted(),
        providers: { query: provider, documents: provider },
        providersAbortedBy: (signal) => ({ query: provider, documents: documents(signal) }),
        catchUp: {
          running: () => Promise.resolve(undefined),
          start: () => {
            starts += 1;

            return Promise.resolve('the Runtime started updating it in the background');
          },
        },
      },
    };

    return { provider, search, embedding, starts: () => starts };
  }

  it('answers lexically with index-building at the refresh deadline and leaves the gap to the catch-up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { provider, search, embedding, starts } = slowSearch();
    let settled = false;
    const pending = searchDocumentation(search, {
      ...request,
      answerBudgetMs: DOCS_SEARCH_ANSWER_BUDGET_MS,
    }).finally(() => (settled = true));

    await embedding;
    // The query embedding keeps its own time inside the budget.
    await vi.advanceTimersByTimeAsync(DOCS_SEARCH_ANSWER_BUDGET_MS - QUERY_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const result = await pending;
    expect(result).toMatchObject({ mode: 'lexical', reason: { code: 'index-building' } });
    expect(result.mode === 'lexical' && result.reason.message).toMatch(/time budget/);
    expect(result.results.map((hit) => hit.id)).toEqual(['guide']);
    expect(starts()).toBe(1);
    // One probe, no query embedding: the answer is lexical.
    expect(provider.calls).toHaveLength(1);
  });

  it('answers hybrid when the inline embedding finishes within the budget', async () => {
    const { search } = semanticSearch();
    const result = await searchDocumentation(search, {
      ...request,
      answerBudgetMs: DOCS_SEARCH_ANSWER_BUDGET_MS,
    });

    expect(result.mode).toBe('hybrid');
  });

  it('keeps the refused write admission first, also with a budget', async () => {
    const { provider, search } = slowSearch();
    const refusal = cacheNotIgnoredReason('.nevo/local/cache/docs-index');
    const writes = createIndexWrites(() => Promise.resolve(refusal), refusal);
    const result = await searchDocumentation(
      { ...search, vectors: { ...search.vectors, writes } },
      { ...request, answerBudgetMs: DOCS_SEARCH_ANSWER_BUDGET_MS },
    );

    expect(result).toMatchObject({ mode: 'lexical', reason: refusal });
    expect(provider.calls).toEqual([]);
  });

  it('refuses a budget that leaves no time for the query embedding', async () => {
    const { search } = semanticSearch();
    await expect(
      searchDocumentation(search, { ...request, answerBudgetMs: QUERY_TIMEOUT_MS }),
    ).rejects.toThrow(RangeError);
  });
});

describe('vector-only candidate verification', () => {
  function verified(score: (text: string) => number) {
    const base = semanticSearch();
    const embed = vi.fn<EmbeddingProvider['embed']>((texts) =>
      Promise.resolve({
        ok: true as const,
        vectors: texts.map(() => new Float32Array([1, 0])),
      }),
    );
    const provider: EmbeddingProvider = {
      ...base.provider,
      dimensions: 2,
      embed,
      probe: () => Promise.resolve({ ok: true, latencyMs: 0, dimensions: 2 }),
    };
    if ('reason' in base.search.vectors) {
      throw new Error('Expected vectors');
    }

    const verify = vi.fn((_query: string, texts: readonly string[], _signal: AbortSignal) =>
      Promise.resolve({ ok: true as const, scores: texts.map(score) }),
    );
    const search: DocsSearch = {
      ...base.search,
      vectors: {
        ...base.search.vectors,
        providers: { query: provider, documents: provider },
        providersAbortedBy: () => ({ query: provider, documents: provider }),
      },
      reranking: {
        settings: { baseUrl: 'http://test', minScore: 0.2 },
        provider: { score: verify },
      },
    };

    return { search, verify, embed };
  }

  it('returns empty hybrid for nonsense and does not backfill removed results', async () => {
    const { search, verify } = verified(() => 0.1);
    expect(
      await searchDocumentationWithLeftOut(search, { ...request, query: 'zzzqqq' }),
    ).toMatchObject({ mode: 'hybrid', results: [], proposalsLeftOut: 0 });
    expect(verify).toHaveBeenCalledTimes(1);
    const [query, texts] = verify.mock.calls[0]!;
    expect(query).toBe('zzzqqq');
    expect(texts.length).toBe(new Set(texts).size);
    expect(texts.some((text) => text.includes('A widget install idea.'))).toBe(true);
  });

  it('requires lexical evidence below an optional query length, preserving Unicode and proposal counts', async () => {
    const { search, verify } = verified(() => 1);
    const guarded = {
      ...search,
      reranking: {
        ...search.reranking!,
        settings: { ...search.reranking!.settings, minQueryLength: 4 },
      },
    };
    expect(
      await searchDocumentationWithLeftOut(guarded, { ...request, query: '不这' }),
    ).toMatchObject({ mode: 'hybrid', results: [], proposalsLeftOut: 0 });
    expect(verify).not.toHaveBeenCalled();
    // Raising the bound does not suppress a short literal label.
    const wordGuard = {
      ...guarded,
      reranking: {
        ...guarded.reranking,
        settings: { ...guarded.reranking.settings, minQueryLength: 8 },
      },
    };
    const wordResult = await searchDocumentationWithLeftOut(wordGuard, {
      ...request,
      query: '...pnpm!!!',
    });
    expect(wordResult.results.map((hit) => [hit.id, hit.wordMatch])).toEqual([['guide', true]]);
    expect(verify).not.toHaveBeenCalled();
    verify.mockClear();
    await searchDocumentation(guarded, { ...request, query: '😀😀😀😀' });
    expect(verify).not.toHaveBeenCalled();
    await searchDocumentation(guarded, { ...request, query: '語言測試' });
    expect(verify).toHaveBeenCalledOnce();
  });

  it('retains useful vector hits at the threshold and counts only verified proposals', async () => {
    const { search } = verified((text) => (text.includes('idea') ? 0.2 : 0.1));
    expect(
      await searchDocumentationWithLeftOut(search, { ...request, query: 'zebra' }),
    ).toMatchObject({ mode: 'hybrid', results: [], proposalsLeftOut: 1 });
    expect(
      await searchDocumentationWithLeftOut(search, {
        ...request,
        query: 'zebra',
        includeProposals: true,
      }),
    ).toMatchObject({
      mode: 'hybrid',
      results: [{ id: 'draft', wordMatch: false }],
      proposalsLeftOut: 0,
    });
  });

  it('protects lexical hits and embeds the query once for both pools', async () => {
    const { search, verify, embed } = verified(() => 0);
    const result = await searchDocumentationWithLeftOut(search, request);
    expect(result).toMatchObject({
      mode: 'hybrid',
      results: [{ id: 'guide', wordMatch: true }],
      proposalsLeftOut: 1,
    });
    expect(
      verify.mock.calls[0]?.[1].some((text) => text.includes('Install the widget with pnpm.')),
    ).not.toBe(true);
    expect(embed.mock.calls.filter((call) => call[1] === 'query')).toHaveLength(1);
  });

  it('falls back to words consistently when verification fails or its secret is missing', async () => {
    const { search } = verified(() => 0);
    for (const reranking of [
      { ...search.reranking!, provider: { score: () => Promise.resolve({ ok: false as const }) } },
      { settings: search.reranking!.settings },
    ]) {
      expect(await searchDocumentationWithLeftOut({ ...search, reranking }, request)).toMatchObject(
        {
          mode: 'lexical',
          reason: { code: 'endpoint-unreachable' },
          results: [{ id: 'guide' }],
          proposalsLeftOut: 1,
        },
      );
    }
  });

  it('clips verification to the answer budget remaining after query embedding', async () => {
    const { search, embed, verify } = verified(() => 0.9);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    embed.mockImplementation((texts, purpose) => {
      if (purpose === 'query') {
        clock.mockReturnValue(6500);
      }

      return Promise.resolve({ ok: true, vectors: texts.map(() => new Float32Array([1, 0])) });
    });
    try {
      await searchDocumentation(search, { ...request, query: 'zebra', answerBudgetMs: 7000 });
      expect(verify).toHaveBeenCalledOnce();
      expect(timeout).toHaveBeenCalledWith(500);
    } finally {
      clock.mockRestore();
      timeout.mockRestore();
    }
  });

  it('does not contact verification for purely lexical results', async () => {
    const { search, verify } = verified(() => 0);
    const result = await searchDocumentation(
      { ...search, vectors: { reason: { code: 'semantic-disabled', message: 'off' } } },
      request,
    );
    expect(result.mode).toBe('lexical');
    expect(verify).not.toHaveBeenCalled();
  });
});

describe('query framing, heading weighting and single-stage fusion', () => {
  it('ranks a heading match above a conversational-frame summary hit and does not highlight framing words', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'specflow-docs-quality-'));
    mkdirSync(join(dir, 'docs'), { recursive: true });
    try {
      writeFileSync(
        join(dir, 'docs', 'processing-model.md'),
        [
          '---',
          'id: development.processing-model',
          'type: hub',
          'title: Processing model',
          'status: current',
          'summary: Message dispatch pipeline and handler registration.',
          '---',
          '',
          '# Processing model',
          '',
          '## Handler resolution',
          '',
          'Register a handler implementation to handle incoming messages in the pipeline.',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'docs', 'inbox-outbox.md'),
        [
          '---',
          'id: guides.inbox-outbox',
          'type: hub',
          'title: Inbox and outbox',
          'status: current',
          'summary: Guaranteed delivery in your own handler with idempotent storage.',
          '---',
          '',
          '# Inbox and outbox',
          '',
          '## Delivery',
          '',
          'Use inbox storage when running work in your own handler.',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'docs', 'session-policy.md'),
        [
          '---',
          'id: reference.session-policy',
          'type: hub',
          'title: Session policy',
          'status: current',
          'summary: Configure own vs any session policy scopes.',
          '---',
          '',
          '# Session policy',
          '',
          '## Scopes',
          '',
          'The own vs any session policy controls principal access.',
          '',
        ].join('\n'),
      );

      const corpus = openFileSystemCorpus(dir, DEFAULT_DOCS_SETTINGS);
      const search = openDocsSearch({
        corpus,
        configuration: { docs: DEFAULT_DOCS_SETTINGS, embeddings: undefined },
        env: {},
        index: openDocsIndex(dir, corpus, { writable: true }),
      });

      const natural = await searchDocumentation(search, {
        query: 'how do I write my own handler',
        limit: 5,
        includeProposals: false,
        snippets: true,
        refresh: false,
      });
      expect(natural.results[0]?.id).toBe('development.processing-model');
      const inboxHit = natural.results.find((hit) => hit.id === 'guides.inbox-outbox');
      const inboxSnippet = inboxHit?.sections[0]?.snippet ?? '';
      const highlighted = (inboxHit?.sections[0]?.snippetMatches ?? []).map((range) =>
        inboxSnippet.slice(range.start, range.end).toLowerCase(),
      );
      expect(highlighted).not.toContain('own');

      const policy = await searchDocumentation(search, {
        query: 'own vs any session policy',
        limit: 5,
        includeProposals: false,
        snippets: true,
        refresh: false,
      });
      expect(policy.results[0]?.id).toBe('reference.session-policy');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
