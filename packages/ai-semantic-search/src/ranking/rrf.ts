import { compareScored, type Scored } from '../compare';

/** Reciprocal rank fusion constant (the value from Cormack et al., widely used as the default). */
export const RRF_K = 60;

export interface WeightedRanking {
  readonly ids: readonly string[];
  readonly weight: number;
}

/**
 * Fuses ranked id lists: each id scores the sum of `1 / (RRF_K + rank)` over the lists it appears in
 * (rank is 1-based). Ordered by fused score then id.
 */
export function reciprocalRankFusion(lists: readonly (readonly string[])[]): Scored[] {
  return weightedReciprocalRankFusion(lists.map((ids) => ({ ids, weight: 1 })));
}

/**
 * Weighted reciprocal rank fusion: each id scores the sum of `weight / (RRF_K + rank)` over the
 * lists it appears in (rank is 1-based). Duplicate ids within a single list are ignored after their
 * first (best) occurrence. Ordered by fused score then id.
 */
export function weightedReciprocalRankFusion(lists: readonly WeightedRanking[]): Scored[] {
  const scores = new Map<string, number>();
  for (const { ids, weight } of lists) {
    if (weight <= 0) {
      continue;
    }

    const seen = new Set<string>();
    let rank = 0;
    for (const id of ids) {
      if (seen.has(id)) {
        continue;
      }

      seen.add(id);
      rank += 1;
      scores.set(id, (scores.get(id) ?? 0) + weight / (RRF_K + rank));
    }
  }

  return [...scores].map(([id, score]) => ({ id, score })).sort(compareScored);
}
