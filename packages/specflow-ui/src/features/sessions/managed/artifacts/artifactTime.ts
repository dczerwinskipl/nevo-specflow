import type { TFunction } from 'i18next';
import { historyDay, sameDay } from '../../../../shared/operations/panel/historyDay';

/** When a version was published: the time today, with its day before that. */
export function artifactTime(t: TFunction, at: string, locale: string, now = new Date()): string {
  const date = new Date(at);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date);

  return sameDay(date, now) ? time : `${historyDay(t, date, locale, now)}, ${time}`;
}
