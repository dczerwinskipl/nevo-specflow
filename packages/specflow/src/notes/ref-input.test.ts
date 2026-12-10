import { describe, expect, it } from 'vitest';

import { parseRef } from './ref-input';

describe('notes add --ref', () => {
  it.each([
    ['src/a.ts', { path: 'src/a.ts' }],
    ['src/a.ts:3', { path: 'src/a.ts', line: 3 }],
    ['src/a.ts:3-9', { path: 'src/a.ts', line: 3, endLine: 9 }],
  ])('reads %s', (value, ref) => {
    expect(parseRef(value)).toEqual(ref);
  });

  it('refuses a line without a path', () => {
    expect(() => parseRef(':3')).toThrow(/path/);
  });
});
