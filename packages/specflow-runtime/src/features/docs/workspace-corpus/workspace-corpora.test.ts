import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PROBE_TEXT,
  inspectFileStoreWriter,
  type EmbeddingProvider,
} from '@nevo/ai-semantic-search';
import { createFakeEmbeddingProvider } from '@nevo/ai-semantic-search/testing';
import { seedIndexIfMissing, type CreateEmbeddingProvider } from '@nevo/specflow-docs';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { createRefreshSlot } from './background-refresh';
import { createWorkspaceDocsOperations } from './operations';
import {
  createWorkspaceCorpora,
  MAX_WORKSPACE_INSTANCES,
  type WorkspaceResolution,
} from './workspace-corpora';

// The signals of the background refreshes (`buildDocsIndex`), which tell their providers apart from
// a search's, whose read-time refresh carries the search's deadline signal.
const backgroundSignals = vi.hoisted(() => new WeakSet<AbortSignal>());

// The seed copy itself is specflow-docs' (seed.test.ts); here only who asks for it matters.
vi.mock('@nevo/specflow-docs', async (importOriginal) => {
  const original = await importOriginal<typeof import('@nevo/specflow-docs')>();

  return {
    ...original,
    seedIndexIfMissing: vi.fn(() => Promise.resolve({ status: 'not-seeded', reason: 'no-source' })),
    buildDocsIndex: ((index, configuration, environment, ...rest) => {
      if (environment.signal !== undefined) {
        backgroundSignals.add(environment.signal);
      }

      return original.buildDocsIndex(index, configuration, environment, ...rest);
    }) satisfies typeof original.buildDocsIndex,
  };
});

