import { describe, expect, it } from 'vitest';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { withDefaultOf } from './startDefault';
import { claude, codex } from './startRecommendation.stories-support';

describe('withDefaultOf', () => {
  it('keeps no fact of the check that the refused start left out', () => {
    const checked: AgentOption = {
      kind: 'available',
      launch: codex,
      recommendation: {
        state: 'recommended',
        excluded: [{ provider: 'claude', reason: 'provider-limit' }],
      },
      stoppedProviders: [{ provider: 'claude' }],
      roleAgents: [codex, claude],
    };
    const refused: AgentOption = {
      kind: 'unavailable',
      reason: 'recommendation-changed',
      launch: claude,
      recommendation: { state: 'recommended', excluded: [] },
    };

    expect(withDefaultOf(checked, refused)).toEqual({
      kind: 'available',
      launch: claude,
      recommendation: { state: 'recommended', excluded: [] },
    });
  });

  it('keeps the agent of the check when the refusal names none', () => {
    expect(
      withDefaultOf(
        { kind: 'available', launch: codex },
        { kind: 'unavailable', reason: 'provider-not-ready' },
      ).launch,
    ).toEqual(codex);
  });
});
