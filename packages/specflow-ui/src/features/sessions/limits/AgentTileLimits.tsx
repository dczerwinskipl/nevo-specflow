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
  limitWindowName,
} from './limitPresentation';
import type { LimitWindowSelection, ShownLimitWindow } from './limitWindows';
import type { AgentPickerLayout } from '../start/fields/useAgentPickerLayout';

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
 * A provider account's actual shown windows, in one or two local columns. A common model group is
 * named once; mixed scopes keep their group on each window. No absent-duration placeholder reads
 * as an account's missing limit. Information only: an exhausted limit never blocks the choice.
 *
 * The visible parts are hidden from screen readers; `descriptionId` is one sentence per window
 * saying the same (with the group, the reset time and staleness), which describes the tile's radio.
 * Each stale window is marked: the first with the word, the others with
 * its icon, so two old values do not repeat the badge. Reset metadata can move to a local second line,
 * while a short period and its percent keep their shared line even in a narrow dialog.
 */
export function AgentTileLimits({
  selection,
  now,
  layout,
  descriptionId,
}: {
  selection: LimitWindowSelection;
  /** The time the reset times and staleness are judged at. */
  now: number;
  layout: AgentPickerLayout;
  descriptionId: string;
}) {
  const { t, i18n } = useTranslation();
  const { shown } = selection;
  const first = shown[0]?.window;
  const firstStale = shown.find((entry) => entry.stale);
  const group =
    first?.scope === 'model' &&
    shown.every(
      (entry) => entry.window.scope === 'model' && entry.window.modelGroup === first.modelGroup,
    )
      ? first.modelGroup
      : undefined;

  return (
    <span className={cn('grid min-w-0', layout.dense ? 'gap-1' : 'gap-2')}>
      <span
        aria-hidden="true"
        data-agent-limit-grid=""
        data-agent-limit-count={shown.length}
        data-agent-limit-columns={layout.columns}
        className={cn(
          'grid min-w-0 items-end gap-x-4',
          layout.dense ? 'gap-y-1.5' : 'gap-y-4',
          layout.columns === 2 ? 'grid-cols-2' : 'grid-cols-1',
        )}
      >
        {shown.map((entry) => {
          const seconds = entry.window.windowSeconds;
          const reset = tileResetTime(entry, i18n.language, now);
          const name = group
            ? limitWindowLength(entry.window, 'short', t)
            : limitWindowName(entry.window, 'short', t);

          return (
            <span
              key={entry.window.windowId}
              data-limit-window={entry.window.windowId}
              data-agent-limit-duration={seconds}
              className="grid min-w-0 content-start gap-1"
            >
              <span
                className={cn(
                  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline-last gap-x-3 text-body-sm',
                  layout.metadataBelow && 'gap-y-1',
                )}
              >
                <span className="flex min-w-0 items-end text-content-secondary">
                  <span className="min-w-0 wrap-anywhere" data-agent-limit-caption={seconds}>
                    <span data-agent-limit-name="">{name}</span>
                    {entry.stale && (
                      <span
                        data-stale-scope="window"
                        data-agent-limit-stale=""
                        className="inline-flex ml-1.5"
                      >
                        <StaleMark plain short={entry !== firstStale} />
                      </span>
                    )}
                  </span>
                </span>
                <span
                  className={cn(
                    'min-h-5 items-center justify-end whitespace-nowrap tabular-nums text-content-primary',
                    layout.metadataBelow ? 'contents' : 'inline-flex gap-2',
                  )}
                >
                  {reset && (
                    <span
                      data-agent-limit-reset=""
                      className={cn(
                        'inline-flex w-fit justify-self-end',
                        layout.metadataBelow && 'col-span-2 col-start-1 row-start-2 justify-end',
                      )}
                    >
                      <LimitResetTime time={reset} />
                    </span>
                  )}
                  <span
                    data-agent-limit-percent=""
                    className="col-start-2 row-start-1 text-right text-content-primary"
                  >
                    {t('sessions.limits.percent', { value: entry.percentage })}
                  </span>
                </span>
              </span>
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
            </span>
          );
        })}
      </span>
      {/* Under the bars, so the bars of every card share one line. */}
      {group && (
        <span
          aria-hidden="true"
          className="text-body-sm text-content-secondary wrap-anywhere"
          data-agent-limit-group=""
        >
          {group}
        </span>
      )}
      <span id={descriptionId} className="sr-only">
        {shown
          .map((entry) => spokenWindow(entry, tileResetTime(entry, i18n.language, now), t))
          .join(' ')}
      </span>
    </span>
  );
}
