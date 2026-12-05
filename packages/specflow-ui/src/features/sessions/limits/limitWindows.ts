import type {
  TelemetryLimitWindow,
  TelemetryLimitsUsage,
  TelemetrySnapshot,
} from '@nevo/specflow-contracts/sessions';

/** A provider account's limits reading, as a Session's telemetry and the picker's read carry it. */
export type LimitsReading = TelemetrySnapshot['limits'];

/**
 * Usage tiers shared by every limit bar and its percent (a product default: the contract states no
 * threshold): from 70% attention, from 90% danger.
 */
export type LimitTone = 'default' | 'attention' | 'danger';

/** Exact decimals as fixed-point integers with the contract's 12 fractional digits. */
const SCALE = 10n ** 12n;
const HUNDRED_PERCENT = 100n * SCALE;

function parseDecimal(value: string): bigint | undefined {
  const match = /^(\d+)(?:\.(\d{1,12}))?$/.exec(value);
  if (!match) {
    return undefined;
  }

  return BigInt(match[1]!) * SCALE + BigInt((match[2] ?? '').padEnd(12, '0'));
}

/** A used share as an exact fraction `used / of` (0 ≤ used ≤ of, of > 0). */
interface Share {
  readonly used: bigint;
  readonly of: bigint;
}

/**
 * The used share of a window, exact and clamped to 0–100%. A percent window reads `used` (or
 * 100 − `remaining` when only that is reported); any other unit `used / limit`. `undefined` when the
 * window states no used share.
 */
function usedShare(window: TelemetryLimitWindow): Share | undefined {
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

/** Whether `a` is used more than `b`, compared exactly (cross-multiplied, never as floats). */
function usedMore(a: Share, b: Share): boolean {
  return a.used * b.of > b.used * a.of;
}

/** Whether a share reaches `percent`. */
function reaches(share: Share, percent: bigint): boolean {
  return share.used * 100n >= percent * share.of;
}

/** The whole percent shown for a share; never 100 before the limit is reached. */
function displayPercentage(share: Share): number {
  const rounded = Math.round(Number((share.used * 10_000n) / share.of) / 100);

  return share.used < share.of && rounded === 100 ? 99 : rounded;
}

/** The tier of a percentage that is not an exact decimal (the context window's occupancy). */
export function limitToneOfPercentage(percentage: number): LimitTone {
  if (percentage >= 90) {
    return 'danger';
  }

  return percentage >= 70 ? 'attention' : 'default';
}

function toneOf(share: Share): LimitTone {
  if (reaches(share, 90n)) {
    return 'danger';
  }

  return reaches(share, 70n) ? 'attention' : 'default';
}

/** A window chosen for display, with everything its presentation decides on. */
export interface ShownLimitWindow {
  readonly window: TelemetryLimitWindow;
  /** The used share as a whole percent, 0–100. */
  readonly percentage: number;
  readonly tone: LimitTone;
  /** At least 90% used: the agent picker then shows when the window resets. */
  readonly nearLimit: boolean;
  /**
   * The value may be out of date: the account reading is stale, or the window's reset time has
   * passed since it was observed (the provider has not reported the renewed window yet).
   */
  readonly stale: boolean;
  /** The window's reset time while it is still ahead; absent when unknown or passed. */
  readonly resetsAt?: string;
}

export interface LimitWindowSelection {
  /** Shortest window length first. */
  readonly shown: readonly ShownLimitWindow[];
  /** Windows with a used share that the rule leaves out (less used than one shown). */
  readonly hidden: number;
}

/**
 * The one window rule of the agent picker and the Session Context panel: for each window length the
 * most used window, shortest length first. A model-scoped window counts like an account one and is
 * always shown with its group's name (`modelGroup`), so it never reads as the chosen model's limit;
 * one without a group name is left out. The shown windows are not filtered by the chosen model: a
 * model → group filter, once a reliable source exists, belongs in `considerWindows`. Shares are compared exactly (decimal text, not floats); on
 * a tie the earlier window wins. `undefined` when the reading has no window with a used share.
 */
export function selectLimitWindows(
  reading: LimitsReading,
  now: number,
): LimitWindowSelection | undefined {
  if (reading.status === 'unavailable') {
    return undefined;
  }

  const considered = considerWindows(reading.value);
  const byLength = new Map<string, (typeof considered)[number]>();
  for (const entry of considered) {
    const key =
      entry.window.windowSeconds !== undefined
        ? `s:${entry.window.windowSeconds}`
        : `id:${entry.window.windowId}`;
    const current = byLength.get(key);
    if (!current || usedMore(entry.share, current.share)) {
      byLength.set(key, entry);
    }
  }

  if (byLength.size === 0) {
    return undefined;
  }

  const readingStale = reading.freshness === 'stale';
  const shown = [...byLength.values()]
    .sort(
      (a, b) =>
        (a.window.windowSeconds ?? Number.MAX_SAFE_INTEGER) -
        (b.window.windowSeconds ?? Number.MAX_SAFE_INTEGER),
    )
    .map(({ window, share }): ShownLimitWindow => {
      const resetAt = window.resetsAt === undefined ? undefined : Date.parse(window.resetsAt);
      const resetPassed = resetAt !== undefined && resetAt <= now;

      return {
        window,
        percentage: displayPercentage(share),
        tone: toneOf(share),
        nearLimit: reaches(share, 90n),
        stale: readingStale || resetPassed,
        ...(window.resetsAt !== undefined && !resetPassed ? { resetsAt: window.resetsAt } : {}),
      };
    });

  return { shown, hidden: considered.length - shown.length };
}

/**
 * The windows the rule chooses from: those with a used share. A model-scoped window counts only
 * with its group's name: shown unlabelled it would read as the whole account's (or the chosen
 * model's) limit, so without `modelGroup` it is left out.
 */
function considerWindows(usage: TelemetryLimitsUsage) {
  return usage.windows.flatMap((window) => {
    if (window.scope === 'model' && window.modelGroup === undefined) {
      return [];
    }

    const share = usedShare(window);

    return share === undefined ? [] : [{ window, share }];
  });
}
