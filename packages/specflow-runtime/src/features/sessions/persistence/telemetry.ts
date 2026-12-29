import { createHash } from 'node:crypto';
import {
  PROVIDER_LIMIT_REASON,
  type SessionChange,
  type TelemetrySnapshot,
  type TelemetryMoneyUsage,
  type TelemetryReading,
  type TelemetryContextUsage,
  type TelemetryLimitsUsage,
  type TelemetryGroup,
} from '@nevo/specflow-contracts/sessions';
import type { StoreDatabase } from './database';
import type { DriverFact, StoredAccountLimits, StoredSession, StoredTurn } from './protocol';
import { fail, stable } from './encoding';
import { allowLimitStops, endLimitStopsByReading, limitStoppedSince } from './limit-stops';
import { createProviderLimits } from './provider-limits';
import {
  normalizeTokenUsage,
  usageSemantics,
  type NativeTokens,
  type UsageSemantics,
} from '../providers/usage';

/** Stored counters keep the provider's native meaning; `read` normalizes them. */
type Tokens = NativeTokens;
type Money = Omit<TelemetryMoneyUsage, 'coverage'>;
type Measurement = Extract<DriverFact, { kind: 'measurement' }>;
interface TurnLedger {
  order: number;
  turnId: string;
  at: string;
  usage?: Tokens;
  usageIncomplete?: boolean;
  usageAt?: string;
  cost?: Money;
  costIncomplete?: boolean;
  costAt?: string;
  costBasis?: 'delta' | 'turn-total' | 'session-cumulative';
  /** Started and not yet settled (terminal or unknown): its usage and cost are still awaited. */
  running?: boolean;
  /** An empty Turn total (a reopened round) left the earlier cost short until a new cost sample. */
  costAwaited?: boolean;
}
interface Ledger {
  baselineReady?: boolean;
  revision: number;
  totalTurns: number;
  observedUsage: number;
  observedCost: number;
  incompleteUsage: number;
  incompleteCost: number;
  /** Running Turns, and those of them with usage (cost) so far; absent in older ledgers. */
  runningTurns?: number;
  runningUsage?: number;
  runningCost?: number;
  usage: Tokens;
  usageDimensions: Partial<Record<keyof Tokens, number>>;
  cost?: Money;
  incompatibleCost: boolean;
  usageAt?: string;
  costAt?: string;
  latest?: TurnLedger;
  context?: TelemetryReading<TelemetryContextUsage>;
  contextScope?: string;
  /** This Session's last limits refresh failed at; a later account observation supersedes it. */
  limitsRefreshFailedAt?: string;
  observationFence?: { scope: string; generation: string };
  refresh: TelemetrySnapshot['refresh'];
  refreshOwner?: string;
}
const tokenKeys = [
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'reasoningTokens',
] as const;
const scale = 1_000_000_000_000n;
const PUBLICATION_WINDOW_MS = 500;
const PUBLICATION_BATCH_SIZE = 32;
/** Integer decimal arithmetic preserves the public twelve-place monetary precision. */
function decimal(value: string): bigint {
  if (!/^(0|[1-9][0-9]{0,15})(\.[0-9]{1,12})?$/.test(value)) {
    return fail('SESSION_INPUT_INVALID', 'Invalid telemetry decimal.');
  }

  const [whole, fraction = ''] = value.split('.');

  return BigInt(whole!) * scale + BigInt(fraction.padEnd(12, '0'));
}

function money(value: bigint): string {
  if (value < 0n || value >= 10_000_000_000_000_000n * scale) {
    return fail('SESSION_INPUT_INVALID', 'Telemetry decimal overflow.');
  }

  const fraction = (value % scale).toString().padStart(12, '0').replace(/0+$/, '');

  return (value / scale).toString() + (fraction ? '.' + fraction : '');
}

function safe(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    return fail('SESSION_INPUT_INVALID', 'Telemetry counter overflow.');
  }

  return value;
}

function sameMoney(a: Money, b: Money) {
  return a.currency === b.currency && a.basis === b.basis && a.meaning === b.meaning;
}

/** One Turn's native counters: each observed counter was observed in that single Turn. */
function turnUsage(native: Tokens, semantics: UsageSemantics) {
  const dimensions = Object.fromEntries(
    tokenKeys.filter((key) => native[key] !== undefined).map((key) => [key, 1]),
  );

  return normalizeTokenUsage(native, { dimensions, observedTurns: 1 }, semantics);
}

function unavailable(
  reason: TelemetryReading<never>['reason'] = 'NOT_OBSERVED',
): TelemetryReading<never> {
  return { status: 'unavailable', freshness: 'unknown', reason, refreshable: false };
}

