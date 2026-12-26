import { isHttpClientError } from '@nevo/http-client';
import type { BranchRemoteErrorBody, FastForward } from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../api';
import { message, type Message } from '../../../i18n/message';

/** What a push or a pull that did not happen says, in one line; Git's own words are details. */
export interface RemoteNotice {
  readonly tone: 'attention' | 'danger';
  readonly text: Message | string;
  readonly detail?: string | undefined;
  /** The remote could not be reached: the last fetch says the same, once is enough. */
  readonly unreachable?: boolean;
}

/** The refusal body of a push or a pull (`code`, `message`, details), if the Runtime answered. */
export function branchRemoteRefusal(error: unknown): BranchRemoteErrorBody | undefined {
  if (!isApiError(error) || !isHttpClientError(error.cause)) {
    return undefined;
  }

  const data: unknown = error.cause.data;

  return typeof data === 'object' && data !== null && 'code' in data
    ? (data as BranchRemoteErrorBody)
    : undefined;
}

/** The remote has no such branch any more: the push needs the owner's confirmation. */
export const needsPublish = (error: unknown): boolean =>
  branchRemoteRefusal(error)?.code === 'PUSH_CONFIRMATION_REQUIRED';

/** Refusals the state, read again after every push, already says: diverged, blocked, pushing. */
const SAID_BY_STATE: ReadonlySet<string> = new Set([
  'PUSH_CONFIRMATION_REQUIRED',
  'PUSH_REJECTED',
  'PUSH_BLOCKED',
  'PUSH_BUSY',
  'PUSH_NO_REMOTE',
]);

export function pushNotice(error: unknown, remote: string): RemoteNotice | undefined {
  const body = branchRemoteRefusal(error);
  if (body === undefined) {
    return { tone: 'danger', text: message('git.remote.pushUnknown') };
  }

  if (SAID_BY_STATE.has(body.code)) {
    return undefined;
  }

  switch (body.code) {
    case 'PUSH_STALE':
      return { tone: 'attention', text: message('git.remote.pushStale') };
    case 'PUSH_REFUSED':
      return {
        tone: 'danger',
        text:
          body.refusedBy === 'pre-push-hook'
            ? message('git.remote.hookRefused')
            : message('git.remote.remoteRefused', { remote }),
        detail: body.detail,
      };
    case 'PUSH_FAILED':
      return {
        tone: 'danger',
        text: message(`git.remote.pushFailed.${body.failure?.kind ?? 'other'}`, { remote }),
        detail: body.failure?.detail ?? body.detail,
        unreachable: true,
      };
    default:
      return { tone: 'danger', text: body.message ?? body.error };
  }
}

export function pullErrorNotice(error: unknown): RemoteNotice {
  const body = branchRemoteRefusal(error);

  return body?.code === 'PULL_STALE'
    ? { tone: 'attention', text: message('git.remote.pullStale') }
    : {
        tone: 'danger',
        text: body ? (body.message ?? body.error) : message('git.remote.pullUnknown'),
      };
}

/**
 * A pull that moved nothing. Only what the state read again does not say: uncommitted files and a
 * branch in use. `localBranch`: the integration branch that was pulled, not the Specification's.
 */
export function pullNotice(result: FastForward, localBranch?: string): RemoteNotice | undefined {
  if (result.moved || (result.reason !== 'dirty' && result.reason !== 'busy')) {
    return undefined;
  }

  return {
    tone: 'attention',
    text:
      result.reason === 'busy'
        ? message('git.remote.pullBusy')
        : localBranch === undefined
          ? message('git.remote.pullDirty')
          : message('git.remote.pullLocalDirty', { branch: localBranch }),
  };
}
