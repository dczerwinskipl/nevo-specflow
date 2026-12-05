import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLimitsRefreshScheduler,
  LIMITS_REFRESH_ACTIVE_INTERVAL_MS,
  LIMITS_REFRESH_IDLE_INTERVAL_MS,
  LIMITS_REFRESH_START_DELAY_MS,
  nextLimitsRefreshAt,
  type LimitsReadOutcome,
  type LimitsRefreshPlan,
} from './limits-refresh';

const at = (time: string) => Date.parse(`2026-12-05T${time}Z`);
const iso = (time: string) => new Date(at(time)).toISOString();

describe('automatic account limits refresh policy', () => {
  it('is due without a reading, and an interval after the oldest window otherwise', () => {
    expect(
      nextLimitsRefreshAt({ eligible: true, active: true, windows: [] }, { failures: 0 }),
    ).toBeLessThan(at('12:00:00'));
    expect(
      nextLimitsRefreshAt(
        {
          eligible: true,
          active: true,
          windows: [{ observedAt: iso('12:00:00') }, { observedAt: iso('12:03:00') }],
        },
        { failures: 0 },
      ),
    ).toBe(at('12:05:00'));
    // A fresh native observation of every window moves the periodic read on.
    expect(
      nextLimitsRefreshAt(
        { eligible: true, active: true, windows: [{ observedAt: iso('12:04:00') }] },
        {
          failures: 0,
        },
      ),
    ).toBe(at('12:09:00'));
  });

  it('never reads an account no Session could show', () => {
    expect(
      nextLimitsRefreshAt({ eligible: false, active: false, windows: [] }, { failures: 0 }),
    ).toBeUndefined();
  });

  it('reads after a known reset and retries while the window was not observed after it', () => {
    const plan = (observedAt: string, resetsAt = iso('12:01:00')): LimitsRefreshPlan => ({
      eligible: true,
      active: true,
      windows: [{ observedAt: iso(observedAt), resetsAt }],
    });
    expect(nextLimitsRefreshAt(plan('12:00:00'), { failures: 0 })).toBe(at('12:01:10'));
    // Read at the reset, still reporting the old reset time: the provider had not updated yet.
    expect(nextLimitsRefreshAt(plan('12:01:10'), { failures: 0 })).toBe(at('12:01:40'));
    expect(nextLimitsRefreshAt(plan('12:01:40'), { failures: 0 })).toBe(at('12:02:40'));
    expect(nextLimitsRefreshAt(plan('12:02:40'), { failures: 0 })).toBe(at('12:04:40'));
    // Bounded: then only the periodic read.
    expect(nextLimitsRefreshAt(plan('12:04:40'), { failures: 0 })).toBe(
      at('12:04:40') + LIMITS_REFRESH_ACTIVE_INTERVAL_MS,
    );
    // The provider reported the next window: its reset is the next one.
    expect(nextLimitsRefreshAt(plan('12:01:10', iso('17:00:00')), { failures: 0 })).toBe(
      at('12:06:10'),
    );
  });

  it('keeps the reset retries when a reset read observed nothing', () => {
    // The window was last observed before its reset; the reads at the reset found no reading.
    const plan: LimitsRefreshPlan = {
      eligible: true,
      active: false,
      windows: [{ observedAt: iso('12:00:00'), resetsAt: iso('12:01:00') }],
    };
    const deferredAt = (time: string) => ({
      failures: 0,
      lastAttemptAt: at(time),
      lastReadAt: at(time),
    });
    expect(nextLimitsRefreshAt(plan, deferredAt('12:01:10'))).toBe(at('12:01:40'));
    expect(nextLimitsRefreshAt(plan, deferredAt('12:01:40'))).toBe(at('12:02:40'));
    expect(nextLimitsRefreshAt(plan, deferredAt('12:02:40'))).toBe(at('12:04:40'));
    // After the last retry only the periodic read remains, an interval after the last read (idle).
    expect(nextLimitsRefreshAt(plan, deferredAt('12:04:40'))).toBe(at('12:19:40'));
    // A failed reset read moves on too, no earlier than its backoff.
    expect(nextLimitsRefreshAt(plan, { failures: 1, lastAttemptAt: at('12:01:10') })).toBe(
      at('12:02:10'),
    );
  });

  it('keeps the cooldown between reads and backs off after failures', () => {
    const plan: LimitsRefreshPlan = { eligible: true, active: true, windows: [] };
    expect(nextLimitsRefreshAt(plan, { failures: 0, lastAttemptAt: at('12:00:00') })).toBe(
      at('12:00:30'),
    );
    expect(nextLimitsRefreshAt(plan, { failures: 1, lastAttemptAt: at('12:00:00') })).toBe(
      at('12:01:00'),
    );
    expect(nextLimitsRefreshAt(plan, { failures: 3, lastAttemptAt: at('12:00:00') })).toBe(
      at('12:04:00'),
    );
    expect(nextLimitsRefreshAt(plan, { failures: 20, lastAttemptAt: at('12:00:00') })).toBe(
      at('12:30:00'),
    );
  });

  it('reads an account nobody is viewing or running a Turn for every 15 minutes', () => {
    const windows = [{ observedAt: iso('12:00:00') }];
    expect(nextLimitsRefreshAt({ eligible: true, active: false, windows }, { failures: 0 })).toBe(
      at('12:00:00') + LIMITS_REFRESH_IDLE_INTERVAL_MS,
    );
    // A known reset is read shortly after it either way.
    expect(
      nextLimitsRefreshAt(
        {
          eligible: true,
          active: false,
          windows: [{ observedAt: iso('12:00:00'), resetsAt: iso('12:02:00') }],
        },
        { failures: 0 },
      ),
    ).toBe(at('12:02:10'));
  });

  it('counts the periodic interval from the last completed read too', () => {
    const read = { failures: 0, lastAttemptAt: at('12:00:00'), lastReadAt: at('12:00:00') };
    // No reading now, or a window the reads never update (observed long ago): one interval later.
    for (const windows of [[], [{ observedAt: iso('10:00:00') }]]) {
      expect(nextLimitsRefreshAt({ eligible: true, active: false, windows }, read)).toBe(
        at('12:15:00'),
      );
      expect(nextLimitsRefreshAt({ eligible: true, active: true, windows }, read)).toBe(
        at('12:05:00'),
      );
    }

    // A read that did not complete (skipped, failed) does not start an interval.
    expect(
      nextLimitsRefreshAt(
        { eligible: true, active: true, windows: [] },
        { failures: 0, lastAttemptAt: at('12:00:00') },
      ),
    ).toBe(at('12:00:30'));
  });
});

