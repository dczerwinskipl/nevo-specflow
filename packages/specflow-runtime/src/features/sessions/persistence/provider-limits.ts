import type {
  TelemetryLimitWindow,
  TelemetryLimitsUsage,
  TelemetryReading,
} from '@nevo/specflow-contracts/sessions';
import type { StoreDatabase } from './database';
import { stable } from './encoding';
import type { StoredAccountLimits } from './protocol';

/**
 * An account observation is fresh for five minutes after it was observed (the active automatic
 * refresh interval); the reading always shows its real observation time.
 */
export const LIMITS_FRESH_MS = 5 * 60_000;
/**
 * A renewed reading of unchanged values is republished at most this often per account, so an open
 * view's observation time lags by at most this much and never reaches the reading's stale time.
 */
export const LIMITS_RENEWAL_PUBLISH_MS = 30_000;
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
  /**
   * The observation time readers were last told of, per account (`provider`, `account`). Kept in
   * memory: after a restart the first renewal of an account is published once.
   */
  const published = new Map<string, string>();
  const key = (provider: string, account: string) => JSON.stringify([provider, account]);

  /** What readers see of the account: its window values and whether the reading is fresh. */
  function visible(provider: string, account: string) {
    const reading = read(provider, account);

    return reading && stable([reading.value?.windows, reading.freshness === 'fresh']);
  }

  /**
   * Upserts the windows; a full snapshot also drops older windows it no longer reports. Returns
   * whether readers are to be told: a window value changed, a stale (or absent) reading turned
   * fresh, or a renewal of the same values moved the reading's observation time by at least
   * {@link LIMITS_RENEWAL_PUBLISH_MS} since readers were last told. Other renewals only move the
   * reading's freshness and its expiry.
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

    const readingAt = read(provider, account)?.observedAt;
    const told = published.get(key(provider, account));
    if (
      visible(provider, account) === before &&
      (readingAt === undefined ||
        (told !== undefined &&
          Date.parse(readingAt) - Date.parse(told) < LIMITS_RENEWAL_PUBLISH_MS))
    ) {
      return false;
    }

    if (readingAt === undefined) {
      published.delete(key(provider, account));
    } else {
      published.set(key(provider, account), readingAt);
    }

    return true;
  }

  /**
   * An automatic refresh of the account failed. Its readers are told when that explains their
   * reading: a stale or absent one, not already explained by an earlier failure. A later
   * observation of the account supersedes the failure.
   */
  function fail(provider: string, account: string): boolean {
    const failedAt = now();
    const reading = read(provider, account);
    const previous = failureOf(provider, account);
    run(
      'INSERT OR REPLACE INTO provider_limit_failures VALUES(?,?,?)',
      provider,
      account,
      failedAt,
    );
    if (reading?.freshness === 'fresh') {
      return false;
    }

    return previous === undefined || (reading !== undefined && previous < reading.latestAt);
  }

  function failureOf(provider: string, account: string): string | undefined {
    const value = get(
      'SELECT failed_at FROM provider_limit_failures WHERE provider=? AND account=?',
      provider,
      account,
    )?.failed_at;

    return typeof value === 'string' ? value : undefined;
  }

  /** Each window's observation and native reset time: what an automatic refresh is planned from. */
  function windows(provider: string, account: string) {
    return all(
      'SELECT observed_at,data FROM provider_limits WHERE provider=? AND account=?',
      provider,
      account,
    ).map((row) => {
      const window = JSON.parse(String(row.data)) as TelemetryLimitWindow;

      return {
        observedAt: String(row.observed_at),
        ...(window.resetsAt ? { resetsAt: window.resetsAt } : {}),
      };
    });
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

  /** The owner allowed starts on the account at `at`, until `until`, although its limit is reached. */
  function allow(provider: string, account: string, at: string, until: string): void {
    run(
      'INSERT OR REPLACE INTO provider_limit_permissions VALUES(?,?,?,?)',
      provider,
      account,
      at,
      until,
    );
  }

  /** The owner takes back the permission given at `at`; a newer one stays. */
  function withdraw(provider: string, at: string): void {
    run('DELETE FROM provider_limit_permissions WHERE provider=? AND at=?', provider, at);
  }

  /** Takes the permission back: the provider stopped a Turn of the account on a limit again. */
  function disallow(provider: string, account: string): void {
    run('DELETE FROM provider_limit_permissions WHERE provider=? AND account=?', provider, account);
  }

  /** The owner's permission while it is in force; absent without one. */
  function allowed(provider: string, account: string): StoredAccountLimits['allowed'] {
    const row = get(
      'SELECT at,until FROM provider_limit_permissions WHERE provider=? AND account=?',
      provider,
      account,
    );

    return row && Date.parse(String(row.until)) > Date.parse(now())
      ? { at: String(row.at), until: String(row.until) }
      : undefined;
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

  return {
    observe,
    fail,
    failedAt: failureOf,
    windows,
    read,
    allow,
    withdraw,
    disallow,
    allowed,
    nextExpiry,
    takeExpired,
  };
}
