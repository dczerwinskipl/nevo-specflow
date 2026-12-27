import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { agentUnavailableWhy, blockerKeyOf } from './agentBlockerKey';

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

describe('agentUnavailableWhy', () => {
  it.each([
    ['rebase', 'Trwa rebase'],
    [undefined, 'Trwa operacja Git'],
  ] as const)('names the unfinished Git operation (%s)', (kind, says) => {
    const { t } = createSpecFlowI18n('pl');
    const option = {
      kind: 'unavailable',
      reason: 'git-operation-in-progress',
      ...(kind ? { gitOperation: { kind, startedBy: 'git' as const } } : {}),
    } as const;

    expect(agentUnavailableWhy(option, t, 'Review', 'pl')).toBe(says);
  });

  it('says the limit that stopped the agent, or all of them, with its reset', () => {
    const { t } = createSpecFlowI18n('en');
    const why = (provider: string) =>
      agentUnavailableWhy(
        {
          kind: 'unavailable',
          reason: 'provider-not-ready',
          cause: 'provider-limit',
          until: new Date(Date.now() + 60_000).toISOString(),
          launch: { archetype: 'reviewer', provider, model: '' },
        },
        t,
        'Review',
        'en',
      );

    expect(why('codex')).toMatch(
      /^This agent reached its usage limit, so it cannot start until the limit resets\. Limit resets /,
    );
    expect(why('')).toMatch(/^No agent can start now\. Limit resets /);
  });
});
