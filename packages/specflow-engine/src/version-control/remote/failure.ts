import type { RemoteFailure } from './port';
import type { RemoteGitResult } from './process';

export const REMOTE_DETAIL_MAX = 1000;

const AUTH = [
  /Authentication failed/iu,
  /could not read (?:Username|Password)/iu,
  /terminal prompts disabled/iu,
  /user interactivity has been disabled/iu,
  // SSH lists the methods it tried; without them it is a file of the repository.
  /Permission denied \(/iu,
  /Too many authentication failures/iu,
  /Host key verification failed/iu,
  /(?:returned error:|HTTP) 40[13]\b/iu,
];
const UNREACHABLE = [
  /Could not resolve (?:host|proxy)/iu,
  /Name or service not known/iu,
  /Temporary failure in name resolution/iu,
  /Failed to connect to/iu,
  /Could ?n[o']t connect to server/iu,
  /unable to connect to/iu,
  /Connection (?:refused|reset|closed|timed out)/iu,
  /Operation timed out/iu,
  /Network is (?:unreachable|down)/iu,
  /No route to host/iu,
];

/** Git's text as it may be shown: no credentials of a URL, no control characters, its end. */
export function remoteDetailOf(stderr: string): string {
  return (
    stderr
      // To the last `@`: a password that is not URL-encoded may hold `/` or `@` itself.
      .replace(/:\/\/[^\s'"]*@/gu, '://')
      .replace(/\r\n?/gu, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/gu, ' ')
      .trim()
      .slice(-REMOTE_DETAIL_MAX)
  );
}

/** Why a network command failed, from its untranslated messages. */
export function remoteFailureOf(result: RemoteGitResult): RemoteFailure {
  const { stderr } = result;
  const matches = (patterns: readonly RegExp[]) => patterns.some((pattern) => pattern.test(stderr));
  const kind = result.timedOut
    ? 'timeout'
    : matches(AUTH)
      ? 'auth'
      : matches(UNREACHABLE)
        ? 'unreachable'
        : 'other';

  return { kind, detail: remoteDetailOf(stderr) };
}
