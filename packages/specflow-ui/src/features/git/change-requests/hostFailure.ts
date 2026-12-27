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
        ...(signIn?.command !== undefined
          ? { signIn: { label: 'git.changeRequests.host.command', code: signIn.command } }
          : signIn?.variable !== undefined
            ? { signIn: { label: 'git.changeRequests.host.variable', code: signIn.variable } }
            : {}),
      };
    }

    case 'forbidden':
    case 'not-found':
    case 'moved':
      return {
        text: message('git.changeRequests.host.noAccess', { provider }),
        ...old,
        refresh: true,
      };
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
