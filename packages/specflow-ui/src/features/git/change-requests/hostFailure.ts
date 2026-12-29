import type { HostingFailure, HostingProvider } from '@nevo/specflow-contracts/specs';
import { message, type Message, type MessageKey } from '../../../i18n/message';
import { moment } from './changeRequestView';

/** Why the host's data is missing or old, in one line, with the one thing to do about it. */
export interface HostFailureNotice {
  readonly text: Message;
  /** When what is shown was read; absent when nothing is, or when `text` says it. */
  readonly dataFrom?: Message;
  readonly refresh: boolean;
  /** What to run or to set, behind a disclosure. */
  readonly signIn?: { readonly label: MessageKey; readonly code: string };
}

/** Why the host did not do something, with what to sign in with where that helps. */
export function hostRefusalText(
  { kind, retryAt, signIn }: HostingFailure,
  { name: provider }: HostingProvider,
  now: number,
  locale: string,
): Pick<HostFailureNotice, 'text' | 'signIn'> {
  switch (kind) {
    case 'no-credentials':
    case 'auth':
      return {
        text: message(
          `git.changeRequests.refusal.signIn.${signIn?.command === undefined ? 'token' : 'program'}`,
          { provider },
        ),
        ...signInOf(signIn),
      };
    case 'forbidden':
    case 'not-found':
      return { text: message('git.changeRequests.refusal.forbidden', { provider }) };
    case 'moved':
      return { text: message('git.changeRequests.refusal.moved') };
    case 'rate-limited':
      return {
        text:
          retryAt === undefined
            ? message('git.changeRequests.host.limit', { provider })
            : message('git.changeRequests.refusal.limitUntil', {
                provider,
                time: moment(retryAt, now, locale),
              }),
      };
    case 'unreachable':
    case 'timeout':
    case 'other':
      return { text: message('git.changeRequests.refusal.silent', { provider }) };
  }
}

const signInOf = (signIn: HostingFailure['signIn']): Pick<HostFailureNotice, 'signIn'> =>
  signIn?.command !== undefined
    ? { signIn: { label: 'git.changeRequests.host.command', code: signIn.command } }
    : signIn?.variable !== undefined
      ? { signIn: { label: 'git.changeRequests.host.variable', code: signIn.variable } }
      : {};

const dataFrom = (time: string) => message('git.changeRequests.host.dataFrom', { time });

export function hostFailureNotice(
  { kind, retryAt, signIn }: HostingFailure,
  { name: provider }: HostingProvider,
  /** When what is shown was read; `undefined`: nothing is shown. */
  readAt: string | undefined,
  now: number,
  locale: string,
): HostFailureNotice {
  const time = readAt === undefined ? undefined : moment(readAt, now, locale);
  const old = time === undefined ? {} : { dataFrom: dataFrom(time) };
  switch (kind) {
    case 'no-credentials':
    case 'auth': {
      const by = signIn?.command === undefined ? 'token' : 'program';

      return {
        text:
          time === undefined
            ? message(`git.changeRequests.host.signIn.${by}`, { provider })
            : message(`git.changeRequests.host.signInAgain.${by}`, { provider, time }),
        refresh: false,
        ...signInOf(signIn),
      };
    }

    case 'forbidden':
    case 'not-found':
      return {
        text: message('git.changeRequests.host.noAccess', { provider }),
        ...old,
        refresh: true,
      };
    case 'moved':
      return { text: message('git.changeRequests.refusal.moved'), ...old, refresh: true };
    case 'rate-limited':
      // When new data comes says enough about the age of this.
      return retryAt === undefined
        ? {
            text: message('git.changeRequests.host.limit', { provider }),
            ...old,
            refresh: false,
          }
        : {
            text: message('git.changeRequests.host.limitUntil', {
              provider,
              time: moment(retryAt, now, locale),
            }),
            refresh: false,
          };
    case 'unreachable':
    case 'timeout':
    case 'other':
      return {
        text: message('git.changeRequests.host.unreachable', { provider }),
        ...old,
        refresh: true,
      };
  }
}
