/** Scores correspond to the input texts, in input order. Scores are model-specific, not confidence. */
export type RerankingResult =
  { readonly ok: true; readonly scores: readonly number[] } | { readonly ok: false };

/** The consumer owns candidate selection, threshold, secrets and the request deadline. */
export interface RerankingProvider {
  score(query: string, texts: readonly string[], signal: AbortSignal): Promise<RerankingResult>;
}

/** TEI-compatible POST /rerank, including servers implementing the same normalized-score wire API. */
export function createTeiRerankingProvider(
  settings: { readonly baseUrl: string; readonly apiKey?: string },
  fetchImpl: typeof fetch = fetch,
): RerankingProvider {
  let end = settings.baseUrl.length;
  while (end > 0 && settings.baseUrl.charCodeAt(end - 1) === 47) {
    end--;
  }

  const endpoint = `${settings.baseUrl.slice(0, end)}/rerank`;

  return {
    async score(query, texts, signal) {
      if (signal.aborted) {
        return { ok: false };
      }

      if (texts.length === 0) {
        return { ok: true, scores: [] };
      }

      const allScores: number[] = [];
      for (let offset = 0; offset < texts.length; offset += 32) {
        const batch = texts.slice(offset, offset + 32);
        try {
          const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(settings.apiKey === undefined
                ? {}
                : { authorization: `Bearer ${settings.apiKey}` }),
            },
            body: JSON.stringify({ query, texts: batch, raw_scores: false }),
            signal,
            redirect: 'error',
          });
          if (!response.ok) {
            return { ok: false };
          }

          const body: unknown = await response.json();
          if (signal.aborted || !Array.isArray(body) || body.length !== batch.length) {
            return { ok: false };
          }

          const scores: number[] = [];
          const seen = new Set<number>();
          for (const row of body as unknown[]) {
            if (typeof row !== 'object' || row === null) {
              return { ok: false };
            }

            const { index, score } = row as Record<string, unknown>;
            if (
              typeof index !== 'number' ||
              !Number.isInteger(index) ||
              index < 0 ||
              index >= batch.length ||
              seen.has(index) ||
              typeof score !== 'number' ||
              !Number.isFinite(score) ||
              score < 0 ||
              score > 1
            ) {
              return { ok: false };
            }

            seen.add(index);
            scores[index] = score;
          }

          allScores.push(...scores);
        } catch {
          // Do not expose a server's response, query, document or credentials in failure messages.
          return { ok: false };
        }
      }

      return { ok: true, scores: allScores };
    },
  };
}
