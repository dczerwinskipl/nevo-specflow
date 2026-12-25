import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

import type { Row } from './encoding';
import {
  endLimitStopsByReading,
  endLimitStopsByTurn,
  endLimitStopsOfStoredTurns,
  recordedLimitStops,
} from './limit-stops';
import { initializeSessionSchema } from './schema';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const STOPPED = '2026-12-24T11:00:00.000Z';
const RESETS = '2026-12-24T17:00:00.000Z';
const held = [{ providerId: 'claude', turnId: 't-s0', at: STOPPED, resetsAt: RESETS }];

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close();
  }
});

interface Turn {
  readonly account?: string;
  readonly at: string;
  /** When it started; just before it ended unless the case is about it. */
  readonly from?: string;
  readonly outcome?: 'completed' | 'cancelled' | 'failed';
  readonly limit?: { readonly resetsAt?: string };
  readonly limitId?: string;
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
      turnId: `t-${id}`,
      state: 'terminal',
      outcome: turn.outcome ?? 'completed',
      createdAt: turn.from ?? new Date(Date.parse(turn.at) - 1000).toISOString(),
      completedAt: turn.at,
      ...(turn.limit ? { error: { reason: 'provider-limit', limit: turn.limit } } : {}),
    };
    db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(
      `t-${id}`,
      id,
      'terminal',
      JSON.stringify({ summary, ...(turn.limitId ? { limitId: turn.limitId } : {}) }),
    );
  }

  return {
    get,
    all: (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args),
    run: (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args),
  };
}

type Store = ReturnType<typeof store>;

const stopsOf = (db: Store, account = 'a', now = NOW) =>
  recordedLimitStops(db, {
    now,
    accounts: account === '' ? [] : [{ providerId: 'claude', account }],
  });

/** The stops left after the Turns of the store completed, as a restart records it. */
function afterTurns(turns: readonly Turn[]) {
  const db = store(turns);
  endLimitStopsOfStoredTurns(db, new Date(NOW).toISOString());

  return stopsOf(db);
}

describe('the providers their own limit stops', () => {
  it('holds until the reset', () => {
    expect(stopsOf(store([stop]))).toEqual(held);
    expect(stopsOf(store([stop]), 'a', Date.parse(RESETS))).toEqual([]);
  });

  it('holds nothing for a stop without a reported reset, which nothing would end', () => {
    expect(stopsOf(store([{ ...stop, limit: {} }]))).toEqual([]);
  });

  it('is not held under another account, holds again under its own, and when none is known', () => {
    const db = store([stop]);

    expect(stopsOf(db, 'b')).toEqual([]);
    expect(stopsOf(db)).toEqual(held);
    expect(stopsOf(db, '')).toEqual(held);
    expect(stopsOf(store([{ at: STOPPED, outcome: 'failed', limit: stop.limit! }]))).toEqual(held);
  });

  it("names the limit by the provider's own name when the Turn recorded it", () => {
    expect(stopsOf(store([{ ...stop, limitId: 'five_hour' }]))).toEqual([
      { ...held[0], limitId: 'five_hour' },
    ]);
  });

  it('keeps the stop of the account in use beside a later one of another account', () => {
    const other = { ...stop, account: 'b', at: '2026-12-24T11:30:00.000Z' };

    expect(stopsOf(store([stop, other]))).toEqual(held);
  });

  it('ends when a later Turn of the same account completed', () => {
    const later = '2026-12-24T11:10:00.000Z';

    expect(afterTurns([stop, { account: 'a', at: later }])).toEqual([]);
    expect(afterTurns([stop, { account: 'b', at: later }])).toEqual(held);
    expect(afterTurns([stop, { account: 'a', at: later, outcome: 'cancelled' }])).toEqual(held);
    expect(afterTurns([stop, { account: 'a', at: '2026-12-24T10:00:00.000Z' }])).toEqual(held);
    expect(afterTurns([stop])).toEqual(held);
  });

  it('is not ended by a Turn that already ran when the provider stopped another one', () => {
    const running = { account: 'a', from: '2026-12-24T10:50:00.000Z' };

    expect(afterTurns([stop, { ...running, at: '2026-12-24T11:00:20.000Z' }])).toEqual(held);
    // The same end, started after the stop, is evidence.
    expect(
      afterTurns([
        stop,
        { account: 'a', from: '2026-12-24T11:00:05.000Z', at: '2026-12-24T11:00:20.000Z' },
      ]),
    ).toEqual([]);
  });

  it('records the end by a Turn with the stop, so it outlives that Turn', () => {
    const db = store([stop, { account: 'a', at: '2026-12-24T11:10:00.000Z' }]);
    endLimitStopsByTurn(db, 's1', {
      createdAt: '2026-12-24T11:09:00.000Z',
      completedAt: '2026-12-24T11:10:00.000Z',
    });
    db.run("DELETE FROM turns WHERE id='t-s1'");

    expect(stopsOf(db)).toEqual([]);
  });

  it.each<[string, { account?: string; observedAt?: string; turnIds?: string[] }, boolean]>([
    ['a later reading', {}, true],
    ['a reading from before the stop', { observedAt: '2026-12-24T10:59:00.000Z' }, false],
    ['a reading of another account', { account: 'b' }, false],
    ['a reading its provider does not take for it', { turnIds: [] }, false],
  ])('is ended by %s: %o', (_what, reading, ended) => {
    const db = store([stop]);
    endLimitStopsByReading(db, {
      turnIds: ['t-s0'],
      providerId: 'claude',
      account: 'a',
      observedAt: '2026-12-24T11:05:00.000Z',
      ...reading,
    });

    expect(stopsOf(db)).toEqual(ended ? [] : held);
  });

  it('keeps the first recorded end and holds for a new stop', () => {
    const db = store([stop, { ...stop, at: '2026-12-24T11:30:00.000Z' }]);
    const end = (observedAt: string) => {
      endLimitStopsByReading(db, {
        turnIds: ['t-s0', 't-s1'],
        providerId: 'claude',
        account: 'a',
        observedAt,
      });
    };

    end('2026-12-24T11:05:00.000Z');
    end('2026-12-24T11:10:00.000Z');

    expect(
      db.get("SELECT json_extract(data,'$.limitEndedAt') AS at FROM turns WHERE id='t-s0'")?.at,
    ).toBe('2026-12-24T11:05:00.000Z');
    expect(stopsOf(db)).toEqual([{ ...held[0], turnId: 't-s1', at: '2026-12-24T11:30:00.000Z' }]);
  });
});
