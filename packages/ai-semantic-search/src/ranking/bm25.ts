import { compareScored, type Scored } from '../compare';
import { filterLexicalQueryTerms } from './query-terms';
import { tokenize } from './tokenize';

/** Okapi BM25 / BM25F parameters (the common defaults). */
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;
/** Short prefixes are too ambiguous; long expansions must not enumerate the whole vocabulary. */
export const PREFIX_MIN_LENGTH = 4;
export const PREFIX_MAX_EXPANSIONS = 32;

export interface Bm25Field {
  readonly text: string;
  readonly weight: number;
}

export interface Bm25SearchOptions {
  /** Expand an unknown single-word query; sentences retain exact lexical matching. */
  readonly prefixes?: boolean;
  /** Strip conversational question frames and pure function words from multi-word queries. */
  readonly filterQueryTerms?: boolean;
  readonly accept?: (id: string) => boolean;
}

export interface Bm25Document {
  readonly id: string;
  /** Single-field text (weight 1). Ignored when `fields` is provided. */
  readonly text?: string;
  /** Multi-field BM25F input with per-field weights and independent length normalization. */
  readonly fields?: readonly Bm25Field[];
}

export interface Bm25Index {
  /** Documents with a positive score, ordered by score then id. */
  search(query: string, options?: Bm25SearchOptions): Scored[];
}

interface IndexedField {
  readonly frequencies: Map<string, number>;
  readonly length: number;
  readonly weight: number;
}

/** Builds an in-memory BM25 / BM25F index; document ids must be unique. */
export function createBm25Index(documents: readonly Bm25Document[]): Bm25Index {
  const indexedDocs: IndexedField[][] = [];
  const documentFrequency = new Map<string, number>();
  const seen = new Set<string>();
  const fieldLengthSums: number[] = [];
  const fieldNonEmptyCounts: number[] = [];

  for (const document of documents) {
    if (seen.has(document.id)) {
      throw new Error(`Duplicate BM25 document id: ${document.id}`);
    }

    seen.add(document.id);

    const rawFields: readonly Bm25Field[] = document.fields ?? [
      { text: document.text ?? '', weight: 1 },
    ];
    const docTerms = new Set<string>();
    const docFields: IndexedField[] = [];

    rawFields.forEach((field, fieldIndex) => {
      const tokens = tokenize(field.text);
      const frequencies = new Map<string, number>();
      for (const token of tokens) {
        frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
        docTerms.add(token);
      }

      if (tokens.length > 0) {
        fieldLengthSums[fieldIndex] = (fieldLengthSums[fieldIndex] ?? 0) + tokens.length;
        fieldNonEmptyCounts[fieldIndex] = (fieldNonEmptyCounts[fieldIndex] ?? 0) + 1;
      }

      docFields.push({ frequencies, length: tokens.length, weight: field.weight });
    });

    for (const term of docTerms) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }

    indexedDocs.push(docFields);
  }

  const count = documents.length;
  const averageFieldLengths = fieldLengthSums.map((sum, index) => {
    const nonEmpty = fieldNonEmptyCounts[index] ?? 0;

    return nonEmpty === 0 ? 0 : sum / nonEmpty;
  });
  const hasAnyContent = averageFieldLengths.some((avg) => avg > 0);

  return {
    search(query, options = {}) {
      const rawTokens = tokenize(query);
      const queryTokens = options.filterQueryTerms ? filterLexicalQueryTerms(rawTokens) : rawTokens;
      const terms = [...new Set(queryTokens)];
      const results: Scored[] = [];
      if (terms.length === 0 || !hasAnyContent) {
        return results;
      }

      const accepted = documents.map((document) => !options.accept || options.accept(document.id));
      const prefixes =
        options.prefixes && rawTokens.length === 1 && [...terms[0]!].length >= PREFIX_MIN_LENGTH;
      const vocabulary = new Set<string>();
      if (prefixes) {
        indexedDocs.forEach((docFields, index) => {
          if (accepted[index]) {
            for (const field of docFields) {
              field.frequencies.forEach((_, term) => vocabulary.add(term));
            }
          }
        });
      }

      // Exact terms retain their original ranking. Expand only an otherwise unknown word,
      // using visible documents only: excluded units cannot consume the expansion bound.
      const alternatives = terms.map((term) => {
        if (!prefixes || [...term].length < PREFIX_MIN_LENGTH || vocabulary.has(term)) {
          return [term];
        }

        const matches: string[] = [];
        for (const candidate of vocabulary) {
          if (candidate.startsWith(term)) {
            matches.push(candidate);
            if (matches.length > PREFIX_MAX_EXPANSIONS) {
              return [term];
            }
          }
        }

        return matches.length > 0 ? matches : [term];
      });
      const idf = new Map<string, number>();
      for (const term of alternatives.flat()) {
        const containing = documentFrequency.get(term) ?? 0;
        idf.set(term, Math.log(1 + (count - containing + 0.5) / (containing + 0.5)));
      }

      documents.forEach((document, index) => {
        if (!accepted[index]) {
          return;
        }

        const docFields = indexedDocs[index]!;
        let score = 0;
        for (const choices of alternatives) {
          let best = 0;
          for (const term of choices) {
            let weightedTf = 0;
            for (let fieldIndex = 0; fieldIndex < docFields.length; fieldIndex += 1) {
              const field = docFields[fieldIndex]!;
              const avgLength = averageFieldLengths[fieldIndex] ?? 0;
              if (avgLength <= 0 || field.weight <= 0) {
                continue;
              }

              const frequency = field.frequencies.get(term);
              if (frequency !== undefined) {
                const lengthNorm = 1 - BM25_B + (BM25_B * field.length) / avgLength;
                weightedTf += (field.weight * frequency) / lengthNorm;
              }
            }

            if (weightedTf > 0) {
              best = Math.max(
                best,
                (idf.get(term)! * weightedTf * (BM25_K1 + 1)) / (weightedTf + BM25_K1),
              );
            }
          }

          // One incomplete query word is one contribution, even when a document contains many
          // completions. Repeated variants must not inflate its score.
          score += best;
        }

        if (score > 0) {
          results.push({ id: document.id, score });
        }
      });

      return results.sort(compareScored);
    },
  };
}