/** Materialized telemetry shares the caller's transaction and existing outbox owner. */
export function createSessionTelemetry(
  deps: StoreDatabase & {
    owner: string;
    now(this: void): string;
    session(this: void, id: string): StoredSession;
    emit(this: void, s: StoredSession, kind: SessionChange['kind'], changes: unknown): void;
    schedulePublication(this: void, due: number): void;
  },
) {
  const { get, all, run, now, emit } = deps;
  const sharedLimits = createProviderLimits({ get, all, run, now });
  const readJson = <T>(sql: string, ...args: string[]): T | undefined => {
    const row = get(sql, ...args);

    return row ? (JSON.parse(String(row.data)) as T) : undefined;
  };

  function load(sessionId: string): Ledger {
    return (
      readJson<Ledger>('SELECT data FROM telemetry_sessions WHERE session=?', sessionId) ?? {
        baselineReady:
          get("SELECT value FROM meta WHERE key='telemetry-migration-phase'")?.value ===
            'publish' ||
          get("SELECT value FROM meta WHERE key='telemetry-migration-done'")?.value === '1',
        revision: 0,
        totalTurns: 0,
        observedUsage: 0,
        observedCost: 0,
        incompleteUsage: 0,
        incompleteCost: 0,
        usage: {},
        usageDimensions: {},
        incompatibleCost: false,
        refresh: { state: 'idle', groups: [] },
      }
    );
  }

  function publish(s: StoredSession, revision: number) {
    run('DELETE FROM telemetry_publications WHERE session=?', s.snapshot.session.sessionId);
    emit(s, 'telemetry', { telemetryRevision: revision });
  }

  function save(s: StoredSession, data: Ledger, deferred = false) {
    const sid = s.snapshot.session.sessionId;
    data.revision = safe(data.revision + 1);
    run('INSERT OR REPLACE INTO telemetry_sessions VALUES(?,?)', sid, JSON.stringify(data));
    if (deferred) {
      const due = Date.parse(now()) + PUBLICATION_WINDOW_MS;
      run('INSERT OR IGNORE INTO telemetry_publications VALUES(?,?)', sid, due);
      deps.schedulePublication(due);
    } else {
      publish(s, data.revision);
    }
  }

  function nextPublicationAt(): number | undefined {
    const row = get('SELECT due FROM telemetry_publications ORDER BY due,session LIMIT 1');
    const due = row ? Number(row.due) : undefined;
    const expiry = sharedLimits.nextExpiry();

    return due === undefined || expiry === undefined ? (due ?? expiry) : Math.min(due, expiry);
  }

  /**
   * Account limits changed (or turned stale) for every Session that may project them: those bound
   * to the account and those not bound to any account yet, which project the provider's current
   * account. Archived Sessions are skipped: they show the current reading when opened. Each gets a
   * deferred publication; authorization stays with each Session's read.
   */
  function invalidateLimits(provider: string, account: string) {
    const due = Date.parse(now()) + PUBLICATION_WINDOW_MS;
    const sessions = all(
      'SELECT s.id FROM sessions s LEFT JOIN provider_contexts c ON c.session=s.id WHERE s.provider=? AND s.archived_at IS NULL AND (c.scope IS NULL OR c.scope=?)',
      provider,
      account,
    );
    for (const row of sessions) {
      run('INSERT OR IGNORE INTO telemetry_publications VALUES(?,?)', String(row.id), due);
    }

    if (sessions.length) {
      deps.schedulePublication(due);
    }
  }

  function publishDue(nowMs: number) {
    for (const { provider, account } of sharedLimits.takeExpired(nowMs)) {
      invalidateLimits(provider, account);
    }

    for (const row of all(
      'SELECT session FROM telemetry_publications WHERE due<=? ORDER BY due,session LIMIT ?',
      nowMs,
      PUBLICATION_BATCH_SIZE,
    )) {
      const sid = String(row.session);
      // Every publication is a new revision: shared account limits change without a ledger write.
      save(deps.session(sid), load(sid));
    }
  }

  function ledger(turn: StoredTurn): TurnLedger {
    return {
      order: Number(
        get('SELECT rowid AS ordinal FROM turns WHERE id=?', turn.summary.turnId)?.ordinal ?? 0,
      ),
      turnId: turn.summary.turnId,
      at: turn.summary.createdAt,
    };
  }

  function update(s: StoredSession, next: TurnLedger, deferred = false) {
    const sid = s.snapshot.session.sessionId;
    const old = readJson<TurnLedger>('SELECT data FROM telemetry_turns WHERE turn=?', next.turnId);
    if (old && stable(old) === stable(next)) {
      return;
    }

    const data = load(sid);
    if (!old) {
      data.totalTurns = safe(data.totalTurns + 1);
    }

    const running = (turn: TurnLedger | undefined, metric?: 'usage' | 'cost') =>
      Number(!!turn?.running && (!metric || !!turn[metric]));
    data.runningTurns = (data.runningTurns ?? 0) + running(next) - running(old);
    data.runningUsage = (data.runningUsage ?? 0) + running(next, 'usage') - running(old, 'usage');
    data.runningCost = (data.runningCost ?? 0) + running(next, 'cost') - running(old, 'cost');
    data.observedUsage += Number(!!next.usage) - Number(!!old?.usage);
    data.incompleteUsage += Number(!!next.usageIncomplete) - Number(!!old?.usageIncomplete);
    data.usageDimensions ??= {};
    for (const key of tokenKeys) {
      data.usageDimensions[key] =
        (data.usageDimensions[key] ?? 0) +
        Number(next.usage?.[key] !== undefined) -
        Number(old?.usage?.[key] !== undefined);
      if (next.usage?.[key] !== undefined || old?.usage?.[key] !== undefined) {
        data.usage[key] = safe(
          (data.usage[key] ?? 0) + (next.usage?.[key] ?? 0) - (old?.usage?.[key] ?? 0),
        );
        if (!data.usageDimensions[key]) {
          delete data.usage[key];
        }
      }
    }

    data.observedCost += Number(!!next.cost) - Number(!!old?.cost);
    data.incompleteCost += Number(!!next.costIncomplete) - Number(!!old?.costIncomplete);
    if (next.cost) {
      data.cost ??= { ...next.cost, amount: '0' };

      if (sameMoney(data.cost, next.cost) && (!old?.cost || sameMoney(data.cost, old.cost))) {
        data.cost.amount = money(
          decimal(data.cost.amount) + decimal(next.cost.amount) - decimal(old?.cost?.amount ?? '0'),
        );
      } else {
        data.incompatibleCost = true;
      }
    }

    if (!data.latest || next.order >= data.latest.order || next.turnId === data.latest.turnId) {
      data.latest = next;
    }

    if (next.usageAt) {
      data.usageAt = next.usageAt;
    }

    if (next.costAt) {
      data.costAt = next.costAt;
    }

    run(
      'INSERT OR REPLACE INTO telemetry_turns VALUES(?,?,?)',
      next.turnId,
      sid,
      JSON.stringify(next),
    );
    save(s, data, deferred);
  }

  function start(s: StoredSession, t: StoredTurn) {
    update(s, { ...ledger(t), running: true });
    const data = load(s.snapshot.session.sessionId);
    if (data.context?.value) {
      data.context = unavailable('NOT_OBSERVED');
      save(s, data);
    }
  }

  function usage(s: StoredSession, t: StoredTurn, f: Extract<DriverFact, { kind: 'usage' }>) {
    if (f.baseline) {
      const sid = s.snapshot.session.sessionId;
      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        sid,
        'usage',
        JSON.stringify(f.counters),
      );
      run('DELETE FROM telemetry_baselines WHERE session=? AND metric=?', sid, 'usage-turn');

      return;
    }

    const old =
      readJson<TurnLedger>('SELECT data FROM telemetry_turns WHERE turn=?', t.summary.turnId) ??
      ledger(t);
    type Counters = NonNullable<StoredTurn['summary']['usage']>;
    const basis = (name: typeof f.basis) =>
      readJson<Counters>(
        'SELECT data FROM usage_basis WHERE invocation=? AND basis=?',
        t.invocationId,
        name,
      ) ?? {};
    // A Turn total is the Turn's complete current state: a counter it omits is no longer known.
    const aggregate = f.basis === 'turn-total' ? {} : basis(f.basis);
    // An empty Turn total announces more work (a reopened round): the cost so far is short of the
    // Turn's cost until the Turn reports cost again.
    if (f.basis === 'turn-total' && !Object.keys(f.counters).length && old.cost) {
      old.costAwaited = true;
    }

    const sid = s.snapshot.session.sessionId;
    const baseline =
      f.basis === 'session-cumulative'
        ? readJson<Counters>(
            'SELECT data FROM telemetry_baselines WHERE session=? AND metric=?',
            sid,
            'usage',
          )
        : undefined;

    if (f.basis === 'session-cumulative') {
      // A counter an earlier sample reported and this one omits is unknown from here on: its
      // earlier difference is no longer this Turn's value, and the new baseline lacks it.
      for (const key of Object.keys({ ...baseline, ...aggregate }) as (keyof Counters)[]) {
        if (f.counters[key] === undefined) {
          delete aggregate[key];
          old.usageIncomplete = true;
        }
      }
    }

    for (const key of Object.keys(f.counters) as (keyof Counters)[]) {
      const value = f.counters[key];
      if (value === undefined) {
        fail('SESSION_INPUT_INVALID', 'Invalid usage counter.');
      }

      safe(value);
      if (f.basis === 'turn-total') {
        aggregate[key] = value;
      } else if (f.basis === 'delta') {
        aggregate[key] = safe((aggregate[key] ?? 0) + value);
      } else {
        const previous = baseline?.[key];
        if (previous !== undefined && value >= previous) {
          aggregate[key] = safe((aggregate[key] ?? 0) + value - previous);
        } else if (!baseline && value === 0) {
          aggregate[key] ??= 0;
        } else {
          old.usageIncomplete = true;
        }
      }
    }

    if (f.basis === 'session-cumulative') {
      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        s.snapshot.session.sessionId,
        'usage',
        JSON.stringify(f.counters),
      );
      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        s.snapshot.session.sessionId,
        'usage-turn',
        JSON.stringify(t.summary.turnId),
      );
    }

    run(
      'INSERT OR REPLACE INTO usage_basis VALUES(?,?,?)',
      t.invocationId,
      f.basis,
      JSON.stringify(aggregate),
    );
    const counters: Counters = {
      ...basis('session-cumulative'),
      ...basis('delta'),
      ...basis('turn-total'),
    };
    const next: Tokens = {};
    for (const key of tokenKeys) {
      const value = counters[key === 'cacheReadTokens' ? 'cachedTokens' : key];
      if (value !== undefined) {
        next[key] = value;
      }
    }

    if (Object.keys(next).length) {
      t.summary.usage = counters;
      old.usage = next;
      old.usageAt = now();
    } else {
      delete t.summary.usage;
      delete old.usage;
    }

    update(s, old, true);
  }

  /** A native push updates only its windows; a full read snapshot also drops absent older ones. */
  function limitsObservation(
    s: StoredSession,
    fact: Extract<Measurement, { metric: 'limits' }>,
    observedAt: string,
    account: string,
    endedLimitStops: readonly string[],
  ) {
    const provider = s.snapshot.session.providerId;
    endLimitStopsByReading(
      { run },
      { turnIds: endedLimitStops, providerId: provider, account, observedAt },
    );
    if (
      sharedLimits.observe(provider, account, fact.value.windows, observedAt, !fact.windowUpdate)
    ) {
      invalidateLimits(provider, account);
    }
  }

  function measurement(
    s: StoredSession,
    t: StoredTurn,
    f: Measurement,
    endedLimitStops: readonly string[] = [],
  ) {
    const sid = s.snapshot.session.sessionId;
    const hash = createHash('sha256').update(stable(f)).digest('hex');
    const sample = get(
      'SELECT hash FROM telemetry_samples WHERE invocation=? AND metric=? AND sample=?',
      t.invocationId,
      f.metric,
      f.sampleId,
    );
    if (sample) {
      if (sample.hash !== hash) {
        fail('SESSION_INPUT_INVALID', 'Telemetry sample changed its meaning.');
      }

      return;
    }

    run(
      'INSERT INTO telemetry_samples VALUES(?,?,?,?)',
      t.invocationId,
      f.metric,
      f.sampleId,
      hash,
    );
    if (f.metric === 'cost' && f.baseline) {
      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        sid,
        'cost',
        JSON.stringify(f.value),
      );
      run('DELETE FROM telemetry_baselines WHERE session=? AND metric=?', sid, 'cost-turn');

      return;
    }

    if (f.metric !== 'cost') {
      const data = load(sid);
      const scope = get('SELECT scope FROM provider_contexts WHERE session=?', sid)?.scope;
      // Historical accounting survives an account switch; current gauges from
      // the old native invocation must not resurrect retired observations.
      if (data.observationFence && data.observationFence.scope !== scope) {
        return;
      }

      if (f.metric === 'limits') {
        // Limits belong to the account the native invocation is bound to.
        if (typeof scope === 'string' && scope) {
          limitsObservation(s, f, now(), scope, endedLimitStops);
        }

        return;
      }

      const observedAt = now();
      // A native occupancy gauge is an observation, not a perpetual claim
      // that the external context remains unchanged after EOF or Runtime exit.
      data.context = {
        status: 'available',
        freshness: 'fresh',
        observedAt,
        staleAt: new Date(Date.parse(observedAt) + 60_000).toISOString(),
        source: 'provider-reported',
        refreshable: false,
        value: f.value,
      };
      data.contextScope = typeof scope === 'string' ? scope : undefined;
      save(s, data, true);

      return;
    }

    const next =
      readJson<TurnLedger>('SELECT data FROM telemetry_turns WHERE turn=?', t.summary.turnId) ??
      ledger(t);
    if (next.costBasis && next.costBasis !== f.basis) {
      fail('SESSION_INPUT_INVALID', 'A Turn cannot mix monetary accounting bases.');
    }

    next.costBasis = f.basis;
    delete next.costAwaited;
    if (f.basis !== 'session-cumulative') {
      // An intervening noncumulative Turn supplies no continuation baseline.
      // Reusing an older native total could count that Turn a second time.
      run('DELETE FROM telemetry_baselines WHERE session=? AND metric=?', sid, 'cost');
    }

    const value: Money = f.value;
    const amount = decimal(value.amount);
    if (f.basis === 'turn-total') {
      next.cost = value;
    } else if (f.basis === 'delta') {
      if (next.cost && !sameMoney(next.cost, value)) {
        fail('SESSION_INPUT_INVALID', 'Incompatible monetary samples.');
      }

      next.cost = { ...value, amount: money(decimal(next.cost?.amount ?? '0') + amount) };
    } else {
      const previous = readJson<Money>(
        'SELECT data FROM telemetry_baselines WHERE session=? AND metric=?',
        sid,
        'cost',
      );
      if (previous && sameMoney(previous, value) && amount >= decimal(previous.amount)) {
        if (next.cost && !sameMoney(next.cost, value)) {
          fail('SESSION_INPUT_INVALID', 'Incompatible monetary samples.');
        }

        next.cost = {
          ...value,
          amount: money(decimal(next.cost?.amount ?? '0') + amount - decimal(previous.amount)),
        };
      } else if (amount !== 0n || previous) {
        next.costIncomplete = true;
      }

      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        sid,
        'cost',
        JSON.stringify(value),
      );
      run(
        'INSERT OR REPLACE INTO telemetry_baselines VALUES(?,?,?)',
        sid,
        'cost-turn',
        JSON.stringify(t.summary.turnId),
      );
    }

    if (next.cost) {
      next.costAt = now();
    }

    update(s, next, true);
  }

  function read(
    s: StoredSession,
    expectedScope?: string,
  ): Omit<TelemetrySnapshot, 'accessRevision'> {
    const data = load(s.snapshot.session.sessionId);
    const ready = data.baselineReady === true;
    // Running Turns are awaited (pending), whatever they reported so far; settled Turns are
    // observed when they reported and missing otherwise.
    const coverage = (observed: number, pending: number, incomplete: number) => ({
      complete: ready && !incomplete && observed + pending === data.totalTurns,
      observedTurns: observed,
      pendingTurns: pending,
      totalTurns: data.totalTurns,
    });
    const reading = <T>(
      value: T | undefined,
      complete: boolean,
      source: 'runtime-aggregate' | 'provider-reported',
      observedAt?: string,
    ): TelemetryReading<T> =>
      value === undefined
        ? unavailable(ready ? 'NOT_OBSERVED' : 'BASELINE_MISSING')
        : {
            status: complete ? 'available' : 'partial',
            freshness: observedAt ? 'fresh' : 'unknown',
            source,
            refreshable: false,
            ...(observedAt ? { observedAt } : {}),
            value,
            ...(!complete ? { reason: 'BASELINE_MISSING' as const } : {}),
          };
    const missingDimensions = Object.values(data.usageDimensions).some(
      (count) => count > 0 && count !== data.observedUsage,
    );
    const semantics = usageSemantics(s.snapshot.session.providerId);
    const sessionUsage = normalizeTokenUsage(
      data.usage,
      { dimensions: data.usageDimensions, observedTurns: data.observedUsage },
      semantics,
    );
    const usageCoverage = coverage(
      data.observedUsage - (data.runningUsage ?? 0),
      data.runningTurns ?? 0,
      data.incompleteUsage + Number(missingDimensions) + Number(sessionUsage.incomplete),
    );
    const costCoverage = coverage(
      data.observedCost - (data.runningCost ?? 0),
      data.runningTurns ?? 0,
      data.incompleteCost + Number(data.incompatibleCost),
    );
    const latest = data.latest;
    const latestUsage = latest?.usage && turnUsage(latest.usage, semantics);
    const latestUsageComplete = !latest?.usageIncomplete && !latestUsage?.incomplete;
    // The latest Turn may still be running: what it reported so far is awaited, not final.
    const turnCoverage = latest?.running
      ? { observedTurns: 0, pendingTurns: 1, totalTurns: 1 }
      : { observedTurns: 1, pendingTurns: 0, totalTurns: 1 };
    const projectGauge = <T>(value: TelemetryReading<T> | undefined): TelemetryReading<T> => {
      if (!value) {
        return unavailable('NOT_SUPPORTED');
      }

      return value.staleAt && value.staleAt <= now() ? { ...value, freshness: 'stale' } : value;
    };

    return {
      sessionId: s.snapshot.session.sessionId,
      revision: data.revision,
      eventSeq: s.snapshot.eventSeq,
      usage: {
        session: reading(
          ready && data.observedUsage
            ? { ...sessionUsage.usage, coverage: usageCoverage }
            : undefined,
          usageCoverage.complete,
          'runtime-aggregate',
          data.usageAt,
        ),
        ...(latest
          ? {
              turn: {
                turnId: latest.turnId,
                reading: reading(
                  latestUsage
                    ? {
                        ...latestUsage.usage,
                        coverage: {
                          complete: latestUsageComplete,
                          ...turnCoverage,
                        },
                      }
                    : undefined,
                  latestUsageComplete,
                  'provider-reported',
                  latest.usageAt,
                ),
              },
            }
          : {}),
      },
      cost: {
        session: reading(
          ready && data.cost ? { ...data.cost, coverage: costCoverage } : undefined,
          costCoverage.complete,
          'runtime-aggregate',
          data.costAt,
        ),
        ...(latest
          ? {
              turn: {
                turnId: latest.turnId,
                reading: reading(
                  latest.cost
                    ? {
                        ...latest.cost,
                        coverage: {
                          complete: !latest.costIncomplete,
                          ...turnCoverage,
                        },
                      }
                    : undefined,
                  !latest.costIncomplete,
                  'provider-reported',
                  latest.costAt,
                ),
              },
            }
          : {}),
      },
      context:
        expectedScope === undefined || data.contextScope !== expectedScope
          ? unavailable('NOT_OBSERVED')
          : projectGauge(data.context),
      limits: limitsReading(s, data, expectedScope),
      refresh: data.refresh,
    };
  }

  /**
   * A Session reads the shared limits of the provider's current account (`expectedScope`), unless
   * it is bound to another account: then it has none, never the other account's windows.
   */
  function limitsReading(
    s: StoredSession,
    data: Ledger,
    expectedScope: string | undefined,
  ): TelemetryReading<TelemetryLimitsUsage> {
    const bound = get(
      'SELECT scope FROM provider_contexts WHERE session=?',
      s.snapshot.session.sessionId,
    )?.scope;
    if (!expectedScope || (bound !== undefined && bound !== expectedScope)) {
      return unavailable('NOT_OBSERVED');
    }

    return accountLimits(s.snapshot.session.providerId, expectedScope, data.limitsRefreshFailedAt);
  }

  /**
   * The shared limits of an account as one reading, for a Session or without one (the agent
   * picker). `sessionFailedAt`: the Session's own explicit refresh failed then.
   */
  function accountLimits(
    provider: string,
    account: string,
    sessionFailedAt?: string,
  ): TelemetryReading<TelemetryLimitsUsage> {
    const shared = sharedLimits.read(provider, account);
    // This Session's explicit refresh, or the account's automatic one, whichever failed last.
    const failures = [sessionFailedAt, sharedLimits.failedAt(provider, account)].filter(
      (value): value is string => value !== undefined,
    );
    const failedAt = failures.sort().at(-1);
    if (!shared) {
      return failedAt ? unavailable('REFRESH_FAILED') : unavailable('NOT_OBSERVED');
    }

    const { latestAt, ...reading } = shared;

    // A failed refresh explains a stale reading only: a fresh shared reading stays
    // fresh, and any later account observation supersedes the failure.
    return reading.freshness === 'stale' && failedAt && latestAt <= failedAt
      ? { ...reading, reason: 'REFRESH_FAILED' }
      : reading;
  }

  function migrate(): { done: boolean } {
    // Only indexed unfinished refresh records are visited. A live request owned by
    // this Worker must never be mistaken for a refresh orphaned by the old owner.
    const orphaned = all(
      "SELECT session,data FROM telemetry_sessions WHERE json_extract(data,'$.refresh.state')!='idle' AND coalesce(json_extract(data,'$.refreshOwner'),'')!=? ORDER BY session LIMIT 100",
      deps.owner,
    );
    for (const row of orphaned) {
      const data = JSON.parse(String(row.data)) as Ledger;
      refreshState(deps.session(String(row.session)), 'idle', data.refresh.groups, true);
    }

    if (orphaned.length) {
      return { done: false };
    }

    if (get("SELECT value FROM meta WHERE key='telemetry-migration-done'")?.value === '1') {
      return { done: true };
    }

    if (get("SELECT value FROM meta WHERE key='telemetry-migration-phase'")?.value === 'publish') {
      const after = String(
        get("SELECT value FROM meta WHERE key='telemetry-migration-publish'")?.value ?? '',
      );
      const rows = all(
        'SELECT session,data FROM telemetry_sessions WHERE session>? ORDER BY session LIMIT 100',
        after,
      );
      for (const row of rows) {
        const data = JSON.parse(String(row.data)) as Ledger;
        if (data.baselineReady) {
          continue;
        }

        data.baselineReady = true;
        save(deps.session(String(row.session)), data);
      }

      if (rows.length) {
        run(
          "INSERT OR REPLACE INTO meta VALUES('telemetry-migration-publish',?)",
          String(rows.at(-1)!.session),
        );
      }

      if (rows.length < 100) {
        run("INSERT OR REPLACE INTO meta VALUES('telemetry-migration-done','1')");

        return { done: true };
      }

      return { done: false };
    }

    const cursor = Number(
      get("SELECT value FROM meta WHERE key='telemetry-migration-cursor'")?.value ?? 0,
    );
    let highWater = get("SELECT value FROM meta WHERE key='telemetry-migration-high-water'")?.value;
    if (highWater === undefined) {
      highWater = String(
        get('SELECT rowid AS ordinal FROM turns ORDER BY rowid DESC LIMIT 1')?.ordinal ?? 0,
      );
      run("INSERT INTO meta VALUES('telemetry-migration-high-water',?)", highWater);
    }

    const rows = all(
      'SELECT rowid AS cursor,session,data FROM turns WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 100',
      cursor,
      Number(highWater),
    );
    for (const row of rows) {
      const t = JSON.parse(String(row.data)) as StoredTurn;
      // A ledger already written by a concurrent live fact wins over legacy data.
      if (!get('SELECT turn FROM telemetry_turns WHERE turn=?', t.summary.turnId)) {
        const next = ledger(t);
        const legacy = t.summary.usage as Record<string, number> | undefined;
        if (legacy && Object.keys(legacy).length) {
          next.usage = {};
          for (const key of tokenKeys) {
            const value = legacy[key === 'cacheReadTokens' ? 'cachedTokens' : key] ?? legacy[key];
            if (value !== undefined) {
              next.usage[key] = safe(value);
            }
          }

          next.usageIncomplete = true; // v1 did not retain accounting coverage.
        }

        update(deps.session(String(row.session)), next);
      }
    }

    if (rows.length) {
      run(
        "UPDATE meta SET value=? WHERE key='telemetry-migration-cursor'",
        String(rows.at(-1)!.cursor),
      );
    }

    if (rows.length < 100) {
      run("INSERT OR REPLACE INTO meta VALUES('telemetry-migration-phase','publish')");
    }

    return { done: false };
  }

  /** Settles a Turn's telemetry once it is terminal or unknown: nothing more is awaited. */
  function terminal(s: StoredSession, t: StoredTurn) {
    const sid = s.snapshot.session.sessionId;
    if (t.summary.state === 'terminal' && t.summary.error?.reason === PROVIDER_LIMIT_REASON) {
      const scope = get('SELECT scope FROM provider_contexts WHERE session=?', sid)?.scope;
      if (typeof scope === 'string') {
        sharedLimits.disallow(s.snapshot.session.providerId, scope);
      }
    }

    for (const metric of ['usage', 'cost']) {
      const supplyingTurn = readJson<string>(
        'SELECT data FROM telemetry_baselines WHERE session=? AND metric=?',
        sid,
        metric + '-turn',
      );
      if (supplyingTurn !== t.summary.turnId) {
        run(
          'DELETE FROM telemetry_baselines WHERE session=? AND metric IN (?,?)',
          sid,
          metric,
          metric + '-turn',
        );
      }
    }

    // A settled Turn awaits nothing: usage or cost it never reported is missing from now on. An
    // unknown Turn may have consumed more than it reported: what it reported is a lower bound.
    // So may a Turn that did not complete: a session-cumulative total is only a running sample,
    // and without the completed Turn nothing guarantees it was the final one (a Codex Turn
    // interrupted after an interim total, a reopened Claude round that never reached its result).
    const settled = readJson<TurnLedger>(
      'SELECT data FROM telemetry_turns WHERE turn=?',
      t.summary.turnId,
    );
    const unknown = t.summary.state === 'unknown';
    const unfinished =
      unknown || (t.summary.state === 'terminal' && t.summary.outcome !== 'completed');
    if (settled && (settled.running || unknown)) {
      delete settled.running;
      if (unknown) {
        settled.usageIncomplete = true;
        settled.costIncomplete = true;
      } else if (unfinished) {
        const bases = all('SELECT basis FROM usage_basis WHERE invocation=?', t.invocationId).map(
          (row) => String(row.basis),
        );
        if (bases.length && bases.every((basis) => basis === 'session-cumulative')) {
          settled.usageIncomplete = true;
        }

        if (settled.costBasis === 'session-cumulative') {
          settled.costIncomplete = true;
        }
      }

      if (settled.costAwaited) {
        delete settled.costAwaited;
        settled.costIncomplete = true;
      }

      update(s, settled, true); // published once, below
    }

    // Measurements are already durable before terminal publication, in this transaction path.
    const data = load(s.snapshot.session.sessionId);
    save(s, data);
  }

  function create(s: StoredSession) {
    const data = load(s.snapshot.session.sessionId);
    data.baselineReady = true;
    run(
      'INSERT OR REPLACE INTO telemetry_sessions VALUES(?,?)',
      s.snapshot.session.sessionId,
      JSON.stringify(data),
    );
  }

  function refreshState(
    s: StoredSession,
    state: 'queued' | 'running' | 'idle',
    groups: TelemetryGroup[],
    failed = false,
    expectedGeneration?: string,
  ) {
    const data = load(s.snapshot.session.sessionId);
    if (
      expectedGeneration !== undefined &&
      data.observationFence?.generation !== expectedGeneration
    ) {
      return;
    }

    data.refresh = { state, groups: state === 'idle' ? [] : groups };
    data.refreshOwner = deps.owner;
    if (state === 'queued' && groups.includes('limits')) {
      delete data.limitsRefreshFailedAt; // A failure describes this Session's previous refresh.
    }

    if (failed) {
      if (groups.includes('context')) {
        data.context = {
          ...(data.context ?? unavailable()),
          freshness: data.context?.value ? 'stale' : 'unknown',
          reason: 'REFRESH_FAILED',
        };
      }

      if (groups.includes('limits')) {
        data.limitsRefreshFailedAt = now();
      }
    }

    save(s, data);
  }

  /**
   * The Sessions that may project an account's limits (the fan-out set of
   * {@link invalidateLimits}), as a SQL condition on `s`. An automatic refresh runs only for an
   * account that has one.
   */
  const LIMITS_VIEWERS =
    'FROM sessions s LEFT JOIN provider_contexts c ON c.session=s.id WHERE s.provider=? AND s.archived_at IS NULL AND (c.scope IS NULL OR c.scope=?)';

  /**
   * What an automatic refresh of the account is planned from; nothing is written. `active`: one
   * of its Sessions is open in a telemetry view (`watched`) or runs a Turn.
   */
  function limitsRefreshPlan(provider: string, account: string, watched: readonly string[] = []) {
    const eligible = get(`SELECT 1 AS found ${LIMITS_VIEWERS} LIMIT 1`, provider, account);
    const active =
      eligible !== undefined &&
      get(
        `SELECT 1 AS found ${LIMITS_VIEWERS} AND (s.id IN (SELECT value FROM json_each(?)) OR EXISTS (SELECT 1 FROM turns t WHERE t.session=s.id AND t.state NOT IN ('terminal','unknown'))) LIMIT 1`,
        provider,
        account,
        JSON.stringify(watched),
      ) !== undefined;

    return {
      eligible: eligible !== undefined,
      active,
      windows: sharedLimits.windows(provider, account),
    };
  }

  /**
   * An automatic, account-scoped read: a full snapshot of the account's windows, or, when the
   * provider's read reports only some of them (`windowUpdate`), an update of those windows.
   */
  function accountObservations(
    provider: string,
    account: string,
    measurements: readonly Measurement[],
    observedAt: string,
    endedLimitStops: readonly string[] = [],
  ) {
    if (
      !account ||
      account.length > 1024 ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(observedAt) ||
      !Number.isFinite(Date.parse(observedAt)) ||
      Date.parse(observedAt) > Date.parse(now())
    ) {
      fail('SESSION_INPUT_INVALID', 'Invalid account limits observation.');
    }

    endLimitStopsByReading(
      { run },
      { turnIds: endedLimitStops, providerId: provider, account, observedAt },
    );

    for (const f of measurements) {
      if (f.metric !== 'limits') {
        fail('SESSION_INPUT_INVALID', 'An account refresh reports account limits only.');
      }

      if (sharedLimits.observe(provider, account, f.value.windows, observedAt, !f.windowUpdate)) {
        invalidateLimits(provider, account);
      }
    }
  }

  /** An account's limits without a Session, with the owner's permission in force. */
  function storedAccountLimits(provider: string, account: string): StoredAccountLimits {
    const allowed = sharedLimits.allowed(provider, account);

    return {
      reading: accountLimits(provider, account),
      ...(allowed ? { allowed } : {}),
    };
  }

  /**
   * The owner allows starts on the account although its limit is reached. False, and nothing
   * changes, when a limit stopped a Turn of it since `at`: that stop is newer than the permission.
   */
  function accountLimitAllowed(
    provider: string,
    account: string,
    at: string,
    until: string,
  ): boolean {
    if (!account || !(Date.parse(until) > Date.parse(at))) {
      fail('SESSION_INPUT_INVALID', 'Invalid permission to start at a reached limit.');
    }

    if (limitStoppedSince({ get }, { providerId: provider, account, at })) {
      return false;
    }

    allowLimitStops({ run }, { providerId: provider, account, at });
    sharedLimits.allow(provider, account, at, until);

    return true;
  }

  function accountRefreshFailed(provider: string, account: string) {
    if (sharedLimits.fail(provider, account)) {
      invalidateLimits(provider, account);
    }
  }

  function observationFence(s: StoredSession, scope: string, generation: string) {
    if (!scope || !generation || scope.length > 1024 || generation.length > 1024) {
      fail('SESSION_INPUT_INVALID', 'Invalid telemetry binding.');
    }

    const data = load(s.snapshot.session.sessionId);
    if (data.observationFence?.scope === scope && data.observationFence.generation === generation) {
      return;
    }

    // Shared account limits are keyed by account: a new binding retires nothing of them.
    data.observationFence = { scope, generation };
    if (data.contextScope !== scope) {
      data.context = unavailable('NOT_OBSERVED');
    }

    save(s, data);
  }

  function observationBinding(s: StoredSession) {
    return load(s.snapshot.session.sessionId).observationFence;
  }

  function retireObservations(
    s: StoredSession,
    scope: string,
    generation: string,
    expectedFence: Ledger['observationFence'],
  ) {
    const current = observationBinding(s);
    if (
      current?.scope !== expectedFence?.scope ||
      current?.generation !== expectedFence?.generation
    ) {
      return false;
    }

    observationFence(s, scope, generation);
    refreshState(s, 'idle', [], false, generation);

    return true;
  }

  /** The context gauge's expiry; shared account limits expire through `publishDue`. */
  function expiryDeadline(s: StoredSession): number | undefined {
    const { context } = load(s.snapshot.session.sessionId);

    return context?.freshness === 'fresh' && context.staleAt
      ? Date.parse(context.staleAt)
      : undefined;
  }

  function expire(s: StoredSession) {
    const data = load(s.snapshot.session.sessionId);
    const context = data.context;
    if (context?.freshness !== 'fresh' || !context.staleAt || context.staleAt > now()) {
      return false;
    }

    context.freshness = 'stale';
    save(s, data);

    return true;
  }

  return {
    create,
    start,
    usage,
    measurement,
    read,
    migrate,
    terminal,
    refreshState,
    observationFence,
    observationBinding,
    limitsRefreshPlan,
    accountLimits,
    storedAccountLimits,
    accountLimitAllowed,
    withdrawLimitPermission: sharedLimits.withdraw,
    accountObservations,
    accountRefreshFailed,
    retireObservations,
    expire,
    expiryDeadline,
    nextPublicationAt,
    publishDue,
  };
}
