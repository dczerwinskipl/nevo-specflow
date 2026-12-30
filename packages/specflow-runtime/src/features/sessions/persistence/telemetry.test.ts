import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateTelemetrySnapshot } from '@nevo/specflow-contracts/sessions';
import { createSessionTelemetry } from './telemetry';
import { initializeSessionSchema } from './schema';
import type { StoredSession, StoredTurn, DriverFact } from './protocol';
import type { Row } from './encoding';
import { openSessionStore } from './store';
import type { StartAdmission } from './protocol';
import { createSessionTelemetryService } from '../lifecycle/telemetry';
import { createMockDriver } from '../providers/mock';
import { createClaudeProtocol } from '../providers/claude/protocol';
import { createAntigravityProtocol } from '../providers/antigravity/protocol';
import { validateDriverFact } from '../providers/facts';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close();
  }
});
function fixture(providerId = 'mock') {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  let time = '2026-10-31T12:00:00.000Z';
  const get = (sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args) as Row | undefined;
  const selectedBatches: number[] = [];
  const all = (sql: string, ...args: SQLInputValue[]) => {
    const rows = db.prepare(sql).all(...args) as Row[];
    if (sql.startsWith('SELECT rowid AS cursor')) {
      selectedBatches.push(rows.length);
    }

    return rows;
  };

  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  initializeSessionSchema(db, get);
  const s = {
    ordinal: 0,
    snapshot: {
      revision: 0,
      eventSeq: 0,
      session: { sessionId: '11111111-1111-4111-8111-111111111111', providerId },
    },
  } as StoredSession;
  const events: unknown[] = [];
  // Account limits reach the Sessions recorded in the store.
  run(
    'INSERT INTO sessions(id,project,seq,ordinal,data,provider) VALUES(?,?,?,?,?,?)',
    s.snapshot.session.sessionId,
    'project',
    0,
    0,
    JSON.stringify(s),
    providerId,
  );
  const deps = {
    owner: 'test-runtime',
    get,
    all,
    run,
    now: () => time,
    session: () => s,
    schedulePublication: () => undefined,
    emit: (_s: StoredSession, kind: string, changes: unknown) => {
      s.snapshot.eventSeq++;
      events.push({ kind, changes });
    },
  };
  let telemetry = createSessionTelemetry(deps);
  function turn(index: number, usage?: StoredTurn['summary']['usage']) {
    const t = {
      invocationId: 'invocation-' + index,
      cancelRequested: false,
      summary: {
        turnId: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
        state: 'active',
        createdAt: time,
        usage,
      },
    } as StoredTurn;
    // The feature owner only needs normalized Turn metadata, never content/chunks.
    run(
      'INSERT OR IGNORE INTO sessions(id,project,seq,ordinal,data) VALUES(?,?,?,?,?)',
      s.snapshot.session.sessionId,
      'project',
      0,
      0,
      JSON.stringify(s),
    );
    run(
      'INSERT INTO turns VALUES(?,?,?,?)',
      t.summary.turnId,
      s.snapshot.session.sessionId,
      'terminal',
      JSON.stringify(t),
    );

    return t;
  }

  return {
    db,
    get,
    run,
    s,
    events,
    selectedBatches,
    turn,
    setTime: (next: string) => {
      time = next;
    },
    get telemetry() {
      return telemetry;
    },
    reopen: () => {
      telemetry = createSessionTelemetry(deps);
    },
  };
}

const dollars = (
  sampleId: string,
  amount: string,
  basis: 'delta' | 'turn-total' | 'session-cumulative' = 'turn-total',
  meaning: 'billed' | 'api-equivalent' = 'api-equivalent',
): Extract<DriverFact, { kind: 'measurement' }> => ({
  kind: 'measurement',
  metric: 'cost',
  sampleId,
  basis,
  value: { currency: 'USD', amount, basis: 'provider-reported', meaning },
});

