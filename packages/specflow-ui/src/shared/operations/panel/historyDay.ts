import type { TFunction } from 'i18next';

/** The same calendar day, in local time. */
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** The day as the history names it: Today, Yesterday, else a short date. */
export function historyDay(t: TFunction, at: Date, locale: string, now = new Date()): string {
  if (sameDay(at, now)) {
    return t('workflowExecution.attemptHistory.day.today');
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, yesterday)) {
    return t('workflowExecution.attemptHistory.day.yesterday');
  }

  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(at);
}
