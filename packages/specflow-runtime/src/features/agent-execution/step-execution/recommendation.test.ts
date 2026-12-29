import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { describe, expect, it } from 'vitest';

import type { RequestAuthorization } from '../../auth';
import { canViewLimits } from '../../sessions';
import { ascendingEfforts, chooseDefault, readProviderLimits } from './recommendation';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const RESETS = '2026-12-24T17:00:00.000Z';
const STOPPED = '2026-12-24T11:00:00.000Z';
type Limits = ProviderLimits['items'][number]['limits'];

const reading = (used: string, observedAt: string, freshness: 'fresh' | 'stale' = 'fresh') =>
  ({
    status: 'available',
    freshness,
    observedAt,
    staleAt: new Date(Date.parse(observedAt) + 300_000).toISOString(),
    refreshable: false,
    value: {
      windows: [
        {
          windowId: 'five-hour',
          scope: 'account',
          unit: 'percent',
          used,
          windowSeconds: 18_000,
          resetsAt: RESETS,
        },
      ],
    },
  }) as Limits;

const limitsOf = (limits?: Limits, visible = true) =>
  readProviderLimits(
    {
      telemetry: {
        providerLimits: () => Promise.resolve(limits ? [{ providerId: 'p', limits }] : []),
      },
      limitStops: () => Promise.resolve([{ providerId: 'p', at: STOPPED, resetsAt: RESETS }]),
    },
    { now: NOW, visible },
  );

describe('what the Runtime knows of a provider for the default of a start', () => {
  it('names the stop the Sessions refuse by beside the limits', async () => {
    const blocked = { blocked: { until: RESETS } };
    expect((await limitsOf())('p')).toEqual({ limit: { state: 'unknown' }, ...blocked });
    expect((await limitsOf(reading('50', '2026-12-24T11:58:00.000Z')))('p')).toEqual({
      limit: { state: 'ok' },
      ...blocked,
    });
  });

  it('tells a caller who may not see limits only that the provider is unavailable', async () => {
    const limits = await limitsOf(reading('100', '2026-12-24T11:58:00.000Z'), false);

    expect(limits('p')).toEqual({ limit: { state: 'unknown' } });
    expect(limits.stopped).toEqual([]);
    expect([...limits.unexplained]).toEqual(['p']);
  });

  it('does not know whether an agent the owner allowed works beyond its used up plan', async () => {
    const of = async (used: string) =>
      (
        await readProviderLimits(
          {
            telemetry: {
              providerLimits: () =>
                Promise.resolve([
                  {
                    providerId: 'p',
                    limits: reading(used, '2026-12-24T11:58:00.000Z'),
                    allowed: { at: STOPPED, until: RESETS },
                  },
                ]),
            },
            limitStops: () => Promise.resolve([]),
          },
          { now: NOW, visible: true },
        )
      )('p');

    expect(await of('100')).toEqual({ limit: { state: 'unknown' } });
    expect(await of('95')).toEqual({ limit: { state: 'near' } });
  });

  it('knows no limits when they cannot be read', async () => {
    const failing = () => Promise.reject(new Error('busy'));
    const read = await readProviderLimits(
      { telemetry: { providerLimits: failing }, limitStops: failing },
      { now: NOW, visible: true },
    );

    expect(read('p')).toEqual({ limit: { state: 'unknown' } });
  });

  it('shows limits only to a caller who may see them in the Specification', () => {
    const authz = {
      can: ({ scope }: { scope: { specId?: string } }) => scope.specId === 'mine',
    } as unknown as RequestAuthorization;

    expect(canViewLimits(authz, 'project', 'mine')).toBe(true);
    expect(canViewLimits(authz, 'project', 'other')).toBe(false);
    expect(canViewLimits(undefined, 'project', 'mine')).toBe(false);
  });

  it('orders the efforts it knows, lowest first, and leaves out the others', () => {
    expect(ascendingEfforts(['low', 'medium', 'max'])).toEqual(['low', 'medium', 'max']);
    expect(ascendingEfforts(['high', 'low'])).toEqual(['low', 'high']);
    expect(ascendingEfforts(['low', 'extreme', 'high'])).toEqual(['low', 'high']);
    expect(ascendingEfforts(['extreme'])).toEqual([]);
  });

  it.each([
    ['medium', 'high'],
    ['high', 'xhigh'],
    ['ultra', 'ultra'],
  ])(
    'raises the effort of repeated work also in a list with an unknown one: %s',
    async (effort, raised) => {
      const agent = { provider: 'codex', model: 'gpt-6.3-astra' };
      const { launch } = await chooseDefault(
        {
          archetype: 'a',
          launches: [{ archetype: 'a', ...agent, effort: 'medium' }],
          authors: [],
          stepSessions: [],
          repeated: { previous: { ...agent, effort } },
        },
        [],
        {
          factsOf: () => ({ ready: true }),
          // The model list of the Codex service for client 0.180.0 (its first entry).
          describe: () => ({
            models: [
              {
                modelId: agent.model,
                title: 'GPT-6.3-Astra',
                efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
              },
            ],
          }),
          limitsOf: Object.assign(() => ({ limit: { state: 'ok' as const } }), {
            stopped: [],
            unexplained: new Set<string>(),
          }),
        },
        () => Promise.resolve(false),
      );

      expect(launch?.effort).toBe(raised);
    },
  );

  it.each([
    // Nobody waits for an agent that is not installed: the author's one is the default, unmarked.
    ['EXECUTABLE_NOT_FOUND', { state: 'default' }],
    ['AUTHENTICATION_REQUIRED', { state: 'none', cause: 'none-suitable' }],
  ] as const)('weighs the only other agent by why it is not ready: %s', async (reasonCode, is) => {
    const { recommendation } = await chooseDefault(
      {
        archetype: 'a',
        launches: ['author', 'other'].map((provider) => ({
          archetype: 'a',
          provider,
          model: 'm',
        })),
        authors: ['author'],
        stepSessions: [],
      },
      [],
      {
        factsOf: (provider) => ({ ready: provider === 'author' }),
        describe: (provider) => ({
          models: [],
          ...(provider === 'other' ? { reasonCode } : {}),
        }),
        limitsOf: Object.assign(() => ({ limit: { state: 'ok' as const } }), {
          stopped: [],
          unexplained: new Set<string>(),
        }),
      },
      () => Promise.resolve(false),
    );

    expect(recommendation).toMatchObject(is);
  });
});
