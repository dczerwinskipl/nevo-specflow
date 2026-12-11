import { useSyncExternalStore } from 'react';

/** One shared clock for every relative time on screen: a tick every 30 s while anything listens. */
export const relativeTimeTickMs = 30_000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((notify) => notify());
    }, relativeTimeTickMs);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** The current time, refreshed by the shared ticker (one interval no matter how many rows). */
export function useNow(): number {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}

/** Whole minutes between `iso` and `at` (never negative); undefined when `iso` is not a date. */
export function minutesSince(iso: string, at: number): number | undefined {
  const time = Date.parse(iso);

  return Number.isNaN(time) ? undefined : Math.max(0, Math.floor((at - time) / 60_000));
}

/** A span of time in the one unit and rounding every time on screen uses. */
export interface Elapsed {
  readonly value: number;
  readonly unit: 'second' | 'minute' | 'hour' | 'day';
}

/**
 * The time from `iso` to `at` (positive when `iso` is in the past) in whole units: seconds under
 * 45 s, minutes under 45 min, hours under 22 h, days after, each rounded. Relative times ("6 minutes
 * ago") and short durations ("6 min") read a moment through it, so the two never disagree.
 * Undefined when `iso` is not a date.
 */
export function elapsedSince(iso: string, at: number): Elapsed | undefined {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) {
    return undefined;
  }

  const seconds = Math.round((at - time) / 1000);
  const magnitude = Math.abs(seconds);
  if (magnitude < 45) {
    return { value: seconds, unit: 'second' };
  }

  if (magnitude < 45 * 60) {
    return { value: Math.round(seconds / 60), unit: 'minute' };
  }

  if (magnitude < 22 * 3600) {
    return { value: Math.round(seconds / 3600), unit: 'hour' };
  }

  return { value: Math.round(seconds / 86_400), unit: 'day' };
}

/** "just now", "5 minutes ago", "2 hours ago" in the language of the UI; undefined for a bad date. */
export function formatRelativeTime(iso: string, at: number, locale: string): string | undefined {
  const elapsed = elapsedSince(iso, at);
  if (!elapsed) {
    return undefined;
  }

  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

  return elapsed.unit === 'second'
    ? formatter.format(0, 'second')
    : formatter.format(-elapsed.value, elapsed.unit);
}

/**
 * How long something has run, short ("6 min", "2 hr"), in the units and rounding of
 * {@link formatRelativeTime}: the start that reads "6 minutes ago" lasts "6 min". Under 45 s it
 * reads "1 min" (a running thing never lasts 0). Undefined for a bad date.
 */
export function formatDuration(iso: string, at: number, locale: string): string | undefined {
  const elapsed = elapsedSince(iso, at);
  if (!elapsed) {
    return undefined;
  }

  const { value, unit } = elapsed.unit === 'second' ? { value: 1, unit: 'minute' } : elapsed;

  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(
    Math.max(1, value),
  );
}
