import { describe, expect, it, vi } from 'vitest';

import { createTeiRerankingProvider } from './reranking-provider';

describe('TEI reranking boundary', () => {
  const signal = new AbortController().signal;
  it('handles long slash runs, including a non-matching suffix, when forming the endpoint', async () => {
    const slashes = '/'.repeat(100_000);
    for (const [baseUrl, endpoint] of [
      [`http://model.test${slashes}`, 'http://model.test/rerank'],
      [`http://model.test${slashes}segment`, `http://model.test${slashes}segment/rerank`],
    ] as const) {
      const http = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json([{ index: 0, score: 0.5 }]));
      const provider = createTeiRerankingProvider({ baseUrl }, http);
      expect(await provider.score('q', ['a'], signal)).toEqual({ ok: true, scores: [0.5] });
      expect(http.mock.calls[0]?.[0]).toBe(endpoint);
    }
  });

  it('sends the original query and texts, then restores the input score order', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json([
        { index: 1, score: 0.2 },
        { index: 0, score: 0.9 },
      ]),
    );
    const provider = createTeiRerankingProvider(
      { baseUrl: 'http://model.test/', apiKey: 'key' },
      http,
    );
    expect(await provider.score('pytanie?', ['a', 'b'], signal)).toEqual({
      ok: true,
      scores: [0.9, 0.2],
    });
    expect(http).toHaveBeenCalledWith(
      'http://model.test/rerank',
      expect.objectContaining({
        body: JSON.stringify({ query: 'pytanie?', texts: ['a', 'b'], raw_scores: false }),
        headers: { 'content-type': 'application/json', authorization: 'Bearer key' },
        signal,
        redirect: 'error',
      }),
    );
  });
  it.each([
    [],
    [{ index: 0, score: 0.9 }],
    [
      { index: 0, score: 0.9 },
      { index: 0, score: 0.8 },
    ],
    [
      { index: -1, score: 0.9 },
      { index: 1, score: 0.8 },
    ],
    [
      { index: 0, score: 1.1 },
      { index: 1, score: 0.8 },
    ],
    [
      { index: 0, score: null },
      { index: 1, score: 0.8 },
    ],
    { error: 'private data' },
  ])('rejects an incomplete or malformed batch: %j', async (body) => {
    const provider = createTeiRerankingProvider(
      { baseUrl: 'http://model.test' },
      vi.fn<typeof fetch>().mockResolvedValue(Response.json(body)),
    );
    expect(await provider.score('q', ['a', 'b'], signal)).toEqual({ ok: false });
  });
  it('batches at 32 with one deadline and rejects all scores if a later batch fails', async () => {
    const http = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      const { texts } = JSON.parse(init!.body as string) as { texts: string[] };

      return Promise.resolve(Response.json(texts.map((_, index) => ({ index, score: 0.5 }))));
    });
    const provider = createTeiRerankingProvider({ baseUrl: 'http://model.test' }, http);
    const texts = Array.from({ length: 33 }, (_, i) => String(i));
    expect(await provider.score('q', texts, signal)).toEqual({
      ok: true,
      scores: texts.map(() => 0.5),
    });
    expect(http).toHaveBeenCalledTimes(2);
    expect(http.mock.calls.every(([, init]) => init!.signal === signal)).toBe(true);
    http
      .mockResolvedValueOnce(
        Response.json(Array.from({ length: 32 }, (_, index) => ({ index, score: 0.5 }))),
      )
      .mockResolvedValueOnce(new Response('failed', { status: 500 }));
    expect(await provider.score('q', texts, signal)).toEqual({ ok: false });
  });

  it('degrades on HTTP, network, body and abort failures without exposing response data', async () => {
    for (const http of [
      vi.fn<typeof fetch>().mockResolvedValue(new Response('secret', { status: 500 })),
      vi.fn<typeof fetch>().mockResolvedValue(new Response('not json')),
      vi.fn<typeof fetch>().mockRejectedValue(new Error('secret')),
    ]) {
      expect(
        await createTeiRerankingProvider({ baseUrl: 'http://model.test' }, http).score(
          'q',
          ['a'],
          signal,
        ),
      ).toEqual({ ok: false });
    }

    const http = vi.fn<typeof fetch>();
    const provider = createTeiRerankingProvider({ baseUrl: 'http://model.test' }, http);
    expect(await provider.score('q', ['a'], AbortSignal.abort())).toEqual({ ok: false });
    expect(await provider.score('q', [], signal)).toEqual({ ok: true, scores: [] });
    expect(http).not.toHaveBeenCalled();
  });
});
