import type { CSSProperties } from 'react';
import type { TFunction } from 'i18next';
import { Icon, cn } from '@nevo/ui';
import type { TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import type { LimitTone } from './limitWindows';

/**
 * How a limit is presented wherever it appears (the Session Context panel and the agent picker):
 * the bar's fill and the percent's colour by usage tier, the window's names and the reset time.
 */

/** `Progress`'s fill is the themeable `--color-progress-fill`; a tier reuses the status colours
 * (`StatusIndicator`'s attention/danger) without a variant of the shared `Progress`. */
export function limitFillStyle(tone: LimitTone): CSSProperties | undefined {
  if (tone === 'default') {
    return undefined;
  }

  return {
    '--color-progress-fill':
      tone === 'danger' ? 'var(--color-status-danger)' : 'var(--color-status-attention)',
  } as CSSProperties;
}

/** The percent text takes its bar's tier colour. */
export const limitValueClassName: Record<LimitTone, string> = {
  default: 'text-content-primary',
  attention: 'text-status-attention',
  danger: 'text-status-danger',
};

/** A full-word window length ("5 godzin" / "7 dni"); the generic wording for other lengths. */
export function formatLimitWindowLabel(
  seconds: number | undefined,
  t: TFunction,
): string | undefined {
  if (seconds === undefined || seconds <= 0) {
    return undefined;
  }

  if (seconds % 86400 === 0) {
    return t('sessions.context.sessionDetails.rateLimitWindowDays', { count: seconds / 86400 });
  }

  if (seconds % 3600 === 0) {
    return t('sessions.context.sessionDetails.rateLimitWindowHours', { count: seconds / 3600 });
  }

  return t('sessions.context.sessionDetails.rateLimitWindow', {
    window: `${Math.round(seconds / 60)}m`,
  });
}

/** The short window length of the agent-selection screens ("5 h" / "7 d"). */
export function formatShortWindowLabel(
  seconds: number | undefined,
  t: TFunction,
): string | undefined {
  if (seconds === undefined || seconds <= 0) {
    return undefined;
  }

  if (seconds % 86400 === 0) {
    return t('sessions.limits.windowShortDays', { count: seconds / 86400 });
  }

  if (seconds % 3600 === 0) {
    return t('sessions.limits.windowShortHours', { count: seconds / 3600 });
  }

  return t('sessions.limits.windowShortMinutes', { count: Math.round(seconds / 60) });
}

/** A window's length (full or short); its id stands in for a length the reading does not state. */
export function limitWindowLength(
  window: TelemetryLimitWindow,
  length: 'full' | 'short',
  t: TFunction,
): string {
  return (
    (length === 'full'
      ? formatLimitWindowLabel(window.windowSeconds, t)
      : formatShortWindowLabel(window.windowSeconds, t)) ?? window.windowId
  );
}

/**
 * A window's visible name: its length after its model group when it has one ("Gemini Models ·
 * 5 h"). The group is never dropped: without it a group's exhausted limit would read as the whole
 * account's.
 */
export function limitWindowName(
  window: TelemetryLimitWindow,
  length: 'full' | 'short',
  t: TFunction,
): string {
  const duration = limitWindowLength(window, length, t);

  return window.modelGroup
    ? t('sessions.limits.groupWindow', { group: window.modelGroup, window: duration })
    : duration;
}

/**
 * "14:30" for a reset later today, "Niedz. 09:00" / "Sun 09:00" for another day this week. A reset
 * six or more calendar days ahead, or on today's weekday, also names the date ("Pon., 14.12 09:00"), so it
 * cannot be read as today's or this week's.
 */
export function formatResetTime(resetsAt: string, locale: string, now: number): string {
  const at = new Date(resetsAt);
  const today = new Date(now);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at);
  if (at.toDateString() === today.toDateString()) {
    return time;
  }

  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(at) - startOfDay(today)) / (24 * 3600_000));
  const dated = days >= 6 || at.getDay() === today.getDay();
  const day = new Intl.DateTimeFormat(
    locale,
    dated ? { weekday: 'short', day: 'numeric', month: 'numeric' } : { weekday: 'short' },
  ).format(at);

  return `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)} ${time}`;
}

/** A window's reset time: a clock and the time. */
export function LimitResetTime({ time, className }: { time: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-body-sm whitespace-nowrap text-content-secondary tabular-nums',
        className,
      )}
    >
      <Icon name="clock" size="sm" aria-hidden="true" />
      {time}
    </span>
  );
}
