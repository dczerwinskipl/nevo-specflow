import type { TelemetryLimitWindow, TelemetryLimitsUsage, TelemetryReading } from './telemetry';

/** From this used percent on, a provider counts as near its limit. */
export const NEAR_LIMIT_PERCENTAGE = 90;

export type ProviderLimitStateKind = 'ok' | 'near' | 'used-up' | 'unknown';

/**
 * What a stored limits reading says about a provider now. `until`: when a used-up provider can be
 * used again, when the provider reported it.
 */
export interface ProviderLimitState {
  readonly state: ProviderLimitStateKind;
  readonly until?: string;
}

/** Exact decimals as fixed-point integers with the contract's 12 fractional digits. */
const SCALE = 10n ** 12n;
const HUNDRED_PERCENT = 100n * SCALE;

function parseDecimal(value: string): bigint | undefined {
  const match = /^(\d+)(?:\.(\d{1,12}))?$/.exec(value);

  return match ? BigInt(match[1]!) * SCALE + BigInt((match[2] ?? '').padEnd(12, '0')) : undefined;
}

/** A used share as an exact fraction `used / of` (0 ≤ used ≤ of, of > 0). */
export interface LimitShare {
  readonly used: bigint;
  readonly of: bigint;
}

/**
 * The used share of a window, exact and clamped to 0–100%. A percent window reads `used` (or
 * 100 − `remaining` when only that is reported); any other unit `used / limit`. `undefined` when the
 * window states no used share.
 */
export function limitShareOf(window: TelemetryLimitWindow): LimitShare | undefined {
  let used: bigint | undefined;
  let of: bigint | undefined;
  if (window.unit === 'percent') {
    of = HUNDRED_PERCENT;
    if (window.used !== undefined) {
      used = parseDecimal(window.used);
    } else if (window.remaining !== undefined) {
      const remaining = parseDecimal(window.remaining);
      used = remaining === undefined ? undefined : HUNDRED_PERCENT - remaining;
    }
  } else if (window.used !== undefined && window.limit !== undefined) {
    used = parseDecimal(window.used);
    of = parseDecimal(window.limit);
  }

  if (used === undefined || of === undefined || of <= 0n) {
    return undefined;
  }

  return { used: used < 0n ? 0n : used > of ? of : used, of };
}

/** The whole percent shown for a share; never 100 before the limit is reached. */
export function limitPercentage(share: LimitShare): number {
  const rounded = Math.round(Number((share.used * 10_000n) / share.of) / 100);

  return share.used < share.of && rounded === 100 ? 99 : rounded;
}

/**
 * One window: used up while its reset is still ahead, also when the reading is old (nothing frees it
 * earlier that a newer reading would not show). Below that only a fresh reading says anything, and
 * once the reset time passed the value is about the window before.
 */
function windowState(
  window: TelemetryLimitWindow,
  share: LimitShare,
  stale: boolean,
  now: number,
): ProviderLimitState {
  const resetsAt = window.resetsAt === undefined ? undefined : Date.parse(window.resetsAt);
  if (resetsAt !== undefined && resetsAt <= now) {
    return { state: 'unknown' };
  }

  if (share.used >= share.of && (!stale || resetsAt !== undefined)) {
    return {
      state: 'used-up',
      ...(window.resetsAt !== undefined ? { until: window.resetsAt } : {}),
    };
  }

  if (stale) {
    return { state: 'unknown' };
  }

  return { state: limitPercentage(share) >= NEAR_LIMIT_PERCENTAGE ? 'near' : 'ok' };
}

/** The latest (or earliest) of the times; `undefined` when one of them is not known. */
function edgeOf(
  states: readonly ProviderLimitState[],
  edge: 'latest' | 'earliest',
): string | undefined {
  const times = states.map((entry) => entry.until);

  return times.every((time): time is string => time !== undefined)
    ? times.reduce((chosen, time) =>
        Date.parse(time) > Date.parse(chosen) === (edge === 'latest') ? time : chosen,
      )
    : undefined;
}

const usedUp = (until: string | undefined): ProviderLimitState => ({
  state: 'used-up',
  ...(until !== undefined ? { until } : {}),
});

/** Windows that all apply at once: one used up is enough, one unknown leaves the rest open. */
function together(states: readonly ProviderLimitState[]): ProviderLimitState {
  const spent = states.filter((entry) => entry.state === 'used-up');
  if (spent.length > 0) {
    return usedUp(edgeOf(spent, 'latest'));
  }

  const has = (state: ProviderLimitStateKind) => states.some((entry) => entry.state === state);

  return { state: has('unknown') ? 'unknown' : has('near') ? 'near' : 'ok' };
}

/**
 * The one judgement of a provider's usage limits: the agent recommendation, the agent's status in
 * the picker and Switch agent read the same state. It decides nothing by itself: a used-up provider
 * may still be started by hand.
 *
 * Only windows the picker can show count (a used share and a stated length). A provider that limits
 * groups of models and no account as a whole is used up only when every group is; otherwise its
 * state is unknown, because nothing says which group the chosen model belongs to. Judged at `now`,
 * so a reading kept for a while turns stale by itself.
 */
export function providerLimitState(
  reading: TelemetryReading<TelemetryLimitsUsage> | undefined,
  now: number,
): ProviderLimitState {
  if (reading === undefined || reading.status === 'unavailable') {
    return { state: 'unknown' };
  }

  const staleAt = reading.staleAt === undefined ? undefined : Date.parse(reading.staleAt);
  const stale = reading.freshness !== 'fresh' || (staleAt !== undefined && staleAt <= now);
  const judged = reading.value.windows.flatMap((window) => {
    const share = limitShareOf(window);

    return share === undefined || window.windowSeconds === undefined
      ? []
      : [{ window, state: windowState(window, share, stale, now) }];
  });
  const account = judged.filter(({ window }) => window.scope === 'account');
  if (account.length > 0) {
    return together(account.map(({ state }) => state));
  }

  const groups = [
    ...Map.groupBy(judged, ({ window }) => window.modelGroup ?? window.modelId ?? '').values(),
  ].map((entries) => together(entries.map(({ state }) => state)));

  return groups.length > 0 && groups.every((group) => group.state === 'used-up')
    ? usedUp(edgeOf(groups, 'earliest'))
    : { state: 'unknown' };
}
