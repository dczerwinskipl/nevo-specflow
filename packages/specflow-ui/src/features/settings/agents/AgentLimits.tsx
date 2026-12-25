import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Progress } from '@nevo/ui';
import { useAppServices } from '../../../app/useAppServices';
import {
  formatResetTime,
  limitFillStyle,
  LimitResetTime,
  limitWindowName,
  selectLimitWindows,
  useProviderLimitsState,
} from '../../sessions';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';

/** "2 days 4 h", "3 h 20 min": what is left until a limit resets, in at most two units. */
export function timeLeft(resetsAt: string, now: number, locale: string | undefined): string {
  const minutes = Math.max(1, Math.round((Date.parse(resetsAt) - now) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const unit = (value: number, name: 'day' | 'hour' | 'minute') =>
    value === 0
      ? []
      : new Intl.NumberFormat(locale, {
          style: 'unit',
          unit: name,
          unitDisplay: name === 'day' ? 'long' : 'short',
        }).format(value);

  return (
    days > 0
      ? [unit(days, 'day'), unit(hours, 'hour')]
      : [unit(hours, 'hour'), unit(minutes % 60, 'minute')]
  )
    .flat()
    .join(' ');
}

/** How much of the account's limits is used, the way starting a Session shows it. */
export function AgentLimits({ providerId, name }: { providerId: string; name: string }) {
  const { t, i18n } = useTranslation();
  const { managedSessionsApi } = useAppServices();
  // The limits of a start without a Specification: the entry the Create screen reads.
  const limits = useProviderLimitsState({
    queryKey: [{}],
    read: (signal) => managedSessionsApi.providerLimits({}, signal),
  });
  const frame = (rows: ReactNode) => (
    <Section title={t('settings.agents.limits.title')} scope="host">
      {rows}
    </Section>
  );
  const line = (value: string, action?: ReactNode) =>
    frame(
      <SettingRow
        label={t('settings.agents.limits.used')}
        muted
        value={
          <span className="flex flex-wrap items-center gap-x-3">
            {value}
            {action}
          </span>
        }
      />,
    );

  if (limits.status === 'pending') {
    return line(t('settings.agents.state.checking'));
  }

  if (limits.readings === undefined) {
    return limits.status === 'initial-error'
      ? line(
          t('settings.agents.limits.failed'),
          <Button variant="secondary" size="sm" onClick={limits.retry}>
            {t('common.retry')}
          </Button>,
        )
      : line(t('settings.agents.limits.denied'));
  }

  const now = Date.now();
  const reading = limits.readings.get(providerId);
  const shown = reading ? (selectLimitWindows(reading, now)?.shown ?? []) : [];
  if (shown.length === 0) {
    return line(t('settings.agents.limits.unknown', { agent: name }));
  }

  return frame(
    shown.map(({ window, percentage, tone, resetsAt, stale }) => {
      const label = limitWindowName(window, 'full', t);

      return (
        <SettingRow
          key={window.windowId}
          label={label}
          value={
            <span className="flex max-w-[30rem] items-center gap-3">
              <Progress
                value={percentage}
                max={100}
                aria-label={label}
                style={limitFillStyle(tone)}
              />
              <span className="shrink-0 whitespace-nowrap tabular-nums">
                {t('settings.agents.limits.percentage', { value: percentage })}
              </span>
            </span>
          }
          help={
            resetsAt || stale ? (
              <span className="flex flex-wrap items-center gap-x-3">
                {resetsAt ? (
                  <>
                    {t('settings.agents.limits.resetsIn', {
                      time: timeLeft(resetsAt, now, i18n.resolvedLanguage),
                    })}
                    <LimitResetTime time={formatResetTime(resetsAt, i18n.language, now)} />
                  </>
                ) : null}
                {stale ? t('settings.agents.limits.stale') : null}
              </span>
            ) : undefined
          }
        />
      );
    }),
  );
}