describe('materialized Session telemetry', () => {
  it('persists each sample, publishes the latest revision once per window, and flushes on terminal', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    f.events.length = 0;
    const first = '2026-10-31T12:00:00.000Z';
    f.telemetry.measurement(f.s, t, dollars('first', '0.1', 'delta'));
    f.setTime('2026-10-31T12:00:00.100Z');
    f.telemetry.measurement(f.s, t, dollars('second', '0.2', 'delta'));
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.cost.session).toMatchObject({ value: { amount: '0.3' } });
    expect(f.events).toEqual([]);
    const deadline = Date.parse(first) + 500;
    f.reopen();
    expect(f.telemetry.nextPublicationAt()).toBe(deadline);
    f.telemetry.publishDue(deadline - 1);
    expect(f.events).toEqual([]);
    f.telemetry.publishDue(deadline);
    // A publication is a revision of its own: shared account limits change without a ledger write.
    expect(f.events).toEqual([
      { kind: 'telemetry', changes: { telemetryRevision: snapshot.revision + 1 } },
    ]);
    expect(f.telemetry.read(f.s).revision).toBe(snapshot.revision + 1);

    f.setTime('2026-10-31T12:00:01.000Z');
    f.telemetry.measurement(f.s, t, dollars('final', '0.3', 'delta'));
    f.telemetry.terminal(f.s, t);
    expect(f.events).toHaveLength(2);
    expect(f.telemetry.nextPublicationAt()).toBeUndefined();
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({ value: { amount: '0.6' } });
  });

  it('maintains exact decimal totals, duplicate identity and Turn coverage across reopen', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    t.summary.usage = { inputTokens: 12, outputTokens: 5, cachedTokens: 4 };
    f.telemetry.usage(f.s, t, {
      kind: 'usage',
      sampleId: 'u1',
      basis: 'turn-total',
      counters: t.summary.usage,
    });
    f.telemetry.measurement(f.s, t, dollars('one', '0.1', 'delta'));
    f.telemetry.measurement(f.s, t, dollars('two', '0.2', 'delta'));
    const revision = f.telemetry.read(f.s).revision;
    f.reopen();
    f.telemetry.measurement(f.s, t, dollars('two', '0.2', 'delta'));
    expect(f.telemetry.read(f.s).revision).toBe(revision);
    expect(() => f.telemetry.measurement(f.s, t, dollars('two', '0.3', 'delta'))).toThrow(
      'changed its meaning',
    );
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.cost.session).toMatchObject({
      status: 'available',
      // The Turn still runs: its cost so far is awaited, not yet observed as final.
      value: {
        amount: '0.3',
        coverage: { complete: true, totalTurns: 1, observedTurns: 0, pendingTurns: 1 },
      },
    });
    expect(snapshot.usage.session).toMatchObject({
      value: {
        inputTokens: 12,
        cacheReadTokens: 4,
        relationships: { reasoningToOutput: 'included' },
      },
    });
    expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'access-1' })).toBe(true);
    f.telemetry.terminal(f.s, t);
    // A running Turn that has not reported usage yet is awaited, not missing.
    const running = f.turn(2);
    f.telemetry.start(f.s, running);
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'available',
      value: { coverage: { complete: true, observedTurns: 1, pendingTurns: 1, totalTurns: 2 } },
    });
    // Once it ends without usage, its usage is missing.
    f.telemetry.terminal(f.s, running);
    const settled = f.telemetry.read(f.s);
    expect(settled.usage.session).toMatchObject({
      status: 'partial',
      value: { coverage: { complete: false, observedTurns: 1, pendingTurns: 0, totalTurns: 2 } },
    });
    expect(validateTelemetrySnapshot({ ...settled, accessRevision: 'access-1' })).toBe(true);
  });

  it('normalizes Claude Turns, a Continue and a result without cache writes without overstating the total', () => {
    const f = fixture('claude');
    f.telemetry.create(f.s);
    const result = (
      turn: StoredTurn,
      sampleId: string,
      counters: StoredTurn['summary']['usage'],
    ) => {
      f.telemetry.usage(f.s, turn, {
        kind: 'usage',
        sampleId,
        basis: 'turn-total',
        counters: counters!,
      });
      f.telemetry.terminal(f.s, turn);
    };

    // The issue #261 counters, split over a Turn and its Continue (a resumed invocation).
    const first = f.turn(1);
    f.telemetry.start(f.s, first);
    result(first, 'claude-result', {
      inputTokens: 12,
      outputTokens: 10_000,
      cachedTokens: 300_000,
      cacheWriteTokens: 50_000,
    });
    const resumed = f.turn(2);
    f.telemetry.start(f.s, resumed);
    result(resumed, 'claude-result', {
      inputTokens: 8,
      outputTokens: 5_800,
      cachedTokens: 102_819,
      cacheWriteTokens: 1_480,
    });
    expect(resumed.summary.usage).toEqual({
      inputTokens: 8,
      outputTokens: 5_800,
      cachedTokens: 102_819,
      cacheWriteTokens: 1_480,
    });
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.session).toMatchObject({
      status: 'available',
      value: {
        inputTokens: 454_319,
        uncachedInputTokens: 20,
        cacheReadTokens: 402_819,
        cacheWriteTokens: 51_480,
        outputTokens: 15_800,
        relationships: { reasoningToOutput: 'unknown' },
      },
    });
    expect(snapshot.usage.turn?.reading).toMatchObject({
      value: { inputTokens: 104_307, uncachedInputTokens: 8 },
    });
    expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'access-1' })).toBe(true);

    // A Turn whose result omits cache writes: the Session sum is only a lower bound.
    const omitted = f.turn(3);
    f.telemetry.start(f.s, omitted);
    result(omitted, 'claude-result', { inputTokens: 5, outputTokens: 1, cachedTokens: 100 });
    const partial = f.telemetry.read(f.s);
    expect(partial.usage.session).toMatchObject({
      status: 'partial',
      value: { inputTokens: 454_424, coverage: { complete: false } },
    });
    const latest = partial.usage.turn?.reading;
    // Without its total input the Turn's own reading is not the full usage either.
    expect(latest).toMatchObject({ status: 'partial', value: { uncachedInputTokens: 5 } });
    expect(latest && 'value' in latest ? latest.value : undefined).not.toHaveProperty(
      'inputTokens',
    );
  });

  it('sums cumulative Antigravity samples across Turns once and adds the excluded cache reads', () => {
    const f = fixture('antigravity');
    f.telemetry.create(f.s);
    const samples = [
      { inputTokens: 13_044, outputTokens: 23, reasoningTokens: 21, cachedTokens: 0 },
      { inputTokens: 23_695, outputTokens: 55, reasoningTokens: 51, cachedTokens: 0 },
      { inputTokens: 34_594, outputTokens: 73, reasoningTokens: 67, cachedTokens: 0 },
      { inputTokens: 36_876, outputTokens: 90, reasoningTokens: 82, cachedTokens: 8_850 },
    ];
    for (const [index, counters] of samples.entries()) {
      const turn = f.turn(index + 1);
      f.telemetry.start(f.s, turn);
      if (index === 0) {
        f.telemetry.usage(f.s, turn, {
          kind: 'usage',
          sampleId: 'antigravity-baseline',
          baseline: true,
          basis: 'session-cumulative',
          counters: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0 },
        });
      }

      f.telemetry.usage(f.s, turn, {
        kind: 'usage',
        sampleId: 'antigravity-result',
        basis: 'session-cumulative',
        counters,
      });
      f.telemetry.terminal(f.s, turn);
    }

    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.session).toMatchObject({
      status: 'available',
      value: {
        inputTokens: 45_726,
        uncachedInputTokens: 36_876,
        cacheReadTokens: 8_850,
        outputTokens: 90,
        reasoningTokens: 82,
        relationships: { reasoningToOutput: 'included' },
        coverage: { complete: true, observedTurns: 4, totalTurns: 4 },
      },
    });
    expect(snapshot.usage.turn?.reading).toMatchObject({
      value: { inputTokens: 11_132, uncachedInputTokens: 2_282, cacheReadTokens: 8_850 },
    });
    expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'access-1' })).toBe(true);
  });

  it('uses the same proven cumulative usage for the Turn summary and telemetry across gaps and restart', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const first = f.turn(1);
    const sample = (turn: StoredTurn, sampleId: string, inputTokens: number) => {
      f.telemetry.usage(f.s, turn, {
        kind: 'usage',
        basis: 'session-cumulative',
        sampleId,
        counters: { inputTokens },
      });
    };

    f.telemetry.start(f.s, first);
    sample(first, 'baseline', 0);
    sample(first, 'total', 10);
    expect(first.summary.usage).toEqual({ inputTokens: 10 });
    f.telemetry.terminal(f.s, first);

    const missing = f.turn(2);
    f.telemetry.start(f.s, missing);
    f.telemetry.terminal(f.s, missing);
    f.reopen();

    const next = f.turn(3);
    f.telemetry.start(f.s, next);
    sample(next, 'after-gap', 30);
    expect(next.summary.usage).toBeUndefined();
    expect(f.telemetry.read(f.s).usage.turn?.reading.status).toBe('unavailable');

    sample(next, 'reset', 2);
    expect(next.summary.usage).toBeUndefined();
    sample(next, 'after-reset', 5);
    expect(next.summary.usage).toEqual({ inputTokens: 3 });
    expect(f.telemetry.read(f.s).usage.turn?.reading).toMatchObject({
      status: 'partial',
      value: { inputTokens: 3, coverage: { complete: false } },
    });
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'partial',
      value: { inputTokens: 13, coverage: { complete: false } },
    });
  });

  it('does not turn a missing cumulative baseline or a reset into zero or complete accounting', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    f.telemetry.measurement(f.s, t, dollars('baseline', '10', 'session-cumulative'));
    expect(f.telemetry.read(f.s).cost.session.status).toBe('unavailable');
    f.telemetry.measurement(f.s, t, dollars('increase', '10.125', 'session-cumulative'));
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'partial',
      value: { amount: '0.125', coverage: { complete: false } },
    });
    f.telemetry.measurement(f.s, t, dollars('reset', '1', 'session-cumulative'));
    f.telemetry.measurement(f.s, t, dollars('after-reset', '1.25', 'session-cumulative'));
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'partial',
      value: { amount: '0.375' },
    });
  });

  it('accepts a positively established fresh zero baseline and refuses incompatible aggregation', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    f.telemetry.measurement(f.s, t, dollars('fresh', '0', 'session-cumulative'));
    f.telemetry.measurement(f.s, t, dollars('total', '1.25', 'session-cumulative'));
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'available',
      value: { amount: '1.25' },
    });
    const next = f.turn(2);
    f.telemetry.start(f.s, next);
    f.telemetry.measurement(f.s, next, dollars('billed', '2', 'turn-total', 'billed'));
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'partial',
      value: { amount: '1.25', meaning: 'api-equivalent' },
    });
  });

  it('marks missing token dimensions partial and rejects overlapping cost bases', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const first = f.turn(1, { inputTokens: 10, outputTokens: 5 });
    f.telemetry.start(f.s, first);
    f.telemetry.usage(f.s, first, {
      kind: 'usage',
      sampleId: 'one',
      basis: 'turn-total',
      counters: first.summary.usage!,
    });
    f.telemetry.measurement(f.s, first, dollars('base', '0', 'session-cumulative'));
    f.telemetry.measurement(f.s, first, dollars('cost', '1', 'session-cumulative'));
    expect(() => f.telemetry.measurement(f.s, first, dollars('mixed', '3', 'turn-total'))).toThrow(
      'cannot mix',
    );
    const second = f.turn(2, { inputTokens: 20 });
    f.telemetry.start(f.s, second);
    f.telemetry.usage(f.s, second, {
      kind: 'usage',
      sampleId: 'two',
      basis: 'turn-total',
      counters: second.summary.usage!,
    });
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'partial',
      value: {
        inputTokens: 30,
        outputTokens: 5,
        coverage: { complete: false, observedTurns: 0, pendingTurns: 2, totalTurns: 2 },
      },
    });
    f.telemetry.measurement(f.s, second, dollars('turn-two', '2'));
    const third = f.turn(3);
    f.telemetry.start(f.s, third);
    f.telemetry.measurement(f.s, third, dollars('new-baseline', '4', 'session-cumulative'));
    f.telemetry.measurement(f.s, third, dollars('new-total', '5', 'session-cumulative'));
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'partial',
      value: { amount: '4', coverage: { complete: false } },
    });
  });

  it('migrates v1 metadata in bounded restart-safe batches without double-counting live ledgers', () => {
    const f = fixture();
    for (let n = 1; n <= 205; n++) {
      f.turn(n, { inputTokens: n });
    }

    f.db.exec('PRAGMA user_version=1');
    initializeSessionSchema(f.db, f.get);
    expect(f.get('PRAGMA user_version')?.user_version).toBe(7);
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'unavailable',
      reason: 'BASELINE_MISSING',
    });
    expect(f.telemetry.migrate()).toEqual({ done: false });
    f.reopen();
    const live = f.turn(206, { inputTokens: 9 });
    f.telemetry.start(f.s, live);
    f.telemetry.usage(f.s, live, {
      kind: 'usage',
      sampleId: 'live',
      basis: 'turn-total',
      counters: { inputTokens: 9 },
    });
    while (!f.telemetry.migrate().done) {
      /* each call is an independently committed worker batch */
    }

    expect(f.selectedBatches).toEqual([100, 100, 5]);
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.session).toMatchObject({
      status: 'partial',
      value: {
        inputTokens: 21124,
        coverage: { complete: false, totalTurns: 206, observedTurns: 205, pendingTurns: 1 },
      },
    });
    expect(snapshot.usage.turn?.turnId).toBe(live.summary.turnId);
    expect(f.telemetry.migrate()).toEqual({ done: true });
  });

  it('publishes shared limits expiry once, preserves failed-refresh observations and fences account limits', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const sample: Extract<DriverFact, { kind: 'measurement' }> = {
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'limits',
      value: { windows: [{ windowId: 'weekly', scope: 'account', unit: 'percent', used: '25' }] },
    };
    f.telemetry.accountObservations('mock', 'account-a', [sample], '2026-10-31T12:00:00.000Z');
    expect(f.telemetry.read(f.s, 'account-b').limits).toMatchObject({
      status: 'unavailable',
      reason: 'NOT_OBSERVED',
    });
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    const published = f.events.length;
    // The stale instant is itself a change for the Session's viewers, published once.
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:05:00.000Z'));
    f.setTime('2026-10-31T12:05:01.000Z');
    f.telemetry.publishDue(Date.parse('2026-10-31T12:05:01.000Z'));
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:05:01.500Z'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:05:01.500Z'));
    expect(f.events).toHaveLength(published + 1);
    expect(f.telemetry.nextPublicationAt()).toBeUndefined();
    expect(f.telemetry.read(f.s, 'account-a').limits.freshness).toBe('stale');
    f.telemetry.refreshState(f.s, 'idle', ['limits'], true);
    f.reopen();
    expect(f.telemetry.read(f.s, 'account-a').limits).toMatchObject({
      freshness: 'stale',
      reason: 'REFRESH_FAILED',
      observedAt: '2026-10-31T12:00:00.000Z',
      value: { windows: [{ used: '25' }] },
    });
  });

  it('initializes synthetic baselines without inventing observed usage or spend', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const first = f.turn(1, { inputTokens: 0 });
    f.telemetry.start(f.s, first);
    f.telemetry.usage(f.s, first, {
      kind: 'usage',
      sampleId: 'baseline',
      basis: 'session-cumulative',
      baseline: true,
      counters: { inputTokens: 0 },
    });
    f.telemetry.measurement(f.s, first, {
      ...dollars('baseline', '0', 'session-cumulative'),
      baseline: true,
    } as Extract<DriverFact, { kind: 'measurement'; metric: 'cost' }>);
    expect(f.telemetry.read(f.s).usage.session.status).toBe('unavailable');
    expect(f.telemetry.read(f.s).cost.session.status).toBe('unavailable');
    f.telemetry.terminal(f.s, first);
    const second = f.turn(2, { inputTokens: 20 });
    f.telemetry.start(f.s, second);
    f.telemetry.usage(f.s, second, {
      kind: 'usage',
      sampleId: 'after-lost-result',
      basis: 'session-cumulative',
      counters: { inputTokens: 20 },
    });
    f.telemetry.measurement(f.s, second, dollars('after-lost-result', '5', 'session-cumulative'));
    expect(f.telemetry.read(f.s).usage.turn?.reading.status).toBe('unavailable');
    expect(f.telemetry.read(f.s).cost.turn?.reading.status).toBe('unavailable');
  });

  it('does not attribute cumulative spend across a Turn missing native samples', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const first = f.turn(1);
    f.telemetry.start(f.s, first);
    const usage = (
      turn: StoredTurn,
      sampleId: string,
      inputTokens: number,
      summaryTokens: number,
    ) => {
      turn.summary.usage = { inputTokens: summaryTokens };
      f.telemetry.usage(f.s, turn, {
        kind: 'usage',
        sampleId,
        basis: 'session-cumulative',
        counters: { inputTokens },
      });
    };

    usage(first, 'fresh', 0, 0);
    usage(first, 'one', 10, 10);
    f.telemetry.measurement(f.s, first, dollars('fresh', '0', 'session-cumulative'));
    f.telemetry.measurement(f.s, first, dollars('one', '1', 'session-cumulative'));
    f.telemetry.terminal(f.s, first);
    const missing = f.turn(2);
    f.telemetry.start(f.s, missing);
    f.telemetry.terminal(f.s, missing);
    f.reopen();
    const third = f.turn(3);
    f.telemetry.start(f.s, third);
    usage(third, 'three', 30, 20);
    f.telemetry.measurement(f.s, third, dollars('three', '6', 'session-cumulative'));
    expect(f.telemetry.read(f.s).usage.turn?.reading.status).toBe('unavailable');
    expect(f.telemetry.read(f.s).cost.turn?.reading.status).toBe('unavailable');
    usage(third, 'four', 35, 25);
    f.telemetry.measurement(f.s, third, dollars('four', '7', 'session-cumulative'));
    expect(f.telemetry.read(f.s).usage.turn?.reading).toMatchObject({
      status: 'partial',
      value: { inputTokens: 5, coverage: { complete: false } },
    });
    expect(f.telemetry.read(f.s).cost.turn?.reading).toMatchObject({
      status: 'partial',
      value: { amount: '1', coverage: { complete: false } },
    });
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'partial',
      value: { inputTokens: 15 },
    });
    expect(f.telemetry.read(f.s).cost.session).toMatchObject({
      status: 'partial',
      value: { amount: '2' },
    });
  });

  it('initializes empty legacy Sessions after migration without inventing historical Turns', () => {
    const f = fixture();
    while (!f.telemetry.migrate().done) {
      /* no old Turns */
    }

    const t = f.turn(1, { inputTokens: 3 });
    f.telemetry.start(f.s, t);
    f.telemetry.usage(f.s, t, {
      kind: 'usage',
      sampleId: 'first',
      basis: 'turn-total',
      counters: { inputTokens: 3, outputTokens: 1 },
    });
    expect(f.telemetry.read(f.s).usage.session).toMatchObject({
      status: 'available',
      value: {
        inputTokens: 3,
        coverage: { complete: true, observedTurns: 0, pendingTurns: 1, totalTurns: 1 },
      },
    });
  });

  it('preserves the source observation time of an account read and refuses a future one', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const sample: Extract<DriverFact, { kind: 'measurement' }> = {
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'limits',
      value: { windows: [{ windowId: 'weekly', scope: 'account', unit: 'percent', used: '25' }] },
    };
    // A renewed credential retires nothing of the account's limits (fencing a read by its
    // binding is the refresh owner's: lifecycle/telemetry.ts).
    f.telemetry.observationFence(f.s, 'account-a', 'credential-one');
    f.telemetry.accountObservations('mock', 'account-a', [sample], '2026-10-31T12:00:00.000Z');
    f.telemetry.observationFence(f.s, 'account-a', 'credential-two');
    expect(f.telemetry.read(f.s, 'account-a').limits.status).toBe('available');
    f.setTime('2026-10-31T12:05:10.000Z');
    f.telemetry.accountObservations('mock', 'account-a', [sample], '2026-10-31T12:00:00.000Z');
    expect(f.telemetry.read(f.s, 'account-a').limits).toMatchObject({
      freshness: 'stale',
      observedAt: '2026-10-31T12:00:00.000Z',
      staleAt: '2026-10-31T12:05:00.000Z',
    });
    expect(() =>
      f.telemetry.accountObservations('mock', 'account-a', [sample], '2026-10-31T12:06:00.000Z'),
    ).toThrow('Invalid account limits observation');
  });

  it('ignores an old refresh failure after a new credential generation owns the reading', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    f.telemetry.observationFence(f.s, 'account-a', 'old');
    f.telemetry.refreshState(f.s, 'running', ['limits'], false, 'old');
    f.telemetry.observationFence(f.s, 'account-a', 'new');
    f.telemetry.refreshState(f.s, 'running', ['limits'], false, 'new');
    f.telemetry.accountObservations(
      'mock',
      'account-a',
      [
        {
          kind: 'measurement',
          metric: 'limits',
          sampleId: 'new',
          value: {
            windows: [{ windowId: 'weekly', scope: 'account', unit: 'percent', used: '20' }],
          },
        },
      ],
      '2026-10-31T12:00:00.000Z',
    );
    const before = f.telemetry.read(f.s, 'account-a');
    f.telemetry.refreshState(f.s, 'idle', ['limits'], true, 'old');
    expect(f.telemetry.read(f.s, 'account-a')).toEqual(before);
    f.telemetry.refreshState(f.s, 'idle', [], false, 'new');
    const completed = f.telemetry.read(f.s, 'account-a');
    f.telemetry.refreshState(f.s, 'idle', ['limits'], true, 'old');
    expect(f.telemetry.read(f.s, 'account-a')).toEqual(completed);
    expect(completed.limits).toMatchObject({
      freshness: 'fresh',
      value: { windows: [{ used: '20' }] },
    });
  });

  it('merges native window updates without renewing older windows and replaces full snapshots', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    f.run(
      'INSERT INTO provider_contexts VALUES(?,?,?,?,?,?)',
      f.s.snapshot.session.sessionId,
      'native',
      'workspace',
      1,
      1,
      'account-a',
    );
    const update = (
      sampleId: string,
      windowId: string,
      windowUpdate = true,
    ): Extract<DriverFact, { kind: 'measurement'; metric: 'limits' }> => ({
      kind: 'measurement',
      metric: 'limits',
      sampleId,
      ...(windowUpdate ? { windowUpdate: true as const } : {}),
      value: { windows: [{ windowId, scope: 'account', unit: 'percent', used: '10' }] },
    });
    f.telemetry.measurement(f.s, t, update('one', 'five_hour'));
    f.setTime('2026-10-31T12:00:30.000Z');
    f.telemetry.measurement(f.s, t, update('two', 'seven_day'));
    expect(f.telemetry.read(f.s, 'account-a').limits).toMatchObject({
      observedAt: '2026-10-31T12:00:00.000Z',
      staleAt: '2026-10-31T12:05:00.000Z',
      value: { windows: [{ windowId: 'five_hour' }, { windowId: 'seven_day' }] },
    });
    f.setTime('2026-10-31T12:05:05.000Z');
    f.telemetry.measurement(f.s, t, update('three', 'seven_day'));
    expect(f.telemetry.read(f.s, 'account-a').limits).toMatchObject({
      freshness: 'stale',
      observedAt: '2026-10-31T12:00:00.000Z',
    });
    f.telemetry.measurement(f.s, t, update('four', 'seven_day', false));
    expect(f.telemetry.read(f.s, 'account-a').limits).toMatchObject({
      freshness: 'fresh',
      observedAt: '2026-10-31T12:05:05.000Z',
      value: { windows: [{ windowId: 'seven_day' }] },
    });
    const reading = f.telemetry.read(f.s, 'account-a').limits;
    expect(reading.status).not.toBe('unavailable');
    if (reading.status !== 'unavailable') {
      expect(reading.value.windows).toHaveLength(1);
    }

    f.run('UPDATE provider_contexts SET scope=?', 'account-b');
    f.telemetry.measurement(f.s, t, update('five', 'five_hour'));
    const changedAccount = f.telemetry.read(f.s, 'account-b').limits;
    expect(changedAccount.status).not.toBe('unavailable');
    if (changedAccount.status !== 'unavailable') {
      expect(changedAccount.value.windows).toHaveLength(1);
    }
  });

  it('retires context on input without changing historical usage observation time', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1, { inputTokens: 10 });
    f.telemetry.start(f.s, t);
    f.telemetry.usage(f.s, t, {
      kind: 'usage',
      sampleId: 'u',
      basis: 'turn-total',
      counters: { inputTokens: 10 },
    });
    f.telemetry.measurement(f.s, t, {
      kind: 'measurement',
      metric: 'context',
      sampleId: 'c',
      value: { contextGeneration: 'ctx-a', occupiedTokens: 5 },
    });
    f.setTime('2026-10-31T12:01:00.000Z');
    f.telemetry.start(f.s, f.turn(2));
    expect(f.telemetry.read(f.s).context).toMatchObject({
      status: 'unavailable',
      reason: 'NOT_OBSERVED',
    });
    expect(f.telemetry.read(f.s).usage.session.observedAt).toBe('2026-10-31T12:00:00.000Z');
  });

  it('expires context observations after one minute even across reopen without new input', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1);
    f.telemetry.start(f.s, t);
    f.run(
      'INSERT INTO provider_contexts VALUES(?,?,?,?,?,?)',
      f.s.snapshot.session.sessionId,
      'native',
      'workspace',
      1,
      1,
      'account-a',
    );
    f.telemetry.measurement(f.s, t, {
      kind: 'measurement',
      metric: 'context',
      sampleId: 'context',
      value: { contextGeneration: 'context-a', occupiedTokens: 50 },
    });
    expect(f.telemetry.read(f.s, 'account-a').context).toMatchObject({
      freshness: 'fresh',
      staleAt: '2026-10-31T12:01:00.000Z',
    });
    const before = f.events.length;
    f.setTime('2026-10-31T12:01:00.000Z');
    f.reopen();
    expect(f.telemetry.read(f.s, 'account-a').context).toMatchObject({
      freshness: 'stale',
      value: { occupiedTokens: 50 },
    });
    // The read projects freshness without emitting an outbox write.
    expect(f.events).toHaveLength(before);
    f.telemetry.expire(f.s);
    expect(f.events).toHaveLength(before + 1);
    f.telemetry.expire(f.s);
    expect(f.events).toHaveLength(before + 1);
  });

  it('hides a context gauge after account change or absent verified scope while retaining usage', () => {
    const f = fixture();
    f.telemetry.create(f.s);
    const t = f.turn(1, { inputTokens: 10 });
    f.telemetry.start(f.s, t);
    f.run(
      'INSERT INTO provider_contexts VALUES(?,?,?,?,?,?)',
      f.s.snapshot.session.sessionId,
      'native',
      'workspace',
      1,
      1,
      'account-a',
    );
    f.telemetry.usage(f.s, t, {
      kind: 'usage',
      sampleId: 'u',
      basis: 'turn-total',
      counters: { inputTokens: 10 },
    });
    f.telemetry.measurement(f.s, t, {
      kind: 'measurement',
      metric: 'context',
      sampleId: 'context-a',
      value: { contextGeneration: 'context-a', occupiedTokens: 50 },
    });
    expect(f.telemetry.read(f.s, 'account-a').context).toMatchObject({
      status: 'available',
      value: { occupiedTokens: 50 },
    });
    expect(f.telemetry.read(f.s).context.status).toBe('unavailable');
    expect(f.telemetry.read(f.s, 'account-b').context.status).toBe('unavailable');
    f.telemetry.observationFence(f.s, 'account-b', 'credential-b');
    expect(f.telemetry.read(f.s, 'account-a').context.status).toBe('unavailable');
    expect(f.telemetry.read(f.s, 'account-b').usage.session).toMatchObject({
      value: { inputTokens: 10 },
    });
  });

  it('retires switched-account gauges through the real service and Worker without rebinding or accepting stale callbacks', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nevo-telemetry-retirement-'));
    const store = await openSessionStore({ directory, projectId: 'retirement' });
    const binding = vi.fn(() =>
      Promise.resolve({
        accountScope: 'account-b',
        credentialGeneration: 'login-b',
      }),
    );
    const refresh = vi.fn(() => Promise.resolve([]));
    const service = createSessionTelemetryService(store, () => ({
      ...createMockDriver(),
      contextScope: () => 'account-a',
      telemetry: { binding, refresh, refreshableGroups: ['limits'] },
    }));
    try {
      const { sessionId } = await store.call<{ sessionId: string }>({
        op: 'create',
        actor: 'actor',
        input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
      });
      const admitted = await store.call<StartAdmission>({
        op: 'start',
        sessionId,
        actor: 'actor',
        nativeScope: 'account-a',
        nativeWorkspace: directory,
        input: { requestId: randomUUID(), message: 'controlled' },
      });
      let driverSeq = 0;
      const fact = (value: DriverFact) =>
        store.call({
          op: 'fact',
          sessionId,
          turnId: admitted.turnId,
          invocationId: admitted.invocationId,
          driverSeq: ++driverSeq,
          fact: value,
        });
      const limits = {
        kind: 'measurement',
        metric: 'limits',
        sampleId: 'limits',
        value: {
          windows: [{ windowId: 'hour', scope: 'account', unit: 'requests', remaining: '9' }],
        },
      } as const;
      const admit = (generation: string) =>
        store.call({
          op: 'telemetry-refresh-admit',
          sessionId,
          actor: 'actor',
          input: { requestId: randomUUID(), groups: ['limits'] },
          binding: { accountScope: 'account-a', credentialGeneration: generation },
        });
      // A verified refresh read writes the account's shared limits.
      const observe = () =>
        store.call({
          op: 'provider-limits-observe',
          providerId: 'mock',
          account: 'account-a',
          measurements: [{ ...limits, value: { windows: [...limits.value.windows] } }],
          observedAt: new Date().toISOString(),
        });
      await fact({
        kind: 'usage',
        sampleId: 'usage',
        basis: 'turn-total',
        counters: { inputTokens: 10 },
      });
      await admit('login-a');
      await observe();
      const { limits: observed } = await service.snapshot(sessionId);
      expect(observed.status).toBe('available');
      const limitsAt = observed.observedAt;
      await expect(
        service.refresh(sessionId, 'actor', { requestId: randomUUID(), groups: ['limits'] }),
      ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
      expect(refresh).not.toHaveBeenCalled();
      await fact({
        ...limits,
        sampleId: 'late-limits',
        value: { windows: [...limits.value.windows] },
      });
      await fact({
        kind: 'measurement',
        metric: 'context',
        sampleId: 'late-context',
        value: { contextGeneration: 'old-native-context', occupiedTokens: 50 },
      });
      const retired = await service.snapshot(sessionId);
      // Limits are keyed by account: account A's windows stay A's, and the late fact from the
      // switched invocation is fenced out (its observation time would otherwise be renewed).
      expect(retired.limits).toMatchObject({ status: 'available', observedAt: limitsAt });
      expect(retired.context.status).toBe('unavailable');
      expect(retired.refresh.state).toBe('idle');
      expect(retired.usage.session).toMatchObject({ value: { inputTokens: 10 } });
      expect(await store.call({ op: 'telemetry-source', sessionId })).toMatchObject({
        nativeScope: 'account-a',
      });

      // A newer valid login/publication wins over a delayed retirement callback.
      await admit('login-a-new');
      await observe();
      expect(
        await store.call({
          op: 'telemetry-retire-observations',
          sessionId,
          nativeScope: 'account-a',
          observedScope: 'account-b',
          observedGeneration: 'login-b',
          expectedFence: { scope: 'account-a', generation: 'login-a' },
        }),
      ).toBe(false);
      expect((await service.snapshot(sessionId)).limits.status).toBe('available');
    } finally {
      await service.close();
      await store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('publishes terminal telemetry and restores bounded aggregates and refresh receipts through the Worker', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nevo-telemetry-'));
    let store = await openSessionStore({ directory, projectId: 'telemetry' });
    try {
      const { sessionId } = await store.call<{ sessionId: string }>({
        op: 'create',
        actor: 'actor',
        input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
      });
      const admitted = await store.call<StartAdmission>({
        op: 'start',
        sessionId,
        actor: 'actor',
        input: { requestId: randomUUID(), message: 'usage' },
      });
      const fact = (driverSeq: number, value: DriverFact) =>
        store.call({
          op: 'fact',
          sessionId,
          turnId: admitted.turnId,
          invocationId: admitted.invocationId,
          driverSeq,
          fact: value,
        });
      const before = await store.call<{ eventSeq: number }>({ op: 'telemetry', sessionId });
      let notifications = 0;
      const published = Promise.withResolvers<void>();
      // The fact publishes a Turn event, then the timer commits telemetry, however slow the disk is.
      const unsubscribe = store.subscribe(sessionId, () => {
        notifications++;
        if (notifications === 2) {
          published.resolve();
        }
      });
      await fact(1, {
        kind: 'usage',
        sampleId: 'native',
        basis: 'turn-total',
        counters: { inputTokens: 22, outputTokens: 2 },
      });
      await published.promise;
      const replay = await store.call<{ events: { kind: string }[] }>({
        op: 'events',
        sessionId,
        after: before.eventSeq,
      });
      expect(replay.events.filter((event) => event.kind === 'telemetry')).toHaveLength(1);
      expect(notifications).toBe(2);
      unsubscribe();

      await fact(2, dollars('cost', '0.000000000001'));
      await fact(3, { kind: 'outcome', outcome: 'completed' });
      const snapshot = await store.call<
        ReturnType<ReturnType<typeof createSessionTelemetry>['read']>
      >({ op: 'telemetry', sessionId });
      expect(snapshot.usage.session).toMatchObject({
        status: 'available',
        value: { inputTokens: 22 },
      });
      expect(snapshot.cost.session).toMatchObject({ value: { amount: '0.000000000001' } });
      expect(store.readMetrics()).toMatchObject({ rows: 2, contentBytes: 0 });
      const input = { requestId: randomUUID(), groups: ['limits' as const] };
      const admission = {
        op: 'telemetry-refresh-admit' as const,
        sessionId,
        actor: 'actor',
        input,
        binding: { accountScope: 'scope', credentialGeneration: 'credentials' },
      };
      await expect(
        store.call({ ...admission, binding: { ...admission.binding, credentialGeneration: '' } }),
      ).rejects.toMatchObject({ code: 'SESSION_INPUT_INVALID' });
      await expect(
        store.call({ op: 'telemetry-refresh-replay', sessionId, actor: 'actor', input }),
      ).resolves.toBeUndefined();
      await expect(store.call({ op: 'telemetry', sessionId })).resolves.toMatchObject({
        refresh: { state: 'idle' },
      });
      const receipt = await store.call(admission);
      await store.close();
      store = await openSessionStore({ directory, projectId: 'telemetry' });
      expect(await store.call(admission)).toEqual({ ...(receipt as object), fresh: false });
      await expect(
        store.call({
          op: 'telemetry-refresh-replay',
          sessionId,
          actor: 'actor',
          input: { ...input, groups: ['context'] },
        }),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      while (!(await store.call<{ done: boolean }>({ op: 'telemetry-migrate' })).done) {
        /* bounded startup recovery */
      }

      const restored = await store.call<typeof snapshot>({ op: 'telemetry', sessionId });
      expect(restored.refresh).toEqual({ state: 'idle', groups: [] });
      expect(restored.limits).toMatchObject({ status: 'unavailable' });
      expect(restored.cost).toEqual(snapshot.cost);
      expect(restored.usage).toEqual(snapshot.usage);
      const events = await store.call<{ events: { kind: string }[] }>({
        op: 'events',
        sessionId,
        after: 0,
      });
      expect(events.events.some((event) => event.kind === 'telemetry')).toBe(true);
    } finally {
      await store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

type Snapshot = ReturnType<ReturnType<typeof createSessionTelemetry>['read']>;

/**
 * A real Session store: facts go through `persistence/facts.ts` (sample deduplication) and the
 * Worker's own settlement and restart recovery, and the snapshot is the public telemetry read.
 */
async function sessionStore(providerId: string) {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-telemetry-path-'));
  let store = await openSessionStore({ directory, projectId: 'telemetry' });
  const { sessionId } = await store.call<{ sessionId: string }>({
    op: 'create',
    actor: 'actor',
    input: { requestId: randomUUID(), providerId, mode: 'read-only' },
  });

  return {
    read: () => store.call<Snapshot>({ op: 'telemetry', sessionId }),
    async start() {
      const admitted = await store.call<StartAdmission>({
        op: 'start',
        sessionId,
        actor: 'actor',
        input: { requestId: randomUUID(), message: 'usage' },
      });
      let driverSeq = 0;

      return (fact: DriverFact) =>
        store.call({ op: 'fact', sessionId, ...admitted, driverSeq: ++driverSeq, fact });
    },
    async restart() {
      await store.close();
      store = await openSessionStore({ directory, projectId: 'telemetry' });
    },
    async close() {
      await store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

const nativeSession = 'b6d81fa6-d1fc-4841-8241-bc1ae33cbb1f';
/**
 * Claude result frames through the real parser; its telemetry facts reach the store. Like the
 * Claude operation, the outcome is held until the invocation ends and a reopen discards it.
 */
function claudeInvocation(fact: (fact: DriverFact) => Promise<unknown>, freshContext = false) {
  let outcome: DriverFact | undefined;
  const protocol = createClaudeProtocol(
    async (next) => {
      validateDriverFact(next);
      if (next.kind === 'outcome') {
        outcome = next;
      } else if (next.kind === 'usage' || next.kind === 'measurement') {
        await fact(next);
      }
    },
    nativeSession,
    undefined,
    freshContext,
  );
  const result = (usage: Record<string, number>, cost?: number) =>
    protocol.accept(
      JSON.stringify({
        type: 'result',
        session_id: nativeSession,
        subtype: 'success',
        is_error: false,
        result: 'ok',
        usage,
        ...(cost === undefined ? {} : { total_cost_usd: cost }),
      }),
    );

  return {
    result,
    async reopen() {
      outcome = undefined;
      await protocol.reopen();
    },
    settle: () => fact(outcome!),
  };
}

describe('provider usage through facts, Worker settlement and the public telemetry read', () => {
  it('publishes the issue #261 Claude usage complete and never completes a reopened round without its result', async () => {
    const session = await sessionStore('claude');
    try {
      const first = claudeInvocation(await session.start(), true);
      await first.result(
        {
          input_tokens: 20,
          cache_creation_input_tokens: 51_480,
          cache_read_input_tokens: 402_819,
          output_tokens: 15_800,
        },
        1.25,
      );
      await first.settle();
      const complete = await session.read();
      expect(complete.usage.session).toMatchObject({
        status: 'available',
        value: {
          inputTokens: 454_319,
          uncachedInputTokens: 20,
          cacheReadTokens: 402_819,
          cacheWriteTokens: 51_480,
          outputTokens: 15_800,
          coverage: { complete: true, observedTurns: 1, pendingTurns: 0, totalTurns: 1 },
        },
      });
      expect(validateTelemetrySnapshot({ ...complete, accessRevision: 'access' })).toBe(true);

      // A captured result, then an owner message reopens the Turn and it ends before the next
      // result: the reported result is no longer the usage of the Turn.
      const fact = await session.start();
      const second = claudeInvocation(fact);
      await second.result(
        {
          input_tokens: 2,
          cache_creation_input_tokens: 2199,
          cache_read_input_tokens: 649,
          output_tokens: 4,
        },
        2,
      );
      await second.reopen();
      const running = await session.read();
      expect(running.usage.session).toMatchObject({
        status: 'available',
        value: { inputTokens: 454_319, coverage: { complete: true, pendingTurns: 1 } },
      });
      await fact({ kind: 'outcome', outcome: 'interrupted' });
      const ended = await session.read();
      expect(ended.usage.session).toMatchObject({
        status: 'partial',
        value: {
          inputTokens: 454_319,
          coverage: { complete: false, observedTurns: 1, pendingTurns: 0, totalTurns: 2 },
        },
      });
      expect(ended.usage.turn?.reading.status).toBe('unavailable');
      // The cumulative cost of the first result is not the cost of the whole reopened Turn.
      expect(ended.cost.session).toMatchObject({
        status: 'partial',
        value: { amount: '2', coverage: { complete: false, pendingTurns: 0 } },
      });
      expect(ended.cost.turn?.reading).toMatchObject({
        status: 'partial',
        value: { amount: '0.75', coverage: { complete: false } },
      });
      expect(validateTelemetrySnapshot({ ...ended, accessRevision: 'access' })).toBe(true);

      // A reopened Turn completes, but its final result reports no cost: the earlier cost is
      // only part of the cost of the Turn.
      const third = claudeInvocation(await session.start());
      await third.result({ input_tokens: 1, output_tokens: 1 }, 3);
      await third.reopen();
      await third.result({ input_tokens: 1, output_tokens: 1 });
      await third.settle();
      const uncosted = await session.read();
      expect(uncosted.cost.turn?.reading).toMatchObject({
        status: 'partial',
        value: { amount: '1', coverage: { complete: false } },
      });
      expect(uncosted.usage.turn?.reading).toMatchObject({
        status: 'partial',
        value: { uncachedInputTokens: 2, outputTokens: 2 },
      });
      expect(validateTelemetrySnapshot({ ...uncosted, accessRevision: 'access' })).toBe(true);
    } finally {
      await session.close();
    }
  });

  it('keeps a running Turn pending with interim usage and settles a lost Turn as incomplete', async () => {
    const session = await sessionStore('mock');
    try {
      const fact = await session.start();
      const sample = {
        kind: 'usage',
        basis: 'turn-total',
        counters: { inputTokens: 9, outputTokens: 1 },
      } as const;
      await fact({ ...sample, sampleId: 'interim' });
      // The same sample again is deduplicated by the facts owner.
      await fact({ ...sample, sampleId: 'interim' });
      const running = await session.read();
      expect(running.usage.session).toMatchObject({
        status: 'available',
        value: {
          inputTokens: 9,
          coverage: { complete: true, observedTurns: 0, pendingTurns: 1, totalTurns: 1 },
        },
      });
      expect(running.usage.turn?.reading).toMatchObject({
        status: 'available',
        value: { coverage: { complete: true, observedTurns: 0, pendingTurns: 1, totalTurns: 1 } },
      });
      expect(validateTelemetrySnapshot({ ...running, accessRevision: 'access' })).toBe(true);

      await fact({ kind: 'lost', message: 'Execution cannot be confirmed.' });
      const lost = await session.read();
      expect(lost.usage.session).toMatchObject({
        status: 'partial',
        value: { coverage: { complete: false, pendingTurns: 0 } },
      });
      expect(lost.usage.turn?.reading.status).toBe('partial');
      expect(validateTelemetrySnapshot({ ...lost, accessRevision: 'access' })).toBe(true);
    } finally {
      await session.close();
    }
  });

  it('does not complete cumulative usage of a Turn that ended before its final total', async () => {
    const session = await sessionStore('codex');
    try {
      const cumulative = (
        sampleId: string,
        counters: NonNullable<StoredTurn['summary']['usage']>,
        baseline = false,
      ): DriverFact => ({
        kind: 'usage',
        sampleId,
        basis: 'session-cumulative',
        counters,
        ...(baseline ? { baseline } : {}),
      });
      const zero = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0 };
      const completed = await session.start();
      await completed(cumulative('origin', zero, true));
      await completed(cumulative('total', { ...zero, inputTokens: 100, cachedTokens: 60 }));
      await completed({ kind: 'outcome', outcome: 'completed' });
      expect((await session.read()).usage.session).toMatchObject({
        status: 'available',
        value: { inputTokens: 100, uncachedInputTokens: 40 },
      });

      // Interrupted after an interim thread total: nothing proves it was the final one.
      const interrupted = await session.start();
      await interrupted(cumulative('interim', { ...zero, inputTokens: 250, cachedTokens: 120 }));
      await interrupted({ kind: 'outcome', outcome: 'interrupted' });
      const snapshot = await session.read();
      expect(snapshot.usage.session).toMatchObject({
        status: 'partial',
        value: { inputTokens: 250, coverage: { complete: false, pendingTurns: 0 } },
      });
      expect(snapshot.usage.turn?.reading.status).toBe('partial');
      expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'access' })).toBe(true);
    } finally {
      await session.close();
    }
  });

  it('settles a Turn that restart recovery leaves unknown instead of awaiting it forever', async () => {
    const session = await sessionStore('claude');
    try {
      const fact = await session.start();
      await fact({
        kind: 'usage',
        sampleId: 'interim',
        basis: 'turn-total',
        counters: { inputTokens: 5, cachedTokens: 1, cacheWriteTokens: 2, outputTokens: 1 },
      });
      expect((await session.read()).usage.session).toMatchObject({
        status: 'available',
        value: { coverage: { pendingTurns: 1 } },
      });
      await session.restart();
      const recovered = await session.read();
      expect(recovered.usage.session).toMatchObject({
        status: 'partial',
        value: {
          inputTokens: 8,
          coverage: { complete: false, observedTurns: 1, pendingTurns: 0, totalTurns: 1 },
        },
      });
      expect(validateTelemetrySnapshot({ ...recovered, accessRevision: 'access' })).toBe(true);
      // A later restart finds the Turn already settled: no new telemetry revision.
      await session.restart();
      expect((await session.read()).revision).toBe(recovered.revision);
    } finally {
      await session.close();
    }
  });
});

describe('cumulative provider usage in the telemetry ledger', () => {
  /** Antigravity results through the real parser, applied to the in-memory telemetry owner. */
  function antigravityTurn(f: ReturnType<typeof fixture>, index: number, fresh = false) {
    const turn = f.turn(index);
    f.telemetry.start(f.s, turn);
    const protocol = createAntigravityProtocol(
      (fact) => {
        validateDriverFact(fact);
        if (fact.kind === 'usage') {
          f.telemetry.usage(f.s, turn, fact);
        }

        return Promise.resolve();
      },
      'native-conversation-1',
      fresh,
    );

    return async (usage: Record<string, number>) => {
      await protocol.frame({
        event: 'result',
        result: {
          conversation_id: 'native-conversation-1',
          status: 'SUCCESS',
          response: 'ok',
          usage,
        },
      });
      f.telemetry.terminal(f.s, turn);
    };
  }

  it('drops a counter a later cumulative sample omits and keeps later differencing honest', async () => {
    const f = fixture('antigravity');
    f.telemetry.create(f.s);
    await antigravityTurn(
      f,
      1,
      true,
    )({ input_tokens: 100, output_tokens: 10, cache_read_tokens: 50 });
    await antigravityTurn(f, 2)({ input_tokens: 300, output_tokens: 20 });
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.turn?.reading).toMatchObject({
      status: 'partial',
      value: { uncachedInputTokens: 200, outputTokens: 10 },
    });
    // The Session sum is only a lower bound, never a complete total.
    expect(snapshot.usage.session).toMatchObject({
      status: 'partial',
      value: {
        inputTokens: 350,
        uncachedInputTokens: 300,
        cacheReadTokens: 50,
        outputTokens: 20,
        coverage: { complete: false },
      },
    });

    // The baseline lost the counter: a reappearing cache read cannot be differenced.
    await antigravityTurn(f, 3)({ input_tokens: 400, output_tokens: 30, cache_read_tokens: 70 });
    const later = f.telemetry.read(f.s);
    expect(later.usage.turn?.reading).toMatchObject({
      status: 'partial',
      value: { uncachedInputTokens: 100, outputTokens: 10 },
    });
    expect(validateTelemetrySnapshot({ ...later, accessRevision: 'a' })).toBe(true);
  });

  it('never treats a counter going backwards as a complete difference', async () => {
    const f = fixture('antigravity');
    f.telemetry.create(f.s);
    await antigravityTurn(
      f,
      1,
      true,
    )({ input_tokens: 100, output_tokens: 10, cache_read_tokens: 0 });
    await antigravityTurn(f, 2)({ input_tokens: 90, output_tokens: 15, cache_read_tokens: 0 });
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.turn?.reading.status).toBe('partial');
    expect(snapshot.usage.session).toMatchObject({
      status: 'partial',
      value: { coverage: { complete: false } },
    });
    expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'a' })).toBe(true);
  });

  it('reads a ledger persisted before running Turns were tracked', () => {
    const f = fixture('codex');
    f.telemetry.create(f.s);
    const t = f.turn(1);
    // A Session ledger and Turn ledger as written before `running`/`runningTurns` existed.
    f.run(
      'INSERT OR REPLACE INTO telemetry_turns VALUES(?,?,?)',
      t.summary.turnId,
      f.s.snapshot.session.sessionId,
      JSON.stringify({ order: 1, turnId: t.summary.turnId, at: t.summary.createdAt }),
    );
    f.run(
      'INSERT OR REPLACE INTO telemetry_sessions VALUES(?,?)',
      f.s.snapshot.session.sessionId,
      JSON.stringify({
        baselineReady: true,
        revision: 1,
        totalTurns: 1,
        observedUsage: 0,
        observedCost: 0,
        incompleteUsage: 0,
        incompleteCost: 0,
        usage: {},
        usageDimensions: {},
        incompatibleCost: false,
        refresh: { state: 'idle', groups: [] },
      }),
    );
    f.telemetry.usage(f.s, t, {
      kind: 'usage',
      sampleId: 'total',
      basis: 'turn-total',
      counters: { inputTokens: 10, cachedTokens: 4, outputTokens: 2, reasoningTokens: 1 },
    });
    f.telemetry.terminal(f.s, t);
    const snapshot = f.telemetry.read(f.s);
    expect(snapshot.usage.session).toMatchObject({
      status: 'available',
      value: {
        inputTokens: 10,
        uncachedInputTokens: 6,
        coverage: { complete: true, observedTurns: 1, pendingTurns: 0, totalTurns: 1 },
      },
    });
    expect(validateTelemetrySnapshot({ ...snapshot, accessRevision: 'a' })).toBe(true);
  });
});

