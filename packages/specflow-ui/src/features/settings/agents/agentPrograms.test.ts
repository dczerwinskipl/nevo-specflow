import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor, ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { providerLimitsScenario } from '../../sessions/limits/providerLimits.stories-support';
import {
  claudeDescriptor,
  codexNotFound,
} from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { fullSettings, repositorySettings } from '../settings.stories-support';
import {
  agentModels,
  agentPrograms,
  modelHasNoEfforts,
  roleMode,
  startMode,
  type AgentPrograms,
} from './agentPrograms';

const [claude] = repositorySettings.agents;

const programsOf = (
  agents: Parameters<typeof agentPrograms>[0]['agents'],
  providers: AgentPrograms['providers'],
  read: Partial<Pick<AgentPrograms, 'status' | 'limits'>> = {},
) =>
  agentPrograms({
    agents,
    providers,
    status: 'ready',
    limits: { status: 'no-source' },
    now: Date.now(),
    retry: () => undefined,
    ...read,
  });

const readingsOf = ({ items }: ProviderLimits): AgentPrograms['limits'] => ({
  status: 'ready',
  readings: new Map(items.map(({ providerId, limits }) => [providerId, limits])),
});

describe('the agents of Settings', () => {
  it('says what the catalogue says, and before the catalogue what the settings do', () => {
    const programs = programsOf(fullSettings.agents, [claudeDescriptor, codexNotFound()]);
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
      programsOf(
        [{ ...claude!, enabled: { value: true, source } }],
        [{ ...claudeDescriptor, readiness: 'authenticationRequired' }],
      ).state('claude').tone;

    expect(tone('project')).toBe('error');
    expect(tone('default')).toBe('warning');
  });

  it('is not ready while its own limit holds it, and says until when if that is known', () => {
    const state = (startHeld: ProviderDescriptor['startHeld']) => {
      const { text, ...rest } = programsOf([claude!], [{ ...claudeDescriptor, startHeld }]).state(
        'claude',
      );

      return { key: text.key, ...rest };
    };

    expect(state({ cause: 'provider-limit', until: '2099-01-01T10:00:00Z' })).toEqual({
      key: 'create.provider.limitReached',
      tone: 'attention',
      until: '2099-01-01T10:00:00Z',
    });
    // Without the permission to view limits only that it is unavailable.
    expect(state({})).toEqual({ key: 'create.provider.unavailableNow', tone: 'attention' });
  });

  it('is not called ready with a used-up limit, though it can be started', () => {
    const state = (limits: AgentPrograms['limits']) =>
      programsOf([claude!], [claudeDescriptor], { limits }).state('claude');

    const usedUp = state(readingsOf(providerLimitsScenario('claudeAtLimit')));
    expect(usedUp).toMatchObject({
      text: { key: 'create.provider.limitUsedUp' },
      tone: 'attention',
    });
    expect(Date.parse(usedUp.until!)).toBeGreaterThan(Date.now());
    // Below 100 % it is ready, and so it is for a reader who may not see the limits.
    expect(state(readingsOf(providerLimitsScenario('typical'))).tone).toBe('success');
    expect(state(readingsOf(providerLimitsScenario('hidden'))).tone).toBe('success');
    expect(state({ status: 'denied' }).tone).toBe('success');
    // While the limits are read, or when that failed, nobody knows that it is ready.
    expect(state({ status: 'pending' })).toMatchObject({
      text: { key: 'settings.agents.state.checking' },
      tone: 'neutral',
    });
    expect(state({ status: 'initial-error', retry: () => undefined })).toMatchObject({
      text: { key: 'settings.agents.limits.failed' },
      tone: 'neutral',
    });
  });

  it('gives a role the mode its model starts in, and none that nobody knows', () => {
    const inAuto = { ...claude!, defaultModeId: { value: 'auto', source: 'project' } as const };
    const mode = (model?: string) => roleMode(model, inAuto, claudeDescriptor)?.title;

    expect(mode()).toBe('Auto');
    expect(mode('claude-opus-5-5')).toBe('Auto');
    // Haiku 4.5 does not run in Auto.
    expect(mode('claude-haiku-4-5-20251001')).toBe('Accept edits');
    expect(roleMode(undefined, claude, undefined)).toBeUndefined();
    const off = { ...claude!, enabled: { value: false, source: 'local' } as const };
    expect(roleMode(undefined, off, claudeDescriptor)).toBeUndefined();
  });

  it('never calls an agent unavailable while nobody has checked it', () => {
    for (const status of ['pending', 'failed', 'sessions-off'] as const) {
      const programs = programsOf([claude!], undefined, { status });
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
