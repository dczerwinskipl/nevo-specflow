import { describe, expect, it } from 'vitest';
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
    expect(state('codex').tone).toBe('attention');
    // Turned off on the host, and not in this catalogue at all.
    expect(state('antigravity')).toEqual({
      key: 'sessionStart.provider.status.turnedOff',
      tone: 'neutral',
    });
    expect(programs.name('antigravity')).toBe('Antigravity');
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
