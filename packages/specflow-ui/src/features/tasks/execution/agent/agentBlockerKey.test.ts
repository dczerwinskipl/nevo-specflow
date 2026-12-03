import { describe, expect, it } from 'vitest';
import { blockerKeyOf } from './agentBlockerKey';

describe('blockerKeyOf', () => {
  it('maps each reason the UI has its own words for to its blocker', () => {
    expect(blockerKeyOf({ kind: 'unavailable', reason: 'profile-missing' })).toBe('profileMissing');
    expect(blockerKeyOf({ kind: 'unavailable', reason: 'agent-limit' })).toBe('agentLimit');
    expect(
      blockerKeyOf({ kind: 'unavailable', reason: 'provider-not-ready', checking: true }),
    ).toBe('providerChecking');
    expect(blockerKeyOf({ kind: 'unavailable', reason: 'dirty-baseline' })).toBe('dirty');
  });
});
