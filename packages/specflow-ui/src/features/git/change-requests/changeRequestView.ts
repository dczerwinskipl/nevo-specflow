import type { ChangeRequest, CiSummary, HostingProvider } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { elapsedSince } from '../../../shared/operations/panel/relativeTime';
import { sameDay } from '../../../shared/operations/panel/historyDay';

/** `#82 Title`, the name a reader finds it by on the host. */
export const nameOf = ({ reference, title }: ChangeRequest) => `${reference} ${title}`;

export const ciResult = (result: CiSummary['result']): Message =>
  message(`git.changeRequests.result.${result}`);

/** A length of time in one unit: `2 s`, `5 min`. */
export function duration(seconds: number, locale: string): string {
  const { value, unit } = elapsedSince(new Date(0).toISOString(), seconds * 1000)!;

  const amount = Math.max(1, value);

  // The symbol of the second is the same in every language; Intl shortens the word ("2 sek.").
  return unit === 'second'
    ? `${amount} s`
    : new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(amount);
}

/** The time of today, the date of another day: `14:02`, `22 Dec`. */
export function moment(iso: string, now: number, locale: string): string {
  const at = new Date(iso);

  return new Intl.DateTimeFormat(
    locale,
    sameDay(at, new Date(now)) ? { timeStyle: 'short' } : { month: 'short', day: 'numeric' },
  ).format(at);
}

function dayOf(iso: string, now: number, locale: string): Message | string {
  const at = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);

  return sameDay(at, new Date(now))
    ? message('git.changeRequests.day.today')
    : sameDay(at, yesterday)
      ? message('git.changeRequests.day.yesterday')
      : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(at);
}

/** How one that is not open ended; a merge into another branch than the Specification's names it. */
export function endedText(
  { state, base, endedAt }: ChangeRequest,
  integration: string | undefined,
  now: number,
  locale: string,
): Message {
  const day = endedAt === undefined ? '' : dayOf(endedAt, now, locale);

  return state === 'closed'
    ? message('git.changeRequests.closed', { day })
    : integration !== undefined && base !== integration
      ? message('git.changeRequests.mergedInto', { branch: base })
      : message('git.changeRequests.merged', { day });
}

/** The state of an open one without a result: the host does not say it, or no check has a say. */
export const openText = ({ draft }: ChangeRequest): Message =>
  message(draft ? 'git.changeRequests.draft' : 'git.changeRequests.open');

/** `Pull requests` or `Merge requests`, by the provider's word. */
export const titleOf = ({ term }: HostingProvider): Message =>
  message(`git.changeRequests.title.${term}`);
