import { describe, expect, it } from 'vitest';

import { providerLimitState } from './limit-state';
import type { TelemetryLimitsUsage, TelemetryLimitWindow, TelemetryReading } from './telemetry';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const SOON = '2026-12-24T14:00:00.000Z';
const LATER = '2026-12-28T00:00:00.000Z';
const PASSED = '2026-12-24T11:59:00.000Z';

const window = (
  used: string,
  resetsAt?: string,
  more: Partial<TelemetryLimitWindow> = {},
): TelemetryLimitWindow =>
  ({
    windowId: 'w',
    scope: 'account',
    unit: 'percent',
    used,
    windowSeconds: 18_000,
    ...(resetsAt ? { resetsAt } : {}),
    ...more,
  }) as TelemetryLimitWindow;
const group = (modelGroup: string, used: string, resetsAt?: string) =>
  window(used, resetsAt, { scope: 'model', modelGroup });

const reading = (
  windows: readonly TelemetryLimitWindow[],
  more: { freshness?: 'fresh' | 'stale'; staleAt?: string } = {},
) =>
  ({
    status: 'available',
    freshness: 'fresh',
    staleAt: '2026-12-24T12:04:00.000Z',
    ...more,
    value: { windows },
  }) as TelemetryReading<TelemetryLimitsUsage>;
const stale = { freshness: 'stale' } as const;

describe('providerLimitState', () => {
  it.each([
    ['no reading', undefined, { state: 'unknown' }],
    ['no window', reading([]), { state: 'unknown' }],
    ['a low use', reading([window('20', SOON)]), { state: 'ok' }],
    ['the share the picker rounds to 90%', reading([window('89.5')]), { state: 'near' }],
    ['just below it', reading([window('89.4')]), { state: 'ok' }],
    ['not quite 100%', reading([window('99.99', SOON)]), { state: 'near' }],
    ['100%', reading([window('100', SOON)]), { state: 'used-up', until: SOON }],
    ['100% without a reset time', reading([window('100')]), { state: 'used-up' }],
    ['a stale low use', reading([window('20', SOON)], stale), { state: 'unknown' }],
    ['a stale 100%', reading([window('100', SOON)], stale), { state: 'used-up', until: SOON }],
    ['a stale 100%, reset not known', reading([window('100')], stale), { state: 'unknown' }],
    ['a passed reset', reading([window('100', PASSED)]), { state: 'unknown' }],
    ['a passed stale time', reading([window('20')], { staleAt: PASSED }), { state: 'unknown' }],
  ])('%s', (_name, given, expected) => {
    expect(providerLimitState(given, NOW)).toEqual(expected);
  });

  it('is not authorized: nothing is said about the value', () => {
    expect(
      providerLimitState(
        {
          status: 'unavailable',
          freshness: 'unknown',
          refreshable: false,
          reason: 'NOT_AUTHORIZED',
        },
        NOW,
      ),
    ).toEqual({ state: 'unknown' });
  });

  it('is used up until the last used-up window of the account resets', () => {
    const windows = [window('100', SOON), window('100', LATER), window('10', LATER)];
    expect(providerLimitState(reading(windows), NOW)).toEqual({ state: 'used-up', until: LATER });
  });

  it('does not call an account free while one of its windows is unknown', () => {
    expect(providerLimitState(reading([window('10'), window('95', PASSED)]), NOW)).toEqual({
      state: 'unknown',
    });
  });

  it('judges the account, not a model group beside it', () => {
    expect(providerLimitState(reading([window('10'), group('A', '100', SOON)]), NOW)).toEqual({
      state: 'ok',
    });
  });

  it('with model groups only, is used up when every group is, until the first one resets', () => {
    expect(
      providerLimitState(reading([group('A', '100', LATER), group('B', '100', SOON)]), NOW),
    ).toEqual({ state: 'used-up', until: SOON });
    expect(
      providerLimitState(reading([group('A', '100', LATER), group('B', '10', SOON)]), NOW),
    ).toEqual({ state: 'unknown' });
  });
});
