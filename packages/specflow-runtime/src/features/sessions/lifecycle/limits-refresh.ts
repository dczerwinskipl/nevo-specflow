/**
 * Automatic refresh of provider account limits: one read per provider account, never per Session.
 * The due time is derived from the stored account reading (restart-safe); only the failure backoff,
 * deferrals and the last attempt are kept in memory.
 */

/**
 * An account with an active viewer (an open telemetry view of, or a running Turn in, a Session
 * that could show it) is read again when its oldest window is older than this.
 */
export const LIMITS_REFRESH_ACTIVE_INTERVAL_MS = 5 * 60_000;
/** An account whose eligible Sessions are all idle (not viewed, no running Turn). */
export const LIMITS_REFRESH_IDLE_INTERVAL_MS = 15 * 60_000;
/**
 * After a window's native reset time, a read is due at each of these offsets until one observes
 * the window after it: the first a few seconds after the reset, the others when the provider has
 * not updated the window yet. Gaps respect the account cooldown.
 */
export const LIMITS_RESET_READ_OFFSETS_MS = [10_000, 40_000, 100_000, 220_000] as const;
/** At least this long between the starts of two reads of one account (the explicit cooldown). */
export const LIMITS_REFRESH_COOLDOWN_MS = 30_000;
/** After a failed read: 1, 2, 4, ... minutes before the next attempt, at most 30. */
export const LIMITS_REFRESH_BACKOFF_MS = 60_000;
export const LIMITS_REFRESH_MAX_BACKOFF_MS = 30 * 60_000;
/** The plan is evaluated again at least this often (new Sessions, viewers, account switches). */
export const LIMITS_REFRESH_PLAN_MS = 60_000;
/** The first plan waits for the Runtime's start (provider discovery runs its probes then). */
export const LIMITS_REFRESH_START_DELAY_MS = 30_000;
/**
 * An open agent picker reads the providers' limits at least this often; each authorized read is a
 * viewer lease of this length, so a closed picker stops counting on its own.
 */
export const LIMITS_PICKER_LEASE_MS = 2 * 60_000;

export interface LimitsRefreshPlan {
  /** A non-archived Session of the provider may project the account (bound to it, or not bound). */
  eligible: boolean;
  /** Such a Session is open in a telemetry view or runs a Turn. */
  active: boolean;
  windows: readonly { observedAt: string; resetsAt?: string }[];
}

export interface LimitsRefreshAttempts {
  /** When the scheduler last asked for a read of the account. */
  lastAttemptAt?: number;
  /** Consecutive failed reads. */
  failures: number;
  /**
   * When the last read that completed without failing started (it observed the account, or found
   * no reading now). The periodic read waits one interval after it as well as after the oldest
   * window's observation: a window a read never updates (an answer that keeps omitting it) stays
   * stale with its real observation time, without a read at every cooldown.
   */
  lastReadAt?: number;
}

/**
 * When the account's next automatic read is due, or `undefined` when none is (no Session could
 * show it). Due: no reading yet; the oldest window older than the account's interval (active or
 * idle); or a window's reset time plus the next {@link LIMITS_RESET_READ_OFFSETS_MS} offset the
 * window was not observed after. Never earlier than the cooldown, a deferral or the failure
 * backoff allows.
 */
export function nextLimitsRefreshAt(
  plan: LimitsRefreshPlan,
  attempts: LimitsRefreshAttempts,
): number | undefined {
  if (!plan.eligible) {
    return undefined;
  }

  const interval = plan.active
    ? LIMITS_REFRESH_ACTIVE_INTERVAL_MS
    : LIMITS_REFRESH_IDLE_INTERVAL_MS;
  const attempted = attempts.lastAttemptAt ?? Number.NEGATIVE_INFINITY;
  let periodic = Number.NEGATIVE_INFINITY;
  let reset = Number.POSITIVE_INFINITY;
  if (plan.windows.length) {
    const observed = plan.windows.map((window) => Date.parse(window.observedAt));
    periodic = Math.min(...observed) + interval;
    plan.windows.forEach((window, index) => {
      if (!window.resetsAt) {
        return;
      }

      // The next offset after both the window's observation and the last attempt: a read that
      // observed nothing (or failed) moves on to the next retry, never repeats the same one.
      const resetAt = Date.parse(window.resetsAt);
      const after = Math.max(observed[index]!, attempted);
      const offset = LIMITS_RESET_READ_OFFSETS_MS.find((value) => resetAt + value > after);
      if (offset !== undefined) {
        reset = Math.min(reset, resetAt + offset);
      }
    });
  }

  // The periodic cadence also counts from the last completed read; reset retries keep their own.
  if (attempts.lastReadAt !== undefined) {
    periodic = Math.max(periodic, attempts.lastReadAt + interval);
  }

  let due = Math.min(periodic, reset);
  if (attempts.lastAttemptAt !== undefined) {
    due = Math.max(due, attempts.lastAttemptAt + LIMITS_REFRESH_COOLDOWN_MS);

    if (attempts.failures > 0) {
      due = Math.max(
        due,
        attempts.lastAttemptAt +
          Math.min(
            LIMITS_REFRESH_BACKOFF_MS * 2 ** (attempts.failures - 1),
            LIMITS_REFRESH_MAX_BACKOFF_MS,
          ),
      );
    }
  }

  return due;
}

