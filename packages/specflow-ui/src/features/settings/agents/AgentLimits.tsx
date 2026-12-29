import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Progress } from '@nevo/ui';
import { providerLimitState } from '@nevo/specflow-contracts/sessions';
import {
  formatResetTime,
  LimitCheck,
  limitFillStyle,
  LimitResetTime,
  limitUntilTime,
  limitWindowName,
  selectLimitWindows,
  type ProviderLimitsSource,
  type ProviderLimitsState,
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

/**
 * How much of the account's limits is used, the way starting a Session shows it. While a limit is
 * used up or holds starts, the owner who bought more usage says it here.
 */
export function AgentLimits({
  providerId,
  name,
  limits,
  source,
  held = false,
}: {
  providerId: string;
  name: string;
  limits: ProviderLimitsState;
  source?: ProviderLimitsSource | undefined;
  /** The limit that stopped the agent holds its starts. */
  held?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const now = Date.now();
  const allowedUntil = 'allowedUntil' in limits ? limits.allowedUntil?.get(providerId) : undefined;
  const limited =
    held || providerLimitState(limits.readings?.get(providerId), now).state === 'used-up';
  const frame = (rows: ReactNode) => (
    <Section title={t('settings.agents.limits.title')}>
      {rows}
      {limited && limits.readings && source?.check ? (
        <SettingRow
          label={t('settings.agents.limits.bought')}
          value={
            allowedUntil && !held ? (
              t('settings.agents.limits.allowed', {
                time: limitUntilTime(allowedUntil, i18n.language, now),
              })
            ) : (
              <LimitCheck providerId={providerId} name={name} limits={source} />
            )
          }
        />
      ) : null}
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

  if (limits.status === 'pending' || limits.status === 'no-source') {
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
