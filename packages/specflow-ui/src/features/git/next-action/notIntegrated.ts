import type { NotIntegrated, NotIntegratedReason } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import type { NextAction, NextKind } from './action';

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

/** Some of the work is not in the integration branch: the screen counts it. */
const isWorkMissing = (reason: NotIntegratedReason) =>
  reason === 'push-first' ||
  reason === 'update-first' ||
  reason === 'request-missing' ||
  reason === 'records-missing';

/** `next`: the action of the screen, where it is about the same thing. */
export function refusedCloseText(
  { reason, branch, changeRequest }: NotIntegrated,
  next: NextAction | undefined,
  host: Message | string,
): Message {
  switch (reason) {
    case 'no-remote':
    case 'no-integration-branch':
      return message(`git.next.closing.because.${reason}`, { target: branch });
    case 'not-fetched':
    case 'signed-out':
    case 'no-access':
    case 'host-silent':
    case 'specification-changed-in-main':
      return message(`git.next.closing.${reason}`, { host, target: branch });
    case 'agent-working':
      return message('git.next.agentWorking');
    case 'request-open':
      return changeRequest
        ? message('git.next.refused.request-open', { number: changeRequest.number })
        : message('git.next.refused.merge-by-hand', { branch });
    case 'push-first':
    case 'update-first':
    case 'request-missing':
    case 'records-missing':
      return next?.line?.text ?? message('git.next.refused.missing', { branch });
    default:
      return message(`git.next.refused.${reason}`, { branch });
  }
}

/** When it can be closed, or where the missing work comes from. */
export function refusedCloseDetail(
  { reason }: NotIntegrated,
  /** The pull request that was merged before. */
  merged: string | undefined,
): Message | undefined {
  if (reason === 'request-open' || reason === 'merge-by-hand') {
    return message('git.next.refused.afterMerge');
  }

  return isWorkMissing(reason) && merged !== undefined
    ? message('git.next.refused.since', { reference: merged })
    : undefined;
}