/** Several Sessions in one in-memory store: one ledger owner, shared account limits. */
function sharedFixture() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  let time = '2026-10-31T12:00:00.000Z';
  const get = (sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args) as Row | undefined;
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  initializeSessionSchema(db, get);
  const sessions = new Map<string, StoredSession>();
  const events: { sessionId: string; kind: string }[] = [];
  const deps = {
    owner: 'test-runtime',
    get,
    all: (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[],
    run,
    now: () => time,
    session: (id: string) => sessions.get(id)!,
    schedulePublication: () => undefined,
    emit: (s: StoredSession, kind: string) => {
      s.snapshot.eventSeq++;
      events.push({ sessionId: s.snapshot.session.sessionId, kind });
    },
  };
  let telemetry = createSessionTelemetry(deps);
  /** A Session of the provider, bound to `account` when it has run a native Turn. */
  function session(providerId: string, account?: string, archived = false) {
    const sessionId = randomUUID();
    const s = {
      ordinal: 0,
      snapshot: { revision: 0, eventSeq: 0, session: { sessionId, providerId } },
    } as StoredSession;
    sessions.set(sessionId, s);
    run(
      'INSERT INTO sessions(id,project,seq,ordinal,data,provider,archived_at) VALUES(?,?,?,?,?,?,?)',
      sessionId,
      'project',
      0,
      0,
      JSON.stringify(s),
      providerId,
      archived ? time : null,
    );
    telemetry.create(s);
    if (account) {
      run(
        'INSERT INTO provider_contexts VALUES(?,?,?,?,?,?)',
        sessionId,
        randomUUID(),
        'workspace',
        1,
        1,
        account,
      );
    }

    return s;
  }

  function turn(s: StoredSession) {
    const t = {
      invocationId: randomUUID(),
      cancelRequested: false,
      summary: { turnId: randomUUID(), state: 'active', createdAt: time },
    } as StoredTurn;
    run(
      'INSERT INTO turns VALUES(?,?,?,?)',
      t.summary.turnId,
      s.snapshot.session.sessionId,
      'active',
      JSON.stringify(t),
    );

    return t;
  }

  return {
    session,
    turn,
    events,
    get telemetry() {
      return telemetry;
    },
    setTime: (next: string) => {
      time = next;
    },
    reopen: () => {
      telemetry = createSessionTelemetry(deps);
    },
  };
}

