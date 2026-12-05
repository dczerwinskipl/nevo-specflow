import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Progress, cn } from '@nevo/ui';
import { StaleMark } from '../shared/StaleMark';
import {
  LimitResetTime,
  formatResetTime,
  limitFillStyle,
  limitValueClassName,
  limitWindowLength,
  limitWindowName,
} from './limitPresentation';
import type { LimitWindowSelection, ShownLimitWindow } from './limitWindows';

/**
 * The tile's layout switch, by container width: from the agent group's multi-column breakpoint
 * (`@lg` or `@2xl`) a tile is a narrow column and its bars stack; below it (one tile per row, every
 * phone) the bars sit side by side. Static class strings for Tailwind.
 */
export type AgentTileStackAt = 'lg' | '2xl';

const barsGrid: Record<AgentTileStackAt | 'none', string> = {
  none: 'grid-cols-2',
  lg: 'grid-cols-2 @lg:grid-cols-1',
  '2xl': 'grid-cols-2 @2xl:grid-cols-1',
};

/** The reset time an agent tile shows: from 90% used, when known and still ahead. */
function tileResetTime(entry: ShownLimitWindow, locale: string, now: number) {
  return entry.nearLimit && entry.resetsAt
    ? formatResetTime(entry.resetsAt, locale, now)
    : undefined;
}

/** One window as a screen reader hears it: "Limit 7 dni: 93% użyto, odnowi się Niedz. 09:00." */
function spokenWindow(entry: ShownLimitWindow, reset: string | undefined, t: TFunction) {
  const { window } = entry;
  const length = limitWindowLength(window, 'full', t);
  const name = window.modelGroup
    ? t('sessions.limits.spokenGroupWindow', { group: window.modelGroup, window: length })
    : length;

  return [
    t('sessions.limits.spokenWindow', { window: name, value: entry.percentage }),
    reset ? t('sessions.limits.spokenResets', { time: reset }) : '',
    entry.stale ? t('sessions.limits.spokenStale') : '',
    '.',
  ].join('');
}

/**
 * A provider account's limits on its agent tile (full-session.md "Starting a Session"): the windows
 * `selectLimitWindows` chose (the Context panel's rule), each as a short label ("5 h", "Gemini
 * Models · 7 d"), the percent coloured by its tier and a bar; from 90% the reset time joins the
 * percent line when known. Information only: an exhausted limit never blocks the choice.
 *
 * The visible parts are hidden from screen readers; `descriptionId` is one sentence per window
 * saying the same (with the group, the reset time and staleness), which describes the tile's radio.
 * A stale value carries the plain stale mark: once for the tile when every shown window is stale
 * (inline on the first window's label row), else on each stale window.
 */
export function AgentTileLimits({
  selection,
  now,
  stackAt,
  descriptionId,
}: {
  selection: LimitWindowSelection;
  /** The time the reset times and staleness are judged at. */
  now: number;
  stackAt?: AgentTileStackAt;
  descriptionId: string;
}) {
  const { t, i18n } = useTranslation();
  const { shown } = selection;
  const allStale = shown.every((entry) => entry.stale);

  return (
    <span className="grid min-w-0">
      <span
        aria-hidden="true"
        className={cn('grid min-w-0 gap-x-4 gap-y-2.5', barsGrid[stackAt ?? 'none'])}
      >
        {shown.map((entry, index) => {
          const reset = tileResetTime(entry, i18n.language, now);

          return (
            <span
              key={entry.window.windowId}
              data-limit-window={entry.window.windowId}
              className="grid min-w-0 content-start gap-1"
            >
              <span className="flex min-h-5 min-w-0 flex-wrap items-center justify-between gap-x-2 text-body-sm">
                <span className="flex min-w-0 items-center gap-1.5 text-content-secondary">
                  <span className="min-w-0">{limitWindowName(entry.window, 'short', t)}</span>
                  {/* All stale: one mark for the tile, inline on the first window's label row
                      (no row of its own, so the bars stay aligned with the other tiles). */}
                  {allStale && index === 0 && (
                    <span data-stale-scope="tile" className="flex">
                      <StaleMark plain />
                    </span>
                  )}
                  {!allStale && entry.stale && (
                    <span data-stale-scope="window" className="flex">
                      <StaleMark plain />
                    </span>
                  )}
                </span>
                <span className="ml-auto flex flex-wrap items-center justify-end gap-x-2">
                  {reset && <LimitResetTime time={reset} />}
                  <span className={cn('tabular-nums', limitValueClassName[entry.tone])}>
                    {t('sessions.limits.percent', { value: entry.percentage })}
                  </span>
                </span>
              </span>
              <Progress
                size="compact"
                value={entry.percentage}
                max={100}
                aria-label={limitWindowName(entry.window, 'short', t)}
                style={limitFillStyle(entry.tone)}
              />
            </span>
          );
        })}
      </span>
      <span id={descriptionId} className="sr-only">
        {shown
          .map((entry) => spokenWindow(entry, tileResetTime(entry, i18n.language, now), t))
          .join(' ')}
      </span>
    </span>
  );
}
