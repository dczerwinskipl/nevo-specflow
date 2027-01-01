/** "21:26" today, "yesterday, 14:10", "22 Dec, 09:33": when a commit was made. */
export function commitTime(iso: string, now: number, locale: string): string {
  const at = new Date(iso);
  const today = new Date(now);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
  if (at.toDateString() === today.toDateString()) {
    return time;
  }

  return `${dayText(iso, now, locale)}, ${time}`;
}

/** "today", "yesterday", "22 Dec": the day something happened. */
export function dayText(iso: string, now: number, locale: string): string {
  const at = new Date(iso);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const daysAgo = [today, yesterday].findIndex((day) => day.toDateString() === at.toDateString());

  return daysAgo >= 0
    ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-daysAgo, 'day')
    : new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        ...(at.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
      }).format(at);
}