const TRUSTED = 'http://trusted.test/v1';
const INDEX = ['.nevo', 'local', 'cache', 'docs-index'];
const base = mkdtempSync(join(tmpdir(), 'runtime-workspace-corpora-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const doc = (id: string, sections: number) =>
  `---\nid: ${id}\ntype: hub\ntitle: ${id}\nstatus: current\n---\n\n# ${id}\n\n${Array.from(
    { length: sections },
    (_, n) => `## Part ${String(n)}\n\nWidget text ${String(n)}.`,
  ).join('\n\n')}\n`;

/** A checkout with semantic search on and one document, `large` above the read-time bound. */
function checkout(name: string, { large = false, config = '' } = {}): string {
  const root = join(base, name);
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, '.nevo'), { recursive: true });
  writeFileSync(
    join(root, '.nevo', 'config.yaml'),
    `docs:\n  search:\n    semantic: true\n${config}`,
  );
  writeFileSync(join(root, 'docs', `${name}.md`), doc(`${name}-doc`, large ? 20 : 1));

  return root;
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const silent = { warn: vi.fn(), debug: vi.fn() } as unknown as FastifyBaseLogger;

/** Workspaces by id; the background refresh's document requests wait for `gate`. */
function harness(
  workspaces: Map<string, WorkspaceResolution>,
  home: string,
  trusted: { minSimilarity?: number } = {},
  provider: () => EmbeddingProvider = () => createFakeEmbeddingProvider(),
) {
  const baseUrls: string[] = [];
  const searchEmbeds: string[] = [];
  const gate = deferred();
  const embedding = deferred();
  const createProvider: CreateEmbeddingProvider = (settings, { signal }) => {
    baseUrls.push(settings.baseUrl);
    const fake = provider();
    if (signal === undefined || !backgroundSignals.has(signal)) {
      // A search's own provider: the query and the read-time refresh.
      return {
        ...fake,
        embed: (texts, purpose) => {
          searchEmbeds.push(purpose);

          return fake.embed(texts, purpose);
        },
      };
    }

    return {
      ...fake,
      embed: async (texts, purpose) => {
        if (texts[0] !== PROBE_TEXT) {
          embedding.resolve();
          await gate.promise;
        }

        return fake.embed(texts, purpose);
      },
    };
  };

  const resolved: string[] = [];
  const corpora = createWorkspaceCorpora({
    resolve: (id) => {
      resolved.push(id);

      return Promise.resolve(workspaces.get(id) ?? { status: 'not-registered' });
    },
    projectHome: () => home,
    trustedEmbeddings: {
      protocol: 'openai-compatible',
      baseUrl: TRUSTED,
      model: 'm',
      ...trusted,
    },
    env: {},
    createProvider,
    log: silent,
    slot: createRefreshSlot(),
  });

  return {
    corpora,
    docs: createWorkspaceDocsOperations(corpora),
    baseUrls,
    searchEmbeds,
    resolved,
    /** Resolves once a refresh is blocked on a document request. */
    embedding: () => embedding.promise,
    open: () => {
      gate.resolve();
    },
  };
}

const linked = (root: string): WorkspaceResolution => ({
  status: 'available',
  root,
  projectHome: false,
});

/** Every file below the checkout's index directory with its modification time. */
function indexFiles(root: string): string[] {
  const directory = join(root, ...INDEX);
  try {
    return readdirSync(directory, { recursive: true, encoding: 'utf8' })
      .map((path) => `${path}@${String(statSync(join(directory, path)).mtimeMs)}`)
      .sort();
  } catch {
    return [];
  }
}

describe('workspace documentation instances', () => {
  it('keeps workspaces apart, reopens on a settings change, seeds only linked ones and never uses a worktree endpoint', async () => {
    const home = checkout('home');
    const a = checkout('a', {
      config:
        'ai:\n  embeddings:\n    protocol: openai-compatible\n    baseUrl: http://worktree.test/v1\n    model: evil\n',
    });
    const b = checkout('b');
    const workspaces = new Map([
      ['home', { status: 'available', root: home, projectHome: true } as const],
      ['a', linked(a)],
      ['b', linked(b)],
    ]);
    const h = harness(workspaces, home);
    try {
      const ids = async (id: string) => {
        const tree = await h.docs.tree(id);
        if (tree.kind !== 'ok') {
          throw new Error(tree.kind);
        }

        return tree.value.documents.map((item) => item.documentId);
      };

      expect(await ids('a')).toEqual(['a-doc']);
      // A's first read starts its seed in the background.
      while (vi.mocked(seedIndexIfMissing).mock.calls.length === 0) {
        await tick();
      }

      expect(await ids('b')).toEqual(['b-doc']);
      const search = await h.docs.search('home', {
        query: 'widget',
        limit: 5,
        includeProposals: false,
        snippets: false,
      });
      expect(search).toMatchObject({
        kind: 'ok',
        value: { result: { mode: 'hybrid', results: [{ id: 'home-doc' }] } },
      });

      // A changed `docs` namespace reopens the instance over the new root.
      mkdirSync(join(b, 'manual'));
      writeFileSync(join(b, 'manual', 'c.md'), doc('c-doc', 1));
      writeFileSync(
        join(b, '.nevo', 'config.yaml'),
        'docs:\n  root: manual\n  search:\n    semantic: true\n',
      );
      expect(await ids('b')).toEqual(['c-doc']);
      expect(await h.docs.tree('gone')).toEqual({ kind: 'workspace-not-found' });

      await h.corpora.close();
      const seeded = vi.mocked(seedIndexIfMissing).mock.calls.map(([index, source]) => ({
        index: index.directory,
        source: source.checkoutRoot,
      }));
      expect(seeded).toContainEqual({ index: join(a, ...INDEX), source: home });
      expect(seeded.some(({ index }) => index === join(home, ...INDEX))).toBe(false);
      expect(new Set(h.baseUrls)).toEqual(new Set([TRUSTED]));
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it('answers a nonsense query with nothing when the effective floor is above every similarity', async () => {
    // Query (1, 0), every section (0.6, 0.8): similarity 0.6, no word of the query in any document.
    const fixed = (): EmbeddingProvider => ({
      protocol: 'fixed',
      model: 'fixed',
      space: 'fixed',
      dimensions: 2,
      embed: (texts, purpose) =>
        Promise.resolve({
          ok: true,
          vectors: texts.map(() => new Float32Array(purpose === 'query' ? [1, 0] : [0.6, 0.8])),
        }),
      probe: () => Promise.resolve({ ok: true, latencyMs: 0, dimensions: 2 }),
    });
    const home = checkout('home-floor');
    const workspaces = new Map<string, WorkspaceResolution>([
      ['home', { status: 'available', root: home, projectHome: true }],
    ]);
    const request = { query: 'zzzqqq', limit: 5, includeProposals: false, snippets: false };
    const answer = async (trusted: { minSimilarity?: number }) => {
      const h = harness(workspaces, home, trusted, fixed);
      try {
        return await h.docs.search('home', request);
      } finally {
        h.open();
        await h.corpora.close();
      }
    };

    expect(await answer({ minSimilarity: 0.7 })).toMatchObject({
      kind: 'ok',
      value: { result: { mode: 'hybrid', results: [], proposalsLeftOut: 0 } },
    });
    // Control: a floor below the similarity keeps the section found by meaning.
    expect(await answer({ minSimilarity: 0.5 })).toMatchObject({
      kind: 'ok',
      value: { result: { mode: 'hybrid', results: [{ id: 'home-floor-doc' }] } },
    });
  });

  it('runs one background refresh at a time, and a release waits for it and writes nothing after', async () => {
    const home = checkout('home2');
    const a = checkout('a2', { large: true });
    const b = checkout('b2', { large: true });
    const workspaces = new Map<string, WorkspaceResolution>([
      ['a', linked(a)],
      ['b', linked(b)],
    ]);
    const h = harness(workspaces, home);
    const request = { query: 'widget', limit: 5, includeProposals: false, snippets: false };
    try {
      // A's gap is larger than a search embeds: its catch-up takes the slot and blocks.
      expect(await h.docs.search('a', request)).toMatchObject({
        value: { result: { mode: 'lexical', reason: { code: 'index-building' } } },
      });
      await h.embedding();
      // B's seed cannot take the slot: B answers lexically, refreshes nothing and is not seeded.
      const seededIndexes = () =>
        vi.mocked(seedIndexIfMissing).mock.calls.map(([index]) => index.directory);
      expect(await h.docs.search('b', request)).toMatchObject({
        value: {
          result: {
            mode: 'lexical',
            reason: {
              code: 'index-building',
              message: expect.stringContaining('Project Home') as unknown,
            },
          },
        },
      });
      expect(seededIndexes()).not.toContain(join(b, ...INDEX));
      expect(indexFiles(b).filter((file) => file.startsWith('vectors'))).toEqual([]);

      let released = false;
      const releasing = h.corpora.release('a').then((hold) => {
        released = true;

        return hold;
      });
      await tick();
      await tick();
      expect(released).toBe(false);
      h.open();
      const hold = await releasing;
      const written = indexFiles(a);
      expect(await inspectFileStoreWriter({ directory: join(a, ...INDEX, 'vectors') })).toEqual({
        status: 'free',
      });
      expect(await h.docs.search('a', request)).toEqual({ kind: 'workspace-unavailable' });
      hold.end();
      workspaces.delete('a');
      expect(await h.docs.search('a', request)).toEqual({ kind: 'workspace-not-found' });
      expect(indexFiles(a)).toEqual(written);

      // The slot is free again: B's next request runs its seed.
      await h.docs.tree('b');
      while (!seededIndexes().includes(join(b, ...INDEX))) {
        await tick();
      }
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it('answers a search lexically without embedding while its index refreshes, hybrid after', async () => {
    const home = checkout('home5');
    const h = harness(
      new Map([['home', { status: 'available', root: home, projectHome: true } as const]]),
      home,
    );
    const request = { query: 'widget', limit: 5, includeProposals: false, snippets: false };
    try {
      // The start refresh holds the endpoint; the gap (one section) is within the read-time bound.
      await h.corpora.startRefresh('home');
      await h.embedding();
      expect(await h.docs.search('home', request)).toMatchObject({
        value: {
          result: {
            mode: 'lexical',
            reason: {
              code: 'index-building',
              message: expect.stringContaining('updating the documentation index') as unknown,
            },
          },
        },
      });
      expect(h.searchEmbeds).toEqual([]);

      h.open();
      let search = await h.docs.search('home', request);
      while (search.kind === 'ok' && search.value.result.mode === 'lexical') {
        await tick();
        search = await h.docs.search('home', request);
      }

      expect(search).toMatchObject({ value: { result: { mode: 'hybrid' } } });
      expect(h.searchEmbeds).toContain('query');
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it("answers a search lexically without embedding while another checkout's index refreshes", async () => {
    const home = checkout('home6');
    const x = checkout('x6', { large: true });
    const h = harness(
      new Map<string, WorkspaceResolution>([
        ['home', { status: 'available', root: home, projectHome: true }],
        ['x', linked(x)],
      ]),
      home,
    );
    const request = { query: 'widget', limit: 5, includeProposals: false, snippets: false };
    try {
      // X's gap is larger than a search embeds: its refresh takes the Runtime-wide slot and blocks.
      await h.docs.search('x', request);
      await h.embedding();
      expect(await h.docs.search('home', request)).toMatchObject({
        value: {
          result: {
            mode: 'lexical',
            reason: {
              code: 'index-building',
              message: expect.stringContaining("another checkout's") as unknown,
            },
          },
        },
      });
      expect(h.searchEmbeds).toEqual([]);

      h.open();
      let search = await h.docs.search('home', request);
      while (search.kind === 'ok' && search.value.result.mode === 'lexical') {
        await tick();
        search = await h.docs.search('home', request);
      }

      expect(search).toMatchObject({ value: { result: { mode: 'hybrid' } } });
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it("keeps a lexical checkout's own reason while another checkout's index refreshes", async () => {
    const home = checkout('home7', { large: true });
    const off = checkout('off7');
    writeFileSync(join(off, '.nevo', 'config.yaml'), 'docs:\n  search:\n    semantic: false\n');
    const h = harness(
      new Map<string, WorkspaceResolution>([
        ['home', { status: 'available', root: home, projectHome: true }],
        ['off', linked(off)],
      ]),
      home,
    );
    const request = { query: 'widget', limit: 5, includeProposals: false, snippets: false };
    try {
      await h.corpora.startRefresh('home');
      await h.embedding();
      expect(await h.docs.search('off', request)).toMatchObject({
        value: { result: { mode: 'lexical', reason: { code: 'semantic-disabled' } } },
      });
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it('evicts the least recently used instance only after its refresh has ended', async () => {
    const home = checkout('home3');
    const workspaces = new Map<string, WorkspaceResolution>();
    for (let n = 0; n <= MAX_WORKSPACE_INSTANCES; n += 1) {
      workspaces.set(`w${String(n)}`, linked(checkout(`w${String(n)}`, { large: n === 0 })));
    }

    const h = harness(workspaces, home);
    const request = { query: 'widget', limit: 5, includeProposals: false, snippets: false };
    try {
      await h.docs.search('w0', request);
      await h.embedding();
      for (let n = 1; n <= MAX_WORKSPACE_INSTANCES; n += 1) {
        expect(await h.docs.tree(`w${String(n)}`)).toMatchObject({ kind: 'ok' });
      }

      // w0 was evicted; it opens again only once its refresh has ended.
      let reopened = false;
      const again = h.docs.tree('w0').then((tree) => {
        reopened = true;

        return tree;
      });
      await tick();
      await tick();
      expect(reopened).toBe(false);
      h.open();
      expect(await again).toMatchObject({ kind: 'ok' });
    } finally {
      h.open();
      await h.corpora.close();
    }
  });

  it('runs the start refresh in an instance that release stops, and opens nothing after close', async () => {
    const home = checkout('home4', { large: true });
    const off = checkout('off4', { large: true });
    writeFileSync(join(off, '.nevo', 'config.yaml'), 'docs:\n  root: docs\n');
    const workspaces = new Map<string, WorkspaceResolution>([
      ['home', { status: 'available', root: home, projectHome: true }],
      ['off', linked(off)],
    ]);
    const h = harness(workspaces, home);
    try {
      // Semantic search off in the checkout: no instance, so nothing to refresh or release.
      await h.corpora.startRefresh('off');
      expect(indexFiles(off)).toEqual([]);

      await h.corpora.startRefresh('home');
      await h.embedding();
      let released = false;
      const releasing = h.corpora.release('home').then((hold) => {
        released = true;

        return hold;
      });
      await tick();
      await tick();
      expect(released).toBe(false);
      h.open();
      (await releasing).end();
      expect(await inspectFileStoreWriter({ directory: join(home, ...INDEX, 'vectors') })).toEqual({
        status: 'free',
      });

      await h.corpora.close();
      const before = h.resolved.length;
      await h.corpora.startRefresh('home');
      expect(h.resolved).toHaveLength(before);
    } finally {
      h.open();
      await h.corpora.close();
    }
  });
});
