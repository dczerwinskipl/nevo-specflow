import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { EmbeddingsSettings } from './embeddings-settings';
import { BUILT_IN_RELEVANCE_FLOORS, effectiveRelevanceFloor } from './relevance-floor';

const table = [
  { model: 'm', queryInstruction: 'Instruct: x\nQuery: ', minSimilarity: 0.4, report: 'r.json' },
];
const settings = (extra: Partial<EmbeddingsSettings> = {}): EmbeddingsSettings => ({
  protocol: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:1/v1',
  model: 'm',
  queryInstruction: 'Instruct: x\nQuery: ',
  ...extra,
});

describe('effectiveRelevanceFloor', () => {
  it('uses the configured value, including 0, over the table', () => {
    expect(effectiveRelevanceFloor(settings({ minSimilarity: 0.3 }), table)).toEqual({
      source: 'configured',
      minSimilarity: 0.3,
    });
    expect(effectiveRelevanceFloor(settings({ minSimilarity: 0 }), table)).toEqual({
      source: 'configured',
      minSimilarity: 0,
    });
  });

  it('uses the table for the exact model and instruction pair', () => {
    expect(effectiveRelevanceFloor(settings(), table)).toEqual({
      source: 'default',
      minSimilarity: 0.4,
    });
  });

  it('ignores other keys', () => {
    expect(
      effectiveRelevanceFloor(settings({ baseUrl: 'http://other/v1', dimensions: 8 }), table),
    ).toMatchObject({ source: 'default' });
  });

  it.each([
    ['another model', settings({ model: 'other' })],
    ['no instruction', (({ queryInstruction: _omit, ...rest }) => rest)(settings())],
    ['a trailing space', settings({ queryInstruction: 'Instruct: x\nQuery:  ' })],
    ['a leading space', settings({ queryInstruction: ' Instruct: x\nQuery: ' })],
    ['one character changed', settings({ queryInstruction: 'Instruct: y\nQuery: ' })],
  ])('is none for %s', (_name, input) => {
    expect(effectiveRelevanceFloor(input, table)).toEqual({ source: 'none' });
  });

  it('is none with an empty table', () => {
    expect(effectiveRelevanceFloor(settings(), [])).toEqual({ source: 'none' });
  });
});

describe('BUILT_IN_RELEVANCE_FLOORS', () => {
  it('holds valid, unique entries with an existing report', () => {
    const pairs = BUILT_IN_RELEVANCE_FLOORS.map((e) =>
      JSON.stringify([e.model, e.queryInstruction]),
    );
    expect(new Set(pairs).size).toBe(pairs.length);
    for (const entry of BUILT_IN_RELEVANCE_FLOORS) {
      expect(entry.minSimilarity).toBeGreaterThanOrEqual(0);
      expect(entry.minSimilarity).toBeLessThan(1);
      expect(existsSync(join(__dirname, '..', '..', '..', '..', entry.report))).toBe(true);
    }
  });
});
