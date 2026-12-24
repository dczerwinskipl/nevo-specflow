import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';

import type { Row } from './encoding';
import { limitStops } from './limit-stops';
import { initializeSessionSchema } from './schema';

type Reading = ProviderLimits['items'][number]['limits'];

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const STOPPED = '2026-12-24T11:00:00.000Z';
const RESETS = '2026-12-24T17:00:00.000Z';
const held = [{ providerId: 'claude', at: STOPPED, resetsAt: RESETS }];

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close();
  }
});

interface Turn {
  readonly account?: string;
  readonly at: string;
  readonly outcome?: 'completed' | 'cancelled' | 'failed';
  readonly limit?: { readonly resetsAt?: string };
}

const stop: Turn = { account: 'a', at: STOPPED, outcome: 'failed', limit: { resetsAt: RESETS } };

function store(turns: readonly Turn[]) {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  const get = (sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args) as Row | undefined;
  initializeSessionSchema(db, get);
  for (const [index, turn] of turns.entries()) {
    const id = `s${String(index)}`;
    const data = JSON.stringify({ snapshot: { session: { providerId: 'claude' } } });
    db.prepare(
      "INSERT INTO sessions(id,project,seq,ordinal,data,provider) VALUES(?,'project',0,?,?,'claude')",
    ).run(id, index, data);
    if (turn.account !== undefined) {
      db.prepare('INSERT INTO provider_contexts VALUES(?,?,?,1,1,?)').run(
        id,
        `n-${id}`,
        'w',
        turn.account,
      );
    }

    const summary = {
      state: 'terminal',
      outcome: turn.outcome ?? 'completed',
      completedAt: turn.at,
      ...(turn.limit ? { error: { reason: 'provider-limit', limit: turn.limit } } : {}),
    };
    db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(
      `t-${id}`,
      id,
      'terminal',
      JSON.stringify({ summary }),
    );
  }

  return { get, all: (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) };
}

const missing = { status: 'unavailable', freshness: 'unknown', refreshable: false } as Reading;
const failed = { ...missing, reason: 'REFRESH_FAILED' } as Reading;
const reading = (used: readonly string[], observedAt: string, extra: Partial<Reading> = {}) =>
  ({
    status: 'available',
    freshness: 'stale',
    observedAt,
    staleAt: observedAt,
    refreshable: false,
    value: {
      windows: used.map((value, index) => ({
        windowId: `w${String(index)}`,
        scope: 'account',
        unit: 'percent',
        used: value,
        windowSeconds: 18_000,
      })),
    },
    ...extra,
  }) as Reading;

function stopsOf(
  turns: readonly Turn[],
  { account = 'a', limits = missing }: { account?: string; limits?: Reading } = {},
  now = NOW,
) {
  return limitStops(store(turns), {
    now,
    accounts: account === '' ? [] : [{ providerId: 'claude', account }],
    // Another account's reading is never asked for.
    limits: (providerId, asked) => (providerId === 'claude' && asked === 'a' ? limits : missing),
  });
}

describe('the providers their own limit stops', () => {
  it('holds until the reset', () => {
    expect(stopsOf([stop])).toEqual(held);
    expect(stopsOf([stop], {}, Date.parse(RESETS))).toEqual([]);
  });

  it('holds nothing for a stop without a reported reset, which nothing would end', () => {
    expect(stopsOf([{ ...stop, limit: {} }])).toEqual([]);
  });

  it('ends when the provider runs under another account, not when the account is unknown', () => {
    expect(stopsOf([stop], { account: 'b' })).toEqual([]);
    expect(stopsOf([stop], { account: '' })).toEqual(held);
    expect(stopsOf([{ at: STOPPED, outcome: 'failed', limit: stop.limit! }])).toEqual(held);
  });

  it('keeps the stop of the account in use beside a later one of another account', () => {
    const other = { ...stop, account: 'b', at: '2026-12-24T11:30:00.000Z' };

    expect(stopsOf([stop, other])).toEqual(held);
  });

  it('ends when a later Turn of the same account completed', () => {
    const later = '2026-12-24T11:10:00.000Z';

    expect(stopsOf([stop, { account: 'a', at: later }])).toEqual([]);
    expect(stopsOf([stop, { account: 'b', at: later }])).toEqual(held);
    expect(stopsOf([stop, { account: 'a', at: later, outcome: 'cancelled' }])).toEqual(held);
    expect(stopsOf([stop, { account: 'a', at: '2026-12-24T10:00:00.000Z' }])).toEqual(held);
  });

  it.each<[string, Reading, boolean]>([
    [
      'a later reading with room, also once it is old',
      reading(['50'], '2026-12-24T11:05:00Z'),
      true,
    ],
    ['a later reading near the limit', reading(['95'], '2026-12-24T11:05:00Z'), true],
    ['a later reading at the limit', reading(['100'], '2026-12-24T11:05:00Z'), false],
    ['one window at the limit', reading(['10', '100'], '2026-12-24T11:05:00Z'), false],
    ['a reading from before the stop', reading(['50'], '2026-12-24T10:59:00Z'), false],
    ['no window at all', reading([], '2026-12-24T11:05:00Z'), false],
    ['no reading', missing, false],
    ['a failed refresh', failed, false],
    [
      'a failed refresh over an old reading',
      reading(['50'], '2026-12-24T10:59:00Z', { reason: 'REFRESH_FAILED' }),
      false,
    ],
  ])('judges the evidence of %s', (_what, limits, ends) => {
    expect(stopsOf([stop], { limits })).toEqual(ends ? [] : held);
  });
});
