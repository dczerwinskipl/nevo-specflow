import type { CSSProperties } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Progress, cn } from '@nevo/ui';
import { StaleMark } from '../shared/StaleMark';
import {
  LimitResetTime,
  formatResetTime,
  limitFillStyle,
  limitWindowLength,
  formatShortWindowLabel,
  limitWindowName,
} from './limitPresentation';
import type { LimitWindowSelection, ShownLimitWindow } from './limitWindows';
import type { AgentLimitLayout } from './useAgentLimitLayout';

/**
 * The tile's layout switch, by container width: from the agent group's multi-column breakpoint
 * (`@lg` or `@2xl`) a tile is a narrow column and its bars stack; below it (one tile per row, every
 * phone) the bars sit side by side. Static class strings for Tailwind.
 */
export type AgentTileStackAt = 'lg' | '2xl';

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
  windowSeconds,
  layout,
  descriptionId,
}: {
  selection: LimitWindowSelection;
  /** The time the reset times and staleness are judged at. */
  now: number;
  windowSeconds: readonly number[];
  layout: AgentLimitLayout;
  descriptionId: string;
}) {
  const { t, i18n } = useTranslation();
  const { shown } = selection;
  const allStale = shown.every((entry) => entry.stale);

  return (
    <span className="grid min-w-0">
      <span aria-hidden="true" className="grid min-w-0 gap-3">
        {windowSeconds.map((seconds) => {
          const entry = shown.find((item) => item.window.windowSeconds === seconds);
          const reset = entry ? tileResetTime(entry, i18n.language, now) : undefined;
          const name = entry
            ? limitWindowName(entry.window, 'short', t)
            : formatShortWindowLabel(seconds, t);

          return (
            <span
              key={seconds}
              data-limit-window={entry?.window.windowId}
              data-agent-limit-duration={seconds}
              className="grid min-w-0 content-start gap-1"
            >
              <span
                className={cn(
                  'grid min-w-0 gap-x-3 text-body-sm',
                  layout.metadataBelow ? 'gap-y-0.5' : 'grid-cols-[minmax(0,1fr)_auto] items-end',
                )}
              >
                <span
                  className="flex min-w-0 items-end text-content-secondary"
                  style={{ minHeight: layout.captionHeights[seconds] }}
                >
                  <span data-agent-limit-caption={seconds} data-agent-limit-name={name}>
                    {name}
                    {entry?.stale && ((allStale && entry === shown[0]) || !allStale) && (
                      <span
                        data-stale-scope={allStale ? 'tile' : 'window'}
                        className="inline-flex ml-1.5"
                      >
                        <StaleMark plain />
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex min-h-5 items-center justify-end whitespace-nowrap tabular-nums text-content-primary">
                  <span
                    data-agent-limit-metadata=""
                    className="inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    {reset && <LimitResetTime time={reset} />}
                    <span>
                      {entry
                        ? t('sessions.limits.percent', { value: entry.percentage })
                        : t('sessions.limits.notReported')}
                    </span>
                  </span>
                </span>
              </span>
              {entry ? (
                <Progress
                  size="compact"
                  value={entry.percentage}
                  max={100}
                  aria-label={name}
                  style={
                    entry.tone === 'default'
                      ? ({ '--color-progress-fill': 'var(--color-content-muted)' } as CSSProperties)
                      : limitFillStyle(entry.tone)
                  }
                />
              ) : (
                <span aria-hidden="true" className="invisible">
                  <Progress size="compact" value={0} aria-label={name} />
                </span>
              )}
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