/**
 * `observed`: the account was read. `failed`: the read failed (backoff). `deferred`: nothing to
 * read now without a failure (no reading now, or the account changed): one interval later.
 * Either of the first and the third starts the next periodic interval.
 * `skipped`: not started now (cooldown, capacity, stopping): planned again after the cooldown.
 */
export type LimitsReadOutcome = 'observed' | 'failed' | 'deferred' | 'skipped';

/**
 * Plans and starts the automatic reads. `accounts` names each provider whose driver can read its
 * limits now, with its current account; `read` performs one coalesced read of it. One read per
 * account at a time; `stop` ends the schedule and waits for the plans and reads it started.
 */
export function createLimitsRefreshScheduler(deps: {
  accounts(): readonly { providerId: string; account: string }[];
  plan(providerId: string, account: string): Promise<LimitsRefreshPlan>;
  read(providerId: string, account: string): Promise<LimitsReadOutcome>;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const attempts = new Map<string, LimitsRefreshAttempts>();
  const reading = new Map<string, Promise<void>>();
  const planning = new Set<Promise<void>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** The first plan ran: earlier, a wake-up must not shorten the start delay. */
  let started = false;

  function schedule(delayMs: number) {
    if (stopped) {
      return;
    }

    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = undefined;
        const run: Promise<void> = evaluate().finally(() => planning.delete(run));
        planning.add(run);
      },
      Math.max(1000, Math.min(delayMs, LIMITS_REFRESH_PLAN_MS)),
    );
    timer.unref?.();
  }

  /** One plan of every account; never rejects, and always arms the next one. */
  async function evaluate() {
    started = true;
    let next = Number.POSITIVE_INFINITY;
    try {
      for (const { providerId, account } of deps.accounts()) {
        if (stopped) {
          return;
        }

        const key = JSON.stringify([providerId, account]);
        if (reading.has(key)) {
          continue; // Planned again when the read settles.
        }

        let due: number | undefined;
        try {
          due = nextLimitsRefreshAt(
            await deps.plan(providerId, account),
            attempts.get(key) ?? { failures: 0 },
          );
        } catch {
          continue; // A busy or closing store: the next plan asks again.
        }

        if (due === undefined || stopped || reading.has(key)) {
          continue;
        }

        if (due > now()) {
          next = Math.min(next, due);
          continue;
        }

        start(key, providerId, account);
      }
    } catch {
      // The accounts could not be listed: the next plan asks again.
    } finally {
      schedule(next - now());
    }
  }

  function start(key: string, providerId: string, account: string) {
    const state = attempts.get(key) ?? { failures: 0 };
    const startedAt = now();
    state.lastAttemptAt = startedAt;
    attempts.set(key, state);
    const read = Promise.resolve()
      .then(() => deps.read(providerId, account))
      .catch((): LimitsReadOutcome => 'failed')
      .then((outcome) => {
        if (outcome === 'observed' || outcome === 'deferred') {
          state.lastReadAt = startedAt;
        }

        if (outcome === 'failed') {
          state.failures++;
        } else if (outcome !== 'skipped') {
          state.failures = 0;
        }
      })
      .finally(() => {
        reading.delete(key);
        schedule(0);
      });
    reading.set(key, read);
  }

  return {
    start() {
      schedule(LIMITS_REFRESH_START_DELAY_MS);
    },
    /**
     * Plans again soon (a new viewer may make an account due now); never before the first plan,
     * never a read by itself: the plan decides, under the same cooldown, backoff and capacity.
     */
    wake() {
      if (started) {
        schedule(0);
      }
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await Promise.allSettled(planning);
      await Promise.allSettled(reading.values());
    },
  };
}
