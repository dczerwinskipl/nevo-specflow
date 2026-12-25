import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import {
  claudeDescriptor,
  codexNotFound,
} from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { fullSettings, repositorySettings } from '../settings.stories-support';
import { agentModels, agentPrograms, modelHasNoEfforts, startMode } from './agentPrograms';

const [claude] = repositorySettings.agents;

describe('the agents of Settings', () => {
  it('says what the catalogue says, and before the catalogue what the settings do', () => {
    const programs = agentPrograms(
      fullSettings.agents,
      [claudeDescriptor, codexNotFound()],
      'ready',
      () => undefined,
    );
    const state = (id: string) => {
      const { text, tone } = programs.state(id);

      return { key: text.key, tone };
    };

    expect(state('claude')).toEqual({ key: 'settings.agents.state.ready', tone: 'success' });
    expect(state('codex').tone).toBe('error');
    // Turned off on the host, and not in this catalogue at all.
    expect(state('antigravity')).toEqual({
      key: 'sessionStart.provider.status.turnedOff',
      tone: 'neutral',
    });
    expect(programs.name('antigravity')).toBe('Antigravity');
  });

  it('is an error only for an agent somebody turned on', () => {
    const tone = (source: 'default' | 'project') =>
      agentPrograms(
        [{ ...claude!, enabled: { value: true, source } }],
        [{ ...claudeDescriptor, readiness: 'authenticationRequired' }],
        'ready',
        () => undefined,
      ).state('claude').tone;

    expect(tone('project')).toBe('error');
    expect(tone('default')).toBe('warning');
  });

  it('is not ready while its own limit holds it, and says until when if that is known', () => {
    const state = (startHeld: ProviderDescriptor['startHeld']) => {
      const { text, ...rest } = agentPrograms(
        [claude!],
        [{ ...claudeDescriptor, startHeld }],
        'ready',
        () => undefined,
      ).state('claude');

      return { key: text.key, ...rest };
    };

    expect(state({ cause: 'provider-limit', until: '2099-01-01T10:00:00Z' })).toEqual({
      key: 'create.provider.limitReached',
      tone: 'held',
      until: '2099-01-01T10:00:00Z',
    });
    // Without the permission to view limits only that it is unavailable.
    expect(state({})).toEqual({ key: 'create.provider.unavailableNow', tone: 'held' });
  });

  it('never calls an agent unavailable while nobody has checked it', () => {
    for (const status of ['pending', 'failed', 'sessions-off'] as const) {
      const programs = agentPrograms([claude!], undefined, status, () => undefined);
      expect(programs.state('claude').tone).toBe('neutral');
    }
  });

  it('marks the model the program takes by itself and the ones outside the start mode', () => {
    const models = agentModels(claudeDescriptor, startMode(claude!, claudeDescriptor));

    expect(models.map(({ id }) => id)).not.toContain('default');
    expect(models.filter(({ isDefault }) => isDefault).map(({ id }) => id)).toEqual(['opus']);
    expect(models.filter((model) => !model.runsInStartMode).map(({ title }) => title)).toEqual([
      'Haiku 4.5',
    ]);
  });

  it('knows a model without effort only from the catalogue', () => {
    const noEfforts = (model: string) => modelHasNoEfforts([claudeDescriptor], 'claude', model);

    expect(noEfforts('claude-haiku-4-5-20251001')).toBe(true);
    expect(noEfforts('claude-opus-5-5')).toBe(false);
    expect(noEfforts('claude-unknown')).toBe(false);
  });
});