const claudeWindow = (
  sampleId: string,
  windowId: string,
  used: string,
  windowUpdate = true,
): Extract<DriverFact, { kind: 'measurement'; metric: 'limits' }> => ({
  kind: 'measurement',
  metric: 'limits',
  sampleId,
  ...(windowUpdate ? { windowUpdate: true as const } : {}),
  value: { windows: [{ windowId, scope: 'account', unit: 'percent', used }] },
});
const windowsOf = (reading: Snapshot['limits']) =>
  reading.status === 'unavailable'
    ? undefined
    : Object.fromEntries(reading.value.windows.map((window) => [window.windowId, window.used]));

describe('account limits shared by the Sessions of a provider account', () => {
  it('shows every Session of the account the latest windows and invalidates idle ones too', () => {
    const f = sharedFixture();
    const active = f.session('claude', 'account-a');
    const idle = f.session('claude', 'account-a');
    const neverRun = f.session('claude');
    const otherAccount = f.session('claude', 'account-b');
    const otherProvider = f.session('codex');
    const archived = f.session('claude', 'account-a', true);
    const t = f.turn(active);
    f.telemetry.measurement(active, t, claudeWindow('five', 'five_hour', '20'));
    const idleRevision = f.telemetry.read(idle, 'account-a').revision;

    for (const s of [active, idle, neverRun]) {
      expect(windowsOf(f.telemetry.read(s, 'account-a').limits)).toEqual({ five_hour: '20' });
    }

    // Another account never sees these windows, nor does another provider.
    expect(f.telemetry.read(otherAccount, 'account-b').limits).toMatchObject({
      status: 'unavailable',
      reason: 'NOT_OBSERVED',
    });
    expect(f.telemetry.read(otherProvider, 'account-a').limits.status).toBe('unavailable');
    // A Session bound to account A shows nothing while the provider account is B.
    expect(f.telemetry.read(active, 'account-b').limits.status).toBe('unavailable');
    expect(f.telemetry.read(neverRun, 'account-b').limits.status).toBe('unavailable');

    // One deferred, durable publication per affected Session, each a new revision; an archived
    // Session reads the current state when it is opened.
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    expect(f.events.map((event) => event.sessionId).sort()).toEqual(
      [active, idle, neverRun].map((s) => s.snapshot.session.sessionId).sort(),
    );
    expect(f.events.every((event) => event.kind === 'telemetry')).toBe(true);
    expect(f.telemetry.read(idle, 'account-a').revision).toBeGreaterThan(idleRevision);

    // A newer observation from the idle Session (its refresh) updates the active one too.
    f.setTime('2026-10-31T12:00:20.000Z');
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [claudeWindow('refresh', 'five_hour', '30', false)],
      '2026-10-31T12:00:15.000Z',
    );
    expect(windowsOf(f.telemetry.read(active, 'account-a').limits)).toEqual({ five_hour: '30' });
    expect(windowsOf(f.telemetry.read(archived, 'account-a').limits)).toEqual({ five_hour: '30' });

    // A late reading older than the stored window never replaces it.
    f.setTime('2026-10-31T12:00:10.000Z');
    f.telemetry.measurement(active, t, claudeWindow('late', 'five_hour', '25'));
    expect(windowsOf(f.telemetry.read(idle, 'account-a').limits)).toEqual({ five_hour: '30' });

    // The shared state outlives the module instance that wrote it.
    f.reopen();
    expect(f.telemetry.read(neverRun, 'account-a').limits).toMatchObject({
      observedAt: '2026-10-31T12:00:15.000Z',
      value: { windows: [{ windowId: 'five_hour', used: '30' }] },
    });
  });

  it('publishes a renewed reading only when its values change or it turns fresh again', () => {
    const f = sharedFixture();
    const s = f.session('claude', 'account-a');
    const t = f.turn(s);
    const pending = () =>
      f.telemetry.nextPublicationAt() !== undefined &&
      f.telemetry.nextPublicationAt()! < Date.parse('2026-10-31T12:05:00.000Z');
    f.telemetry.measurement(s, t, claudeWindow('one', 'five_hour', '20'));
    expect(pending()).toBe(true);
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    // The same value observed again only renews freshness (and moves the expiry).
    f.setTime('2026-10-31T12:00:10.000Z');
    f.telemetry.measurement(s, t, claudeWindow('two', 'five_hour', '20'));
    expect(pending()).toBe(false);
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:05:10.000Z'));
    expect(f.telemetry.read(s, 'account-a').limits.observedAt).toBe('2026-10-31T12:00:10.000Z');
    // A new value is published.
    f.setTime('2026-10-31T12:00:20.000Z');
    f.telemetry.measurement(s, t, claudeWindow('three', 'five_hour', '21'));
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:00:20.500Z'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:20.500Z'));
    // Expiry is published, and so is the same value turning fresh again.
    f.setTime('2026-10-31T12:05:20.000Z');
    f.telemetry.publishDue(Date.parse('2026-10-31T12:05:20.000Z'));
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:05:20.500Z'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:05:20.500Z'));
    expect(f.telemetry.nextPublicationAt()).toBeUndefined();
    const before = f.events.length;
    f.setTime('2026-10-31T12:05:30.000Z');
    f.telemetry.measurement(s, t, claudeWindow('four', 'five_hour', '21'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:05:30.500Z'));
    expect(f.events).toHaveLength(before + 1);
  });

  it('never lets a slow refresh read overwrite a native event that arrived while it was in flight', () => {
    const f = sharedFixture();
    const s = f.session('codex', 'account-a');
    const t = f.turn(s);
    // The read is requested at 12:00:05 (its observation time); a native event lands at 12:00:10.
    f.setTime('2026-10-31T12:00:10.000Z');
    f.telemetry.measurement(s, t, claudeWindow('native', 'primary', '50'));
    f.setTime('2026-10-31T12:00:12.000Z');
    f.telemetry.accountObservations(
      'codex',
      'account-a',
      [claudeWindow('read', 'primary', '40', false)],
      '2026-10-31T12:00:05.000Z',
    );
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({
      observedAt: '2026-10-31T12:00:10.000Z',
      value: { windows: [{ windowId: 'primary', used: '50' }] },
    });
  });

  it('keeps native windows when a refresh is admitted and merges them with the refresh read', () => {
    const f = sharedFixture();
    const s = f.session('claude', 'account-a');
    const t = f.turn(s);
    f.telemetry.measurement(s, t, claudeWindow('five', 'five_hour', '20'));
    // Admission of a refresh binds the credential generation: native windows stay.
    f.telemetry.observationFence(s, 'account-a', 'credential-one');
    f.telemetry.refreshState(s, 'queued', ['limits']);
    expect(windowsOf(f.telemetry.read(s, 'account-a').limits)).toEqual({ five_hour: '20' });
    f.setTime('2026-10-31T12:00:05.000Z');
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [claudeWindow('read', 'seven_day', '3', false)],
      '2026-10-31T12:00:05.000Z',
    );
    // A full read drops only windows older than itself that it no longer reports.
    expect(windowsOf(f.telemetry.read(s, 'account-a').limits)).toEqual({ seven_day: '3' });
    f.telemetry.refreshState(s, 'idle', ['limits'], true, 'credential-one');
    // A failed refresh never turns the fresh shared reading stale; it explains a stale one.
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({ freshness: 'fresh' });
    expect(f.telemetry.read(s, 'account-a').limits.reason).toBeUndefined();
    f.setTime('2026-10-31T12:05:05.000Z');
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({
      freshness: 'stale',
      reason: 'REFRESH_FAILED',
    });
    // A later account observation from any Session supersedes the failed refresh.
    f.setTime('2026-10-31T12:05:06.000Z');
    f.telemetry.measurement(s, t, claudeWindow('newer', 'five_hour', '21'));
    // Still stale (its oldest window is), but no longer explained by the failed refresh.
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({ freshness: 'stale' });
    expect(f.telemetry.read(s, 'account-a').limits.reason).toBeUndefined();
  });

  it('shares native limits with an idle Session through the Worker, durably and across restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nevo-shared-limits-'));
    let store = await openSessionStore({ directory, projectId: 'shared-limits' });
    try {
      const create = () =>
        store.call<{ sessionId: string }>({
          op: 'create',
          actor: 'actor',
          input: { requestId: randomUUID(), providerId: 'claude', mode: 'read-only' },
        });
      const { sessionId: active } = await create();
      const { sessionId: idle } = await create();
      const telemetryEvents = async (sessionId: string) =>
        (
          await store.call<{ events: { kind: string }[] }>({ op: 'events', sessionId, after: 0 })
        ).events.filter((event) => event.kind === 'telemetry').length;
      const before = await telemetryEvents(idle);
      const updatedAt = async (sessionId: string) =>
        (
          await store.call<{ snapshot: { session: { updatedAt: string } } }>({
            op: 'snapshot',
            sessionId,
            actor: 'actor',
          })
        ).snapshot.session.updatedAt;
      const idleUpdatedAt = await updatedAt(idle);
      const published = new Promise<void>((resolve) => {
        store.subscribe(idle, resolve);
      });
      const admitted = await store.call<StartAdmission>({
        op: 'start',
        sessionId: active,
        actor: 'actor',
        nativeScope: 'account-a',
        nativeWorkspace: directory,
        input: { requestId: randomUUID(), message: 'limits' },
      });
      await store.call({
        op: 'fact',
        sessionId: active,
        turnId: admitted.turnId,
        invocationId: admitted.invocationId,
        driverSeq: 1,
        fact: claudeWindow('native', 'five_hour', '42'),
      });
      await published;
      expect(await telemetryEvents(idle)).toBe(before + 1);
      // A telemetry publication is not Session activity: the idle Session keeps its place.
      expect(await updatedAt(idle)).toBe(idleUpdatedAt);
      const read = (sessionId: string) =>
        store.call<Snapshot>({ op: 'telemetry', sessionId, expectedScope: 'account-a' });
      expect(windowsOf((await read(idle)).limits)).toEqual({ five_hour: '42' });
      await store.close();
      store = await openSessionStore({ directory, projectId: 'shared-limits' });
      expect(windowsOf((await read(idle)).limits)).toEqual({ five_hour: '42' });
      expect(windowsOf((await read(active)).limits)).toEqual({ five_hour: '42' });
    } finally {
      await store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('automatic account limits refresh in the Session store', () => {
  it('plans only accounts a non-archived Session could show', () => {
    const f = sharedFixture();
    expect(f.telemetry.limitsRefreshPlan('claude', 'account-a')).toEqual({
      eligible: false,
      active: false,
      windows: [],
    });
    const archived = f.session('claude', 'account-a', true);
    const other = f.session('claude', 'account-b');
    f.turn(other);
    f.session('codex');
    // Archived, other-account and other-provider Sessions neither qualify nor make it active.
    expect(
      f.telemetry.limitsRefreshPlan('claude', 'account-a', [
        archived.snapshot.session.sessionId,
        other.snapshot.session.sessionId,
      ]),
    ).toMatchObject({ eligible: false, active: false });
    // A Session that never ran shows the provider's current account: eligible, idle until it
    // is open in a telemetry view or runs a Turn.
    const idle = f.session('claude');
    expect(f.telemetry.limitsRefreshPlan('claude', 'account-a')).toMatchObject({
      eligible: true,
      active: false,
    });
    expect(
      f.telemetry.limitsRefreshPlan('claude', 'account-a', [idle.snapshot.session.sessionId]),
    ).toMatchObject({ eligible: true, active: true });
    f.turn(f.session('claude', 'account-a'));
    expect(f.telemetry.limitsRefreshPlan('claude', 'account-a')).toMatchObject({
      eligible: true,
      active: true,
    });
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [
        {
          ...claudeWindow('read', 'five_hour', '20', false),
          value: {
            windows: [
              {
                windowId: 'five_hour',
                scope: 'account',
                unit: 'percent',
                used: '20',
                resetsAt: '2026-10-31T13:00:00.000Z',
              },
            ],
          },
        },
      ],
      '2026-10-31T12:00:00.000Z',
    );
    expect(f.telemetry.limitsRefreshPlan('claude', 'account-a').windows).toEqual([
      { observedAt: '2026-10-31T12:00:00.000Z', resetsAt: '2026-10-31T13:00:00.000Z' },
    ]);
  });

  it('shares one account read with every Session of the account, once each', () => {
    const f = sharedFixture();
    const sessions = Array.from({ length: 5 }, () => f.session('claude', 'account-a'));
    const other = f.session('claude', 'account-b');
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [claudeWindow('read', 'five_hour', '20', false)],
      '2026-10-31T12:00:00.000Z',
    );
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    expect(f.events.map((event) => event.sessionId).sort()).toEqual(
      sessions.map((s) => s.snapshot.session.sessionId).sort(),
    );
    for (const s of sessions) {
      expect(windowsOf(f.telemetry.read(s, 'account-a').limits)).toEqual({ five_hour: '20' });
    }

    expect(f.telemetry.read(other, 'account-b').limits.status).toBe('unavailable');
    // A read reporting only some windows (Claude's get_usage) updates them and drops nothing.
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [claudeWindow('week', 'seven_day', '40', false)],
      '2026-10-31T12:00:00.000Z',
    );
    f.telemetry.accountObservations(
      'claude',
      'account-a',
      [claudeWindow('partial', 'five_hour', '20')],
      '2026-10-31T12:00:00.000Z',
    );
    expect(windowsOf(f.telemetry.read(sessions[1]!, 'account-a').limits)).toEqual({
      five_hour: '20',
      seven_day: '40',
    });
    // A late event older than the read never replaces it; a newer one does.
    const t = f.turn(sessions[0]!);
    f.setTime('2026-10-31T11:59:59.000Z');
    f.telemetry.measurement(sessions[0]!, t, claudeWindow('late', 'five_hour', '19'));
    expect(windowsOf(f.telemetry.read(sessions[1]!, 'account-a').limits)).toEqual({
      five_hour: '20',
      seven_day: '40',
    });
    f.setTime('2026-10-31T12:00:05.000Z');
    f.telemetry.measurement(sessions[0]!, t, claudeWindow('newer', 'five_hour', '22'));
    expect(windowsOf(f.telemetry.read(sessions[1]!, 'account-a').limits)).toEqual({
      five_hour: '22',
      seven_day: '40',
    });
  });

  it('explains a stale reading with a failed automatic read until a newer observation', () => {
    const f = sharedFixture();
    const s = f.session('claude', 'account-a');
    const t = f.turn(s);
    f.telemetry.measurement(s, t, claudeWindow('one', 'five_hour', '20'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    // A failure while the reading is fresh changes nothing readers see.
    f.setTime('2026-10-31T12:00:30.000Z');
    f.telemetry.accountRefreshFailed('claude', 'account-a');
    expect(f.telemetry.nextPublicationAt()).toBe(Date.parse('2026-10-31T12:05:00.000Z'));
    expect(f.telemetry.read(s, 'account-a').limits.reason).toBeUndefined();
    // Stale (published by the expiry): the failure explains it, the last values are kept.
    f.setTime('2026-10-31T12:06:00.000Z');
    f.telemetry.publishDue(Date.parse('2026-10-31T12:06:00.000Z'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:06:00.500Z'));
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({
      status: 'available',
      freshness: 'stale',
      reason: 'REFRESH_FAILED',
      value: { windows: [{ windowId: 'five_hour', used: '20' }] },
    });
    // Failing again tells nobody anything new.
    const before = f.events.length;
    f.telemetry.accountRefreshFailed('claude', 'account-a');
    f.telemetry.publishDue(Date.parse('2026-10-31T12:06:01.000Z'));
    expect(f.events).toHaveLength(before);
    // A newer observation supersedes the failure.
    f.setTime('2026-10-31T12:07:00.000Z');
    f.telemetry.measurement(s, t, claudeWindow('two', 'five_hour', '20'));
    expect(f.telemetry.read(s, 'account-a').limits).toMatchObject({ freshness: 'fresh' });
    expect(f.telemetry.read(s, 'account-a').limits.reason).toBeUndefined();
    // Without any reading, a failed read is the reason.
    const fresh = f.session('codex', 'account-c');
    f.telemetry.accountRefreshFailed('codex', 'account-c');
    expect(f.telemetry.read(fresh, 'account-c').limits).toMatchObject({
      status: 'unavailable',
      reason: 'REFRESH_FAILED',
    });
  });

  it('republishes a renewed unchanged reading at most every 30 seconds', () => {
    const f = sharedFixture();
    const s = f.session('claude', 'account-a');
    const t = f.turn(s);
    f.telemetry.measurement(s, t, claudeWindow('one', 'five_hour', '20'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:00.500Z'));
    const published = () => f.events.length;
    const before = published();
    for (const [index, time] of ['12:00:10', '12:00:20', '12:00:29'].entries()) {
      f.setTime(`2026-10-31T${time}.000Z`);
      f.telemetry.measurement(s, t, claudeWindow('renew' + index, 'five_hour', '20'));
      f.telemetry.publishDue(Date.parse(`2026-10-31T${time}.500Z`));
    }

    expect(published()).toBe(before);
    f.setTime('2026-10-31T12:00:30.000Z');
    f.telemetry.measurement(s, t, claudeWindow('renew', 'five_hour', '20'));
    f.telemetry.publishDue(Date.parse('2026-10-31T12:00:30.500Z'));
    expect(published()).toBe(before + 1);
    expect(f.telemetry.read(s, 'account-a').limits.observedAt).toBe('2026-10-31T12:00:30.000Z');
  });
});

describe('account limits read without a Session', () => {
  it('projects the shared reading of an account no Session is bound to, with its freshness', () => {
    const f = sharedFixture();
    expect(f.telemetry.accountLimits('antigravity', 'account-g')).toEqual({
      status: 'unavailable',
      freshness: 'unknown',
      reason: 'NOT_OBSERVED',
      refreshable: false,
    });
    const gemini = {
      windowId: 'gemini-5h',
      scope: 'model' as const,
      modelGroup: 'Gemini Models',
      unit: 'percent' as const,
      used: '0.4',
      windowSeconds: 18000,
    };
    f.telemetry.accountObservations(
      'antigravity',
      'account-g',
      [
        {
          kind: 'measurement',
          metric: 'limits',
          sampleId: 'read',
          windowUpdate: true,
          value: { windows: [gemini] },
        },
      ],
      '2026-10-31T12:00:00.000Z',
    );
    expect(f.telemetry.accountLimits('antigravity', 'account-g')).toEqual({
      status: 'available',
      freshness: 'fresh',
      observedAt: '2026-10-31T12:00:00.000Z',
      staleAt: '2026-10-31T12:05:00.000Z',
      source: 'provider-reported',
      refreshable: false,
      value: { windows: [gemini] },
    });
    // Another account (or provider) never sees it.
    expect(f.telemetry.accountLimits('antigravity', 'account-h').status).toBe('unavailable');
    expect(f.telemetry.accountLimits('claude', 'account-g').status).toBe('unavailable');
    // Stale after five minutes; a failed automatic read explains it, the values stay.
    f.setTime('2026-10-31T12:06:00.000Z');
    expect(f.telemetry.accountLimits('antigravity', 'account-g')).toMatchObject({
      freshness: 'stale',
      value: { windows: [gemini] },
    });
    expect(f.telemetry.accountLimits('antigravity', 'account-g').reason).toBeUndefined();
    f.telemetry.accountRefreshFailed('antigravity', 'account-g');
    expect(f.telemetry.accountLimits('antigravity', 'account-g')).toMatchObject({
      freshness: 'stale',
      reason: 'REFRESH_FAILED',
      value: { windows: [gemini] },
    });
  });
});
