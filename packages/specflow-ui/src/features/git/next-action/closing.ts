import type { NotIntegratedReason, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import type { NextAction, NextKind, NextStep } from './nextAction';

/** After so many looks without an answer the host is said to be silent, not what was known before. */
const FAILED_LOOKS = 3;

/**
 * What a closing waits for: its line, and the one thing to do where it does not go on by itself. The
 * Runtime does the closing, so a line without an action asks for nothing.
 */
export function closingAction(
  { cancelling, changeRequest, standing }: SpecificationClosing,
  { host, target }: { readonly host: Message | string; readonly target: string },
): NextAction {
  const kind = standing?.kind === 'main-not-level' ? 'main-not-level' : 'closing';
  const at = (text: Message, action?: NextStep): NextAction => ({
    kind,
    line: { text, ...(changeRequest ? { to: { url: changeRequest.url } } : {}) },
    ...(action ? { action } : {}),
  });
  if (cancelling) {
    return at(message('git.next.closing.cancelling'));
  }

  if (!standing) {
    return at(message('git.next.closing.running'));
  }

  const resume = { do: 'resume-closing' } as const;
  if (standing.kind === 'main-not-level') {
    return { ...at(...mainNotLevel(standing, target)), kind: 'main-not-level' };
  }

  if (standing.kind === 'host-silent' || (standing.failedLooks ?? 0) >= FAILED_LOOKS) {
    return at(message('git.next.closing.host-silent', { host }), resume);
  }

  const number = changeRequest?.number;
  const request =
    number === undefined
      ? message('git.next.closing.request')
      : message('git.next.closing.requestNumbered', { number });
  // The CI/CD page has the pull requests of the branch, and this one has a branch of its own.
  const open = changeRequest ? ({ do: 'open-request', ...changeRequest } as const) : resume;
  const text = message(`git.next.closing.${standing.kind}`, { request, host, target });
  switch (standing.kind) {
    case 'ci-running':
      return at(text);
    case 'files-changed':
      return at(text, { do: 'cancel-closing' });
    case 'not-allowed':
      return at(text, { do: 'close' });
    case 'not-fetched':
    case 'push-refused':
    case 'request-refused':
    case 'signed-out':
    case 'no-access':
    case 'git-failed':
      return at(text, resume);
    case 'ci-failed':
    case 'ci-unknown':
    case 'review':
    case 'host-rules':
    case 'merge-by-hand':
    case 'merge-refused':
    case 'specification-changed-in-main':
    case 'other-changes':
    case 'other-base':
    case 'request-closed':
    case 'merge-not-in-main':
      return at(text, open);
  }
}

/** Closed already: only the local integration branch has not followed. */
function mainNotLevel(
  { reason, count = 0 }: NonNullable<SpecificationClosing['standing']>,
  target: string,
): readonly [Message, NextStep] {
  const resume = { do: 'resume-closing' } as const;
  switch (reason) {
    case 'own-commits':
      return [
        message('git.next.main.own-commits', { count, target }),
        { do: 'open-project-repository' },
      ];
    case 'dirty':
      return [message('git.next.main.dirty', { count }), resume];
    case 'main-folder-elsewhere':
    case 'busy':
    case 'unfinished-operation':
    case 'ignored-file-in-the-way':
    case 'archive-missing':
      return [message(`git.next.main.${reason}`, { target }), resume];
    default:
      return [message('git.next.main.other', { target }), resume];
  }
}

/**
 * The next action a refused Close speaks about, so that the dialog and the screen never name two. The
 * dialog shows the action the screen has, and says why the Close did not start.
 */
const KINDS: Readonly<Record<NotIntegratedReason, NextKind>> = {
  'no-remote': 'unread',
  'not-fetched': 'unread',
  'no-integration-branch': 'unknown',
  'signed-out': 'host-unread',
  'no-access': 'host-unread',
  'host-silent': 'host-unread',
  'request-open': 'request-open',
  'push-first': 'push-first',
  'push-blocked': 'push-first',
  'pull-first': 'pull-first',
  'update-first': 'update-first',
  'agent-working': 'agent-working',
  'request-missing': 'request-missing',
  'merge-by-hand': 'merge-by-hand',
  unknown: 'unknown',
  'taken-back': 'taken-back',
  'records-missing': 'records-missing',
  // The branch has to get the version of the integration branch first.
  'specification-changed-in-main': 'update-first',
  'other-archive-in-main': 'update-first',
};

export const kindOfRefusal = (reason: NotIntegratedReason): NextKind => KINDS[reason];
