import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import { DocsStatusSchema } from './semantic-status';

const status = {
  mode: 'hybrid',
  enabled: true,
  endpoint: { protocol: 'openai-compatible', baseUrl: 'http://x/v1', model: 'm' },
  reachability: { reachable: true, latencyMs: 1, dimensions: 2 },
  index: { state: 'missing' },
  activity: { state: 'idle' },
  failed: false,
};
const check = (relevanceFloor: unknown) =>
  Value.Check(DocsStatusSchema, { ...status, relevanceFloor });

describe('DocsStatus.relevanceFloor', () => {
  it('is optional', () => {
    expect(Value.Check(DocsStatusSchema, status)).toBe(true);
  });

  it.each([
    { source: 'configured', minSimilarity: 0 },
    { source: 'configured', minSimilarity: 0.3 },
    { source: 'default', minSimilarity: 0.4 },
    { source: 'none' },
  ])('accepts %j', (floor) => {
    expect(check(floor)).toBe(true);
  });

  it.each([
    { source: 'configured', minSimilarity: 1 },
    { source: 'default', minSimilarity: -0.1 },
    { source: 'configured' },
    { source: 'none', minSimilarity: 0.3 },
    { source: 'default', minSimilarity: 0.4, report: 'r' },
    { source: 'other' },
  ])('rejects %j', (floor) => {
    expect(check(floor)).toBe(false);
  });
});