describe('automatic account limits refresh scheduler', () => {
  const schedulers: ReturnType<typeof createLimitsRefreshScheduler>[] = [];
  const unsettled: ((outcome: LimitsReadOutcome) => void)[] = [];
  afterEach(async () => {
    for (const settle of unsettled.splice(0)) {
      settle('skipped');
    }

    for (const scheduler of schedulers.splice(0)) {
      await scheduler.stop();
    }

    vi.useRealTimers();
  });

  function fixture(
    plan: () => LimitsRefreshPlan,
    accounts: () => { providerId: string; account: string }[] = () => [
      { providerId: 'claude', account: 'a' },
    ],
  ) {
    vi.useFakeTimers({ now: at('12:00:00') });
    const reads: {
      providerId: string;
      account: string;
      settle(outcome: LimitsReadOutcome): void;
    }[] = [];
    const read = vi.fn(
      (providerId: string, account: string) =>
        new Promise<LimitsReadOutcome>((settle) => {
          reads.push({ providerId, account, settle });
          unsettled.push(settle);
        }),
    );
    const planned = vi.fn((_providerId: string, _account: string) => Promise.resolve(plan()));
    const scheduler = createLimitsRefreshScheduler({
      accounts,
      plan: planned,
      read,
    });
    schedulers.push(scheduler);
    scheduler.start();

    return { scheduler, reads, read, planned };
  }

  it('starts after the Runtime start delay and reads one account once while it runs', async () => {
    const f = fixture(() => ({ eligible: true, active: true, windows: [] }));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS - 1);
    expect(f.planned).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.read).toHaveBeenCalledOnce();
    // Further plans while it runs start no second read of the account.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledOnce();
    f.reads[0]!.settle('skipped');
    // A read that did not complete starts no interval: due again, the cooldown being over.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f.read).toHaveBeenCalledTimes(2);
    // Reads of one account start at least the cooldown apart.
    f.reads[1]!.settle('skipped');
    await vi.advanceTimersByTimeAsync(28_000);
    expect(f.read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.read).toHaveBeenCalledTimes(3);
  });

  it('reads nothing for an account no Session could show', async () => {
    const f = fixture(() => ({ eligible: false, active: false, windows: [] }));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS + 10 * 60_000);
    expect(f.planned).toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });

  it('lets a fresh native observation suppress the periodic read', async () => {
    const f = fixture(() => ({
      eligible: true,
      active: true,
      windows: [{ observedAt: new Date(Date.now() - 1000).toISOString() }],
    }));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS + 30 * 60_000);
    expect(f.planned.mock.calls.length).toBeGreaterThan(10);
    expect(f.read).not.toHaveBeenCalled();
  });

  it('backs off after a failed read', async () => {
    const f = fixture(() => ({ eligible: true, active: true, windows: [] }));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    f.reads[0]!.settle('failed');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(f.read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2_000);
    f.reads[1]!.settle('failed');
    await vi.advanceTimersByTimeAsync(118_000);
    expect(f.read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.read).toHaveBeenCalledTimes(3);
  });

  it('stops planning at Runtime stop and waits for the read it started', async () => {
    const f = fixture(() => ({ eligible: true, active: true, windows: [] }));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    let stopped = false;
    const stopping = f.scheduler.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    f.reads[0]!.settle('skipped');
    await stopping;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(f.read).toHaveBeenCalledOnce();
  });

  it('keeps planning after a plan that throws, and waits for every plan at stop', async () => {
    let broken = true;
    const f = fixture(
      () => ({ eligible: true, active: true, windows: [] }),
      () => {
        if (broken) {
          throw new Error('Controlled listing failure.');
        }

        return [{ providerId: 'claude', account: 'a' }];
      },
    );
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    expect(f.read).not.toHaveBeenCalled();
    broken = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.read).toHaveBeenCalledOnce();
    // A plan still waiting for the store when the Runtime stops is awaited too.
    f.reads[0]!.settle('observed');
    let release!: () => void;
    f.planned.mockImplementationOnce(
      () =>
        new Promise<LimitsRefreshPlan>((resolve) => {
          release = () => resolve({ eligible: true, active: true, windows: [] });
        }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    let stopped = false;
    const stopping = f.scheduler.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(f.read).toHaveBeenCalledOnce();
  });

  it('keeps the cadence when every answer omits a window, and still retries after its reset', async () => {
    // Claude answers with five_hour every time; seven_day is always null, so its stored window
    // keeps its old observation (stale) and its reset time.
    const sevenDay = { observedAt: iso('11:00:00'), resetsAt: iso('12:40:00') };
    let fiveHour = iso('11:59:00');
    const f = fixture(() => ({
      eligible: true,
      active: true,
      windows: [{ observedAt: fiveHour }, sevenDay],
    }));
    const times: number[] = [];
    f.read.mockImplementation(() => {
      times.push(Date.now());
      fiveHour = new Date(Date.now()).toISOString();

      return Promise.resolve('observed');
    });
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS + 60 * 60_000);
    const minutes = times.map((time) => (time - at('12:00:00')) / 60_000);
    // One read at the start, then every 5 minutes; after 12:40 the bounded reset retries
    // (+10 s, +40 s, +100 s, +220 s), then the cadence again from the last read.
    expect(minutes).toEqual([
      0.5,
      5.5,
      10.5,
      15.5,
      20.5,
      25.5,
      30.5,
      35.5,
      40 + 10 / 60,
      40 + 40 / 60,
      41 + 40 / 60,
      43 + 40 / 60,
      48 + 40 / 60,
      53 + 40 / 60,
      58 + 40 / 60,
    ]);
  });
});
