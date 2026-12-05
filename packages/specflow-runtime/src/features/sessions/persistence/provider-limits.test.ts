import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import { createProviderLimits } from './provider-limits';
import { initializeSessionSchema } from './schema';
import type { Row } from './encoding';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close();
  }
});

function fixture() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  const get = (sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args) as Row | undefined;
  initializeSessionSchema(db, get);
  let time = '2026-10-31T12:00:10.000Z';

  return {
    limits: createProviderLimits({
      get,
      all: (sql, ...args) => db.prepare(sql).all(...args),
      run: (sql, ...args) => db.prepare(sql).run(...args),
      now: () => time,
    }),
    setTime: (next: string) => {
      time = next;
    },
  };
}

const window = (windowId: string, used: string): TelemetryLimitWindow => ({
  windowId,
  scope: 'account',
  unit: 'percent',
  used,
});
const used = (reading: ReturnType<ReturnType<typeof fixture>['limits']['read']>) =>
  Object.fromEntries((reading?.value?.windows ?? []).map((item) => [item.windowId, item.used]));

describe('shared provider account limits', () => {
  it('ignores a late older reading of a window and keeps each window its own time', () => {
    const { limits } = fixture();
    expect(
      limits.observe('claude', 'a', [window('five', '20')], '2026-10-31T12:00:05.000Z', false),
    ).toBe(true);
    expect(
      limits.observe('claude', 'a', [window('five', '10')], '2026-10-31T12:00:01.000Z', false),
    ).toBe(false);
    expect(
      limits.observe('claude', 'a', [window('week', '3')], '2026-10-31T12:00:02.000Z', false),
    ).toBe(true);
    // The same reading again changes nothing.
    expect(
      limits.observe('claude', 'a', [window('week', '3')], '2026-10-31T12:00:02.000Z', false),
    ).toBe(false);
    const reading = limits.read('claude', 'a');
    expect(used(reading)).toEqual({ five: '20', week: '3' });
    expect(reading).toMatchObject({
      observedAt: '2026-10-31T12:00:02.000Z',
      staleAt: '2026-10-31T12:05:02.000Z',
      latestAt: '2026-10-31T12:00:05.000Z',
      freshness: 'fresh',
    });
  });

  it('drops older windows a full snapshot no longer reports, never newer ones', () => {
    const { limits } = fixture();
    limits.observe('codex', 'a', [window('old', '1')], '2026-10-31T12:00:01.000Z', false);
    limits.observe('codex', 'a', [window('newer', '2')], '2026-10-31T12:00:09.000Z', false);
    limits.observe('codex', 'a', [window('kept', '3')], '2026-10-31T12:00:05.000Z', true);
    expect(used(limits.read('codex', 'a'))).toEqual({ kept: '3', newer: '2' });
  });

  it('never resurrects a window a later full snapshot dropped, nor renews one from before it', () => {
    const { limits } = fixture();
    limits.observe('codex', 'a', [window('gone', '80')], '2026-10-31T12:00:01.000Z', false);
    limits.observe('codex', 'a', [window('kept', '10')], '2026-10-31T12:00:10.000Z', true);
    expect(used(limits.read('codex', 'a'))).toEqual({ kept: '10' });
    // Observed before the snapshot, delivered after it: superseded, whatever the window.
    expect(
      limits.observe('codex', 'a', [window('gone', '85')], '2026-10-31T12:00:05.000Z', false),
    ).toBe(false);
    expect(
      limits.observe('codex', 'a', [window('kept', '5')], '2026-10-31T12:00:05.000Z', false),
    ).toBe(false);
    expect(used(limits.read('codex', 'a'))).toEqual({ kept: '10' });
    // A later observation of the dropped window is new state again.
    limits.observe('codex', 'a', [window('gone', '90')], '2026-10-31T12:00:11.000Z', false);
    expect(used(limits.read('codex', 'a'))).toEqual({ gone: '90', kept: '10' });
  });

  it('keeps at most 16 windows per account by dropping the least recently observed', () => {
    const { limits } = fixture();
    for (let index = 0; index < 16; index++) {
      limits.observe(
        'claude',
        'a',
        [window('w' + String(index).padStart(2, '0'), '1')],
        `2026-10-31T12:00:${String(index).padStart(2, '0')}.000Z`,
        false,
      );
    }

    expect(() =>
      limits.observe('claude', 'a', [window('new', '2')], '2026-10-31T12:00:10.500Z', false),
    ).not.toThrow();
    const windows = Object.keys(used(limits.read('claude', 'a')));
    expect(windows).toHaveLength(16);
    expect(windows).toContain('new');
    expect(windows).not.toContain('w00');
  });

  it('isolates providers and accounts and schedules one expiry per account reading', () => {
    const { limits, setTime } = fixture();
    limits.observe('claude', 'a', [window('five', '20')], '2026-10-31T12:00:05.000Z', false);
    limits.observe('claude', 'b', [window('five', '90')], '2026-10-31T12:00:08.000Z', false);
    expect(used(limits.read('claude', 'a'))).toEqual({ five: '20' });
    expect(used(limits.read('claude', 'b'))).toEqual({ five: '90' });
    expect(limits.read('codex', 'a')).toBeUndefined();
    expect(limits.nextExpiry()).toBe(Date.parse('2026-10-31T12:05:05.000Z'));
    expect(limits.takeExpired(Date.parse('2026-10-31T12:05:05.000Z'))).toEqual([
      { provider: 'claude', account: 'a' },
    ]);
    expect(limits.nextExpiry()).toBe(Date.parse('2026-10-31T12:05:08.000Z'));
    // A reading already stale when observed has no expiry left to publish.
    setTime('2026-10-31T12:09:00.000Z');
    limits.observe('claude', 'c', [window('five', '5')], '2026-10-31T12:00:00.000Z', false);
    expect(limits.read('claude', 'c')?.freshness).toBe('stale');
    expect(limits.takeExpired(Date.parse('2026-10-31T12:09:00.000Z'))).toEqual([
      { provider: 'claude', account: 'b' },
    ]);
    expect(limits.nextExpiry()).toBeUndefined();
  });

  it('tells readers of a failed refresh only when it newly explains a stale or absent reading', () => {
    const { limits, setTime } = fixture();
    // Absent: the first failure is news, the next is not.
    expect(limits.fail('codex', 'a')).toBe(true);
    expect(limits.fail('codex', 'a')).toBe(false);
    // Fresh: nothing readers see changes.
    limits.observe('claude', 'a', [window('five', '20')], '2026-10-31T12:00:05.000Z', false);
    expect(limits.fail('claude', 'a')).toBe(false);
    // Stale after a newer observation than the last failure: news again.
    setTime('2026-10-31T12:00:20.000Z');
    limits.observe('claude', 'a', [window('five', '21')], '2026-10-31T12:00:20.000Z', false);
    setTime('2026-10-31T12:06:00.000Z');
    expect(limits.fail('claude', 'a')).toBe(true);
    expect(limits.failedAt('claude', 'a')).toBe('2026-10-31T12:06:00.000Z');
  });

  it('lets a partial read update its windows without dropping others or moving the watermark', () => {
    const { limits } = fixture();
    limits.observe('claude', 'a', [window('week', '40')], '2026-10-31T12:00:01.000Z', false);
    // A get_usage answer with only the five-hour window (the weekly one had no value).
    limits.observe('claude', 'a', [window('five', '37')], '2026-10-31T12:00:05.000Z', false);
    expect(used(limits.read('claude', 'a'))).toEqual({ five: '37', week: '40' });
    // No full-snapshot watermark: a weekly event observed before the partial read still applies.
    expect(
      limits.observe('claude', 'a', [window('week', '41')], '2026-10-31T12:00:03.000Z', false),
    ).toBe(true);
    expect(used(limits.read('claude', 'a'))).toEqual({ five: '37', week: '41' });
  });
});
