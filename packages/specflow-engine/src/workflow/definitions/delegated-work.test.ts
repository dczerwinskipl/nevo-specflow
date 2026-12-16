import { describe, expect, it } from 'vitest';

import { delegatedWorkOf } from './delegated-work';

describe('delegatedWorkOf', () => {
  it('applies an explicit choice only when the definition delegates it', () => {
    expect(delegatedWorkOf(['set-aside', 'discard'], 'discard')).toBe('discard');
    expect(delegatedWorkOf(['commit'], 'set-aside')).toBeUndefined();
    expect(delegatedWorkOf(undefined, 'commit')).toBeUndefined();
  });

  it('without a choice applies the only delegated commit or set-aside, never discard', () => {
    expect(delegatedWorkOf(['set-aside', 'discard'], undefined)).toBe('set-aside');
    expect(delegatedWorkOf(['commit'], undefined)).toBe('commit');
    expect(delegatedWorkOf(['discard'], undefined)).toBeUndefined();
    expect(delegatedWorkOf(['commit', 'set-aside'], undefined)).toBeUndefined();
  });
});
