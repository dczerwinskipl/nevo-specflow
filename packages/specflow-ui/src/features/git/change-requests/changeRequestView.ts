import type {
  CreateChangeRequestState,
  ChangeRequest,
  ChangeRequestHeadline,
  CiSummary,
  HostingProvider,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { sameDay } from '../../../shared/operations/panel/historyDay';

/** `#82 Title`, the name a reader finds it by on the host. */
export const nameOf = ({ reference, title }: ChangeRequest) => `${reference} ${title}`;

/** What the branch waits for before a new one can be created; the Runtime names it. */
export function createsAfter(
  state: CreateChangeRequestState | undefined,
): 'agent-working' | 'update-first' | 'pull-first' | undefined {
  return state === 'agent-working' || state === 'update-first' || state === 'pull-first'
    ? state
    : undefined;
}

export const ciResult = (result: CiSummary['result']): Message =>
  message(`git.changeRequests.result.${result}`);

/** The headlines that are the result of CI. */
export const CI_HEADLINES: Partial<Record<ChangeRequestHeadline, CiSummary['result']>> = {
  'ci-failed': 'failed',
  'ci-running': 'running',
  'ci-not-started': 'not-started',
  'ci-waiting': 'waiting',
  'ci-passed': 'passed',
  'no-checks': 'none',
};

/** How long something took: `2 s`, `5 min`, `1 hr 31 min`. */
export function duration(seconds: number, locale: string): string {
  const say = (unit: 'minute' | 'hour', amount: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(amount);
  // The symbol of the second is the same in every language; Intl shortens the word ("2 sek.").
  if (seconds < 45) {
    return `${Math.max(1, Math.round(seconds))} s`;
  }

  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return [
    ...(hours > 0 ? [say('hour', hours)] : []),
    ...(rest > 0 ? [say('minute', rest)] : []),
  ].join(' ');
}

/** The time of today, the date of another day: `14:02`, `22 Dec`. */
export function moment(iso: string, now: number, locale: string): string {
  const at = new Date(iso);

  return new Intl.DateTimeFormat(
    locale,
    sameDay(at, new Date(now)) ? { timeStyle: 'short' } : { month: 'short', day: 'numeric' },
  ).format(at);
}

/** "today at 22:10", "yesterday", "December 11": how long ago one ended. */
function dayOf(iso: string, now: number, locale: string): Message | string {
  const at = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);

  return sameDay(at, new Date(now))
    ? message('git.changeRequests.day.today', { time: moment(iso, now, locale) })
    : sameDay(at, yesterday)
      ? message('git.changeRequests.day.yesterday')
      : new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(at);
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
    ? endedAt === undefined
      ? message('git.changeRequests.closedUndated')
      : message('git.changeRequests.closed', { day })
    : integration !== undefined && base !== integration
      ? message('git.changeRequests.mergedInto', { branch: base })
      : message('git.changeRequests.merged', { day });
}

/** The state of an open one without a result: the host does not say it, or no check has a say. */
export const openText = ({ draft }: ChangeRequest): Message =>
  message(draft ? 'git.changeRequests.draft' : 'git.changeRequests.open');

/** What the Runtime found most worth saying of an open one; the screen chooses only the words. */
export function headlineText(
  headline: ChangeRequestHeadline,
  { base }: Pick<ChangeRequest, 'base'>,
  { name: provider }: HostingProvider,
): Message {
  switch (headline) {
    case 'ci-failed':
    case 'ci-running':
    case 'ci-not-started':
    case 'ci-waiting':
    case 'ci-passed':
    case 'no-checks':
      return ciResult(CI_HEADLINES[headline] ?? 'none');
    default:
      return message(`git.changeRequests.headline.${headline}`, { base, provider });
  }
}

/** The state in one phrase: the headline of an open one, else how it stands or how it ended. */
export function stateText(
  {
    changeRequest,
    provider,
    integration,
  }: {
    readonly changeRequest: ChangeRequest;
    readonly provider: HostingProvider;
    readonly integration?: string | undefined;
  },
  now: number,
  locale: string,
): Message {
  const { state, draft, headline } = changeRequest;
  if (state !== 'open') {
    return endedText(changeRequest, integration, now, locale);
  }

  if (!headline) {
    return openText(changeRequest);
  }

  const text = headlineText(headline, changeRequest, provider);

  return draft ? message('git.changeRequests.draftWithResult', { result: text }) : text;
}

/** What the icon of a pull request says; `undefined` for an open one, the usual state. */
export const iconText = (
  changeRequest: ChangeRequest,
  integration: string | undefined,
  now: number,
  locale: string,
): Message | undefined =>
  changeRequest.state !== 'open'
    ? endedText(changeRequest, integration, now, locale)
    : changeRequest.draft
      ? openText(changeRequest)
      : undefined;

/** `Pull requests` or `Merge requests`, by the provider's word. */
export const titleOf = ({ term }: HostingProvider): Message =>
  message(`git.changeRequests.title.${term}`);
