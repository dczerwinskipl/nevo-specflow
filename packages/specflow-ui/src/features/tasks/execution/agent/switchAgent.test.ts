import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import { formatResetTime, type LimitsReading } from '../../../sessions';
import { exhaustedLimitOf, limitHint, ownLimitHold, stoppedLead } from './switchAgent';

const now = Date.parse('2026-12-15T12:00:00Z');
const limitEnd = (resetsAt?: string): AgentTurnEnd => ({
  cause: 'provider-limit',
  limit: { kind: 'usage', ...(resetsAt ? { resetsAt } : {}) },
});

function reading(...windows: Partial<TelemetryLimitWindow>[]): LimitsReading {
  return {
    status: 'available',
    freshness: 'fresh',
    refreshable: true,
    value: {
      windows: windows.map(
        (window, index) =>
          ({
            windowId: `w${index}`,
            scope: 'account',
            unit: 'percent',
            windowSeconds: 5 * 3600,
            ...window,
          }) as TelemetryLimitWindow,
      ),
    },
  };
}

describe('exhaustedLimitOf', () => {
  it('is the latest reset of the fully used account windows of a stop at a limit', () => {
    expect(
      exhaustedLimitOf(
        limitEnd(),
        reading(
          { used: '100', resetsAt: '2026-12-15T14:20:00Z' },
          { used: '100', windowSeconds: 7 * 24 * 3600, resetsAt: '2026-12-18T09:00:00Z' },
          { used: '40', resetsAt: '2026-12-20T09:00:00Z' },
        ),
        now,
      ),
    ).toEqual({ resetsAt: '2026-12-18T09:00:00Z' });
  });

  it('blocks nothing without a reading, a used-up window, or a stop at a limit', () => {
    expect(exhaustedLimitOf(limitEnd(), undefined, now)).toBeUndefined();
    expect(exhaustedLimitOf(limitEnd(), reading({ used: '99' }), now)).toBeUndefined();
    expect(
      exhaustedLimitOf({ cause: 'owner-stopped' }, reading({ used: '100' }), now),
    ).toBeUndefined();
  });
});

describe('ownLimitHold', () => {
  const until = '2026-12-15T14:20:00Z';
  const held = {
    kind: 'unavailable',
    reason: 'provider-not-ready',
    cause: 'provider-limit',
    until,
  } as const;

  it('is the hold of the limit the attempt itself stopped at, with its end when known', () => {
    expect(ownLimitHold(limitEnd(), held)).toEqual({ resetsAt: until });
    const { until: _until, ...unknownEnd } = held;
    expect(ownLimitHold(limitEnd(), unknownEnd)).toEqual({});
  });

  it('is nothing when the attempt stopped for another reason, or something else refuses', () => {
    expect(ownLimitHold({ cause: 'provider-error' }, held)).toBeUndefined();
    expect(ownLimitHold(limitEnd(), { ...held, cause: 'agent-unavailable' })).toBeUndefined();
    expect(ownLimitHold(limitEnd(), undefined)).toBeUndefined();
  });
});

describe('stoppedLead', () => {
  const available = { kind: 'available', work: 'none', count: 0, digest: 'd' } as never;
  const unavailable = { kind: 'unavailable', reason: 'turn-running' } as never;

  it('leads with Resume agent unless resuming is blocked, then with Switch agent… when it can run', () => {
    expect(stoppedLead({ resumeBlocked: false, interrupt: unavailable })).toBe('resume');
    expect(stoppedLead({ resumeBlocked: true, interrupt: available })).toBe('switch');
    expect(stoppedLead({ resumeBlocked: true, interrupt: unavailable })).toBeUndefined();
  });

  it('prefers Switch agent… after a refused resume only while it can run', () => {
    expect(stoppedLead({ resumeBlocked: false, preferSwitch: true, interrupt: available })).toBe(
      'switch',
    );
    expect(stoppedLead({ resumeBlocked: false, preferSwitch: true, interrupt: unavailable })).toBe(
      'resume',
    );
  });
});

describe('limitHint', () => {
  const t = ((key: string, values?: { limit?: string; time?: string }) =>
    key === 'switchAgent.limitHintAt'
      ? `${values?.limit} · ${values?.time}`
      : key) as unknown as TFunction;

  it('shows the reset recorded at the stop while it is ahead, else the live reading’s', () => {
    const live = { resetsAt: '2026-12-15T16:00:00Z' };
    expect(limitHint(t, limitEnd('2026-12-15T14:20:00Z'), live, 'en-GB', now)).toContain(
      formatResetTime('2026-12-15T14:20:00Z', 'en-GB', now),
    );
    expect(limitHint(t, limitEnd('2026-12-15T11:00:00Z'), live, 'en-GB', now)).toContain(
      formatResetTime(live.resetsAt, 'en-GB', now),
    );
    expect(limitHint(t, limitEnd(), {}, 'en-GB', now)).toBe('switchAgent.limitHint.usage');
  });
});
