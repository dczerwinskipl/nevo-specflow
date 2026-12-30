/** "21:26" today, "yesterday, 14:10", "22 Dec, 09:33": when a commit was made. */
export function commitTime(iso: string, now: number, locale: string): string {
  const at = new Date(iso);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
  if (at.toDateString() === today.toDateString()) {
    return time;
  }

  const day =
    at.toDateString() === yesterday.toDateString()
      ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')
      : new Intl.DateTimeFormat(locale, {
          day: 'numeric',
          month: 'short',
          ...(at.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
        }).format(at);

  return `${day}, ${time}`;
}
