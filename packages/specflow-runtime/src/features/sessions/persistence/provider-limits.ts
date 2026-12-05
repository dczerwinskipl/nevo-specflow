import type {
  TelemetryLimitWindow,
  TelemetryLimitsUsage,
  TelemetryReading,
} from '@nevo/specflow-contracts/sessions';
import type { StoreDatabase } from './database';
import { stable } from './encoding';

/** An account observation is a gauge: it is fresh for one minute after it was observed. */
const LIMITS_FRESH_MS = 60_000;
const MAX_WINDOWS = 16;

/**
 * The single owner of provider account limits, shared by every Session of one provider account.
 *
 * Rows are keyed by provider, opaque account scope and native window: a credential generation
 * never keys them. Each window keeps its own observation time, and an older reading never replaces
 * a newer one. The account scope stays inside the Session store.
 */
export function createProviderLimits(deps: StoreDatabase & { now(this: void): string }) {
  const { get, all, run, now } = deps;

  /** What readers see of the account: its window values and whether the reading is fresh. */
  function visible(provider: string, account: string) {
    const reading = read(provider, account);

    return reading && stable([reading.value?.windows, reading.freshness === 'fresh']);
  }

  /**
   * Upserts the windows; a full snapshot also drops older windows it no longer reports. Returns
   * whether readers see a change: a window value, or a stale (or absent) reading turning fresh. A
   * newer observation of the same values only renews the reading's freshness and its expiry.
   */
  function observe(
    provider: string,
    account: string,
    windows: readonly TelemetryLimitWindow[],
    observedAt: string,
    snapshot: boolean,
  ): boolean {
    const before = visible(provider, account);
    // The latest full snapshot is the account's complete state at its time: an observation older
    // than it, of any window, is superseded (a window the snapshot dropped stays dropped).
    const watermark = get(
      'SELECT observed_at FROM provider_limit_snapshots WHERE provider=? AND account=?',
      provider,
      account,
    )?.observed_at;
    if (typeof watermark === 'string' && observedAt < watermark) {
      return false;
    }

    if (snapshot) {
      run(
        'INSERT OR REPLACE INTO provider_limit_snapshots VALUES(?,?,?)',
        provider,
        account,
        observedAt,
      );
    }

    let changed = false;
    for (const window of windows) {
      const stored = get(
        'SELECT observed_at,data FROM provider_limits WHERE provider=? AND account=? AND window=?',
        provider,
        account,
        window.windowId,
      );
      if (stored && String(stored.observed_at) > observedAt) {
        continue; // A late, older reading of this window.
      }

      const data = stable(window);
      if (stored && String(stored.observed_at) === observedAt && String(stored.data) === data) {
        continue;
      }

      run(
        'INSERT OR REPLACE INTO provider_limits VALUES(?,?,?,?,?)',
        provider,
        account,
        window.windowId,
        observedAt,
        data,
      );
      changed = true;
    }

    if (snapshot) {
      const reported = new Set(windows.map((window) => window.windowId));
      for (const row of all(
        'SELECT window FROM provider_limits WHERE provider=? AND account=? AND observed_at<?',
        provider,
        account,
        observedAt,
      )) {
        if (!reported.has(String(row.window))) {
          run(
            'DELETE FROM provider_limits WHERE provider=? AND account=? AND window=?',
            provider,
            account,
            String(row.window),
          );
          changed = true;
        }
      }
    }

    if (!changed) {
      return false;
    }

    const count = Number(
      get(
        'SELECT count(*) AS count FROM provider_limits WHERE provider=? AND account=?',
        provider,
        account,
      )?.count ?? 0,
    );
    if (count > MAX_WINDOWS) {
      // A bounded account reading never fails the native fact that grew it: the least recently
      // observed windows give way.
      run(
        'DELETE FROM provider_limits WHERE rowid IN (SELECT rowid FROM provider_limits WHERE provider=? AND account=? ORDER BY observed_at,window LIMIT ?)',
        provider,
        account,
        count - MAX_WINDOWS,
      );
    }

    // The reading turns stale when its oldest window does; that instant invalidates its readers.
    const staleAt = staleAtOf(provider, account);
    if (staleAt !== undefined && staleAt > Date.parse(now())) {
      run(
        'INSERT OR REPLACE INTO provider_limit_expiries VALUES(?,?,?)',
        provider,
        account,
        staleAt,
      );
    } else {
      run('DELETE FROM provider_limit_expiries WHERE provider=? AND account=?', provider, account);
    }

    return visible(provider, account) !== before;
  }

  function staleAtOf(provider: string, account: string): number | undefined {
    const oldest = get(
      'SELECT min(observed_at) AS oldest FROM provider_limits WHERE provider=? AND account=?',
      provider,
      account,
    )?.oldest;

    return typeof oldest === 'string' ? Date.parse(oldest) + LIMITS_FRESH_MS : undefined;
  }

  /** The account's windows as one reading: observed at, and stale with, its oldest window. */
  function read(
    provider: string,
    account: string,
  ): (TelemetryReading<TelemetryLimitsUsage> & { latestAt: string }) | undefined {
    const rows = all(
      'SELECT observed_at,data FROM provider_limits WHERE provider=? AND account=? ORDER BY window',
      provider,
      account,
    );
    if (!rows.length) {
      return undefined;
    }

    const times = rows.map((row) => String(row.observed_at)).sort();
    const observedAt = times[0]!;
    const staleAt = new Date(Date.parse(observedAt) + LIMITS_FRESH_MS).toISOString();

    return {
      status: 'available',
      freshness: staleAt <= now() ? 'stale' : 'fresh',
      observedAt,
      staleAt,
      source: 'provider-reported',
      refreshable: false,
      value: {
        windows: rows.map((row) => JSON.parse(String(row.data)) as TelemetryLimitWindow),
      },
      latestAt: times.at(-1)!,
    };
  }

  function nextExpiry(): number | undefined {
    const row = get('SELECT due FROM provider_limit_expiries ORDER BY due LIMIT 1');

    return row ? Number(row.due) : undefined;
  }

  /** Removes and returns the accounts whose reading turned stale by `nowMs`. */
  function takeExpired(nowMs: number): { provider: string; account: string }[] {
    const rows = all(
      'SELECT provider,account FROM provider_limit_expiries WHERE due<=? ORDER BY due',
      nowMs,
    );
    for (const row of rows) {
      run(
        'DELETE FROM provider_limit_expiries WHERE provider=? AND account=?',
        String(row.provider),
        String(row.account),
      );
    }

    return rows.map((row) => ({ provider: String(row.provider), account: String(row.account) }));
  }

  return { observe, read, nextExpiry, takeExpired };
}
