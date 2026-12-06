import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { providersForCreateWorkspace } from './useCreateAgents';

function provider(
  overrides: Partial<ProviderDescriptor> & { sessionWorkspaces?: boolean } = {},
): ProviderDescriptor {
  const { sessionWorkspaces, ...rest } = overrides;

  return {
    providerId: 'codex',
    title: 'Codex',
    readiness: 'ready',
    capabilities: {
      questions: true,
      permissions: true,
      cancel: true,
      resume: true,
      modelOverride: true,
      effortOverride: true,
      ...(sessionWorkspaces !== undefined ? { sessionWorkspaces } : {}),
    },
    models: [{ modelId: 'default', title: 'Default', efforts: [] }],
    modes: ['workspace-write'],
    ...rest,
  };
}

describe('providersForCreateWorkspace', () => {
  it('keeps checkout-bound providers ready when creating in the primary checkout', () => {
    const items = [
      provider({ providerId: 'claude', sessionWorkspaces: true }),
      provider({ providerId: 'checkout-only', sessionWorkspaces: false }),
    ];

    const result = providersForCreateWorkspace(items, false);
    expect(result.map((item) => [item.providerId, item.readiness, item.reasonCode])).toEqual([
      ['claude', 'ready', undefined],
      ['checkout-only', 'ready', undefined],
    ]);
  });

  it('marks checkout-bound providers unavailable for a separate worktree while preserving other providers and reasons', () => {
    const items = [
      provider({ providerId: 'claude', sessionWorkspaces: true }),
      provider({ providerId: 'checkout-only', sessionWorkspaces: false }),
      provider({
        providerId: 'checkout-only-missing',
        sessionWorkspaces: false,
        readiness: 'unavailable',
        reasonCode: 'EXECUTABLE_NOT_FOUND',
        reason: 'Not found.',
      }),
    ];

    const result = providersForCreateWorkspace(items, true);
    expect(result[0]).toMatchObject({ providerId: 'claude', readiness: 'ready' });
    expect(result[1]).toMatchObject({
      providerId: 'checkout-only',
      readiness: 'unavailable',
      reasonCode: 'SPECIFICATION_WORKTREE_UNSUPPORTED',
    });
    expect(result[2]).toMatchObject({
      providerId: 'checkout-only-missing',
      readiness: 'unavailable',
      reasonCode: 'EXECUTABLE_NOT_FOUND',
    });
  });
});
