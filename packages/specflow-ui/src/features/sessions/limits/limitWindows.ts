import {
  limitPercentage,
  limitShareOf,
  type LimitShare,
  type TelemetryLimitWindow,
  type TelemetryLimitsUsage,
  type TelemetrySnapshot,
} from '@nevo/specflow-contracts/sessions';

/** A provider account's limits reading, as a Session's telemetry and the picker's read carry it. */
export type LimitsReading = TelemetrySnapshot['limits'];

/**
 * Usage tiers shared by every limit bar and its percent (a product default: the contract states no
 * threshold): from 70% attention, from 90% danger.
 */
export type LimitTone = 'default' | 'attention' | 'danger';

/** Whether `a` is used more than `b`, compared exactly (cross-multiplied, never as floats). */
function usedMore(a: LimitShare, b: LimitShare): boolean {
  return a.used * b.of > b.used * a.of;
}

/**
 * The tier of a shown whole percent. Limits derive their tier (and the near limit) from the percent
 * they show, so "90%" is never shown without the danger tier and its reset time.
 */
export function limitToneOfPercentage(percentage: number): LimitTone {
  if (percentage >= 90) {
    return 'danger';
  }

  return percentage >= 70 ? 'attention' : 'default';
}

/** A window with a stated length: only such a window can be named (never by its opaque id). */
export type MeasuredLimitWindow = TelemetryLimitWindow & { readonly windowSeconds: number };

/** A window chosen for display, with everything its presentation decides on. */
export interface ShownLimitWindow {
  readonly window: MeasuredLimitWindow;
  /** The used share as a whole percent, 0–100. */
  readonly percentage: number;
  readonly tone: LimitTone;
  /** At least 90% used: the agent picker then shows when the window resets. */
  readonly nearLimit: boolean;
  /**
   * The value may be out of date: the account reading is stale (the Runtime says so, or its
   * `staleAt` has passed by now, also when no newer answer arrived), or the window's reset time has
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
 * model → group filter, once a reliable source exists, belongs in `considerWindows`. Shares are
 * compared exactly (decimal text, not floats); on a tie the earlier window wins. `undefined` when
 * the reading has no window to show. Staleness is judged at `now`, so a reading kept on screen
 * turns stale once its `staleAt` passes even when no newer answer arrives.
 */
export function selectLimitWindows(
  reading: LimitsReading,
  now: number,
): LimitWindowSelection | undefined {
  if (reading.status === 'unavailable') {
    return undefined;
  }

  const considered = considerWindows(reading.value);
  const byLength = new Map<number, (typeof considered)[number]>();
  for (const entry of considered) {
    const key = entry.window.windowSeconds;
    const current = byLength.get(key);
    if (!current || usedMore(entry.share, current.share)) {
      byLength.set(key, entry);
    }
  }

  if (byLength.size === 0) {
    return undefined;
  }

  const staleAt = reading.staleAt === undefined ? undefined : Date.parse(reading.staleAt);
  const readingStale = reading.freshness === 'stale' || (staleAt !== undefined && staleAt <= now);
  const shown = [...byLength.values()]
    .sort((a, b) => a.window.windowSeconds - b.window.windowSeconds)
    .map(({ window, share }): ShownLimitWindow => {
      const resetAt = window.resetsAt === undefined ? undefined : Date.parse(window.resetsAt);
      const resetPassed = resetAt !== undefined && resetAt <= now;

      const percentage = limitPercentage(share);

      return {
        window,
        percentage,
        tone: limitToneOfPercentage(percentage),
        nearLimit: percentage >= 90,
        stale: readingStale || resetPassed,
        ...(window.resetsAt !== undefined && !resetPassed ? { resetsAt: window.resetsAt } : {}),
      };
    });

  return { shown, hidden: considered.length - shown.length };
}

/**
 * The windows the rule chooses from: those with a used share and a stated length. A window without
 * a length has no name to show (its id is opaque, a hash for Codex), so it is left out. A
 * model-scoped window counts only with its group's name: shown unlabelled it would read as the
 * whole account's (or the chosen model's) limit, so without `modelGroup` it is left out.
 */
function considerWindows(usage: TelemetryLimitsUsage) {
  return usage.windows.flatMap((window) => {
    if (window.scope === 'model' && window.modelGroup === undefined) {
      return [];
    }

    if (window.windowSeconds === undefined || window.windowSeconds <= 0) {
      return [];
    }

    const share = limitShareOf(window);

    return share === undefined ? [] : [{ window: window as MeasuredLimitWindow, share }];
  });
}
