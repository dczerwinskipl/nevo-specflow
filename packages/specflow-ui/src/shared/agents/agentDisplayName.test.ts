import { describe, expect, it } from 'vitest';
import { agentDisplayName } from './agentDisplayName';

describe('agentDisplayName', () => {
  it('names the tool and the model, then the effort when the choice has one', () => {
    const agent = { provider: 'claude', providerTitle: 'Claude Code', modelTitle: 'Opus 5.5' };
    expect(agentDisplayName(agent)).toBe('Claude Code · Opus 5.5');
    expect(agentDisplayName({ ...agent, effort: 'high' })).toBe('Claude Code · Opus 5.5 · high');
  });

  it('never shows an effort without its model (the provider default runs)', () => {
    expect(agentDisplayName({ provider: 'claude', effort: 'high' })).toBe('Claude');
  });

  it('does not repeat the provider when the model display name already includes it as a word', () => {
    expect(
      agentDisplayName({
        provider: 'claude',
        providerTitle: 'Claude',
        modelTitle: 'Claude Sonnet',
        effort: 'high',
      }),
    ).toBe('Claude Sonnet · high');
    expect(
      agentDisplayName({
        provider: 'codex',
        providerTitle: 'Codex',
        modelTitle: 'Codex Mini',
        effort: 'medium',
      }),
    ).toBe('Codex Mini · medium');
    expect(
      agentDisplayName({
        provider: 'codex',
        providerTitle: 'Codex',
        modelTitle: 'GPT-5.4',
        effort: 'high',
      }),
    ).toBe('Codex · GPT-5.4 · high');
    expect(
      agentDisplayName({
        provider: 'ai',
        providerTitle: 'Ai',
        modelTitle: 'Claude',
        effort: 'high',
      }),
    ).toBe('Ai · Claude · high');
  });
});
