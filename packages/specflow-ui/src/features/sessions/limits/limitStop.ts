import type { TFunction } from 'i18next';
import type { ProviderLimitKind } from '@nevo/specflow-contracts/sessions';

/** Polish weekdays as a reset says them ("w środę"), by `Date.getDay()`: Intl has no locative. */
const POLISH_WEEKDAY = [
  'w niedzielę',
  'w poniedziałek',
  'we wtorek',
  'w środę',
  'w czwartek',
  'w piątek',
  'w sobotę',
] as const;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/**
 * Which limit stopped the agent, naming its provider when known ("Claude reached its usage
 * limit."), else without it ("Usage limit reached."). It says what happened then, never whether the
 * provider is limited now.
 */
export function providerLimitText(
  t: TFunction,
  kind: ProviderLimitKind,
  provider: string | undefined,
): string {
  return provider
    ? t(`managedSession.limitStop.named.${kind}`, { provider })
    : t(`managedSession.limitStop.${kind}`);
}

/** Until when a limit lasts, inside a label: "3:20 AM" as `limitResetText` says it, or "Dec 30, 3:20 AM". */
export function limitUntilTime(resetsAt: string, locale: string, now: number): string {
  const at = new Date(resetsAt);

  return new Intl.DateTimeFormat(locale, {
    ...(startOfDay(at) === startOfDay(new Date(now)) ? {} : { day: 'numeric', month: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

/**
 * When the limit that stopped the agent resets, only while that is still ahead: "Limit resets at
 * 2:20 PM.", "… tomorrow at 10:00 AM.", "… on Wednesday at 10:00 AM." within the week, else with
 * its date. The clock and the names are Intl's; Polish weekdays use their locative form.
 */
export function limitResetText(
  t: TFunction,
  resetsAt: string | undefined,
  locale: string,
  now: number,
): string | undefined {
  const at = resetsAt === undefined ? undefined : new Date(resetsAt);
  if (!at || !(at.getTime() > now)) {
    return undefined;
  }

  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(at);
  const days = Math.round((startOfDay(at) - startOfDay(new Date(now))) / (24 * 3600_000));
  if (days <= 0) {
    return t('managedSession.limitReset.today', { time });
  }

  if (days === 1) {
    return t('managedSession.limitReset.tomorrow', { time });
  }

  if (days < 7) {
    const day =
      new Intl.Locale(locale).language === 'pl'
        ? POLISH_WEEKDAY[at.getDay()]
        : new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(at);

    return t('managedSession.limitReset.weekday', { day, time });
  }

  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(at);

  return t('managedSession.limitReset.date', { date, time });
}
