import { isHttpClientError } from '@nevo/http-client';
import type {
  BranchRemoteErrorBody,
  BranchUpdateBlocker,
  FastForward,
} from '@nevo/specflow-contracts/specs';
import { apiErrorMessage, isApiError, isReplacedRepository } from '../../../api';
import { message, type Message } from '../../../i18n/message';
import { blockerText } from '../branch-update/blockerText';
import { gitOperationKey } from '../read-model';

/** What a push or a pull that did not happen says, in one line; Git's own words are details. */
export interface RemoteNotice {
  readonly tone: 'attention' | 'danger';
  readonly text: Message | string;
  readonly detail?: string | undefined;
  /** The remote could not be reached: the last fetch says the same, once is enough. */
  readonly unreachable?: boolean;
}

/**
 * The refusal body of a push or a pull (`code`, `message`, details), if the Runtime answered. A
 * replaced repository is no refusal of theirs: it is said like any other failure of the Runtime.
 */
export function branchRemoteRefusal(error: unknown): BranchRemoteErrorBody | undefined {
  if (!isApiError(error) || isReplacedRepository(error) || !isHttpClientError(error.cause)) {
    return undefined;
  }

  const data: unknown = error.cause.data;

  return typeof data === 'object' && data !== null && 'code' in data
    ? (data as BranchRemoteErrorBody)
    : undefined;
}

/** Nothing is created, merged or marked as ready while the Specification is being closed. */
export function isRefusedByClosing(error: unknown): boolean {
  const body = branchRemoteRefusal(error);

  return body?.code === 'CHANGE_REQUEST_BUSY' && 'reason' in body && body.reason === 'closing';
}

/**
 * What stands in the way of a branch by its name, with the way on, when the Runtime refused to change
 * it. Of a Specification's branch its page knows it before the press.
 */
export function blockedText(error: unknown): Message | undefined {
  const body = branchRemoteRefusal(error);

  return firstBlockerText(body?.code === 'BRANCH_BLOCKED' ? body.blockers : undefined);
}

/** The first of the `blockers` a refusal of a branch by its name has. */
export function firstBlockerText(
  blockers: readonly BranchUpdateBlocker[] = [],
): Message | undefined {
  const [blocker] = blockers;
  if (!blocker) {
    return undefined;
  }

  if (blocker.kind === 'git-operation-in-progress') {
    return message('git.page.cause.operation-alone', {
      operation: message(gitOperationKey({ kind: 'rebase' })),
    });
  }

  const [first, second] = blockerText(blocker, {}) ?? [];

  return first && second ? message('git.page.sentences', { first, second }) : first;
}

/** Merging and ending a draft are refused for one reason: the page of a Specification does that. */
export const isLeftToSpecification = (error: unknown): boolean =>
  branchRemoteRefusal(error)?.code === 'BRANCH_BLOCKED';

/** The remote has no such branch any more: the push needs the owner's confirmation. */
export const needsPublish = (error: unknown): boolean =>
  branchRemoteRefusal(error)?.code === 'PUSH_CONFIRMATION_REQUIRED';

/** The branch moved since the screen was read: said about the branch as it is now. */
export const isStale = (error: unknown): boolean => {
  const code = branchRemoteRefusal(error)?.code;

  return code === 'PUSH_STALE' || code === 'PULL_STALE';
};

/** The Runtime answered, whatever it said. */
const answered = (error: unknown): boolean => isApiError(error) && error.status !== undefined;

/**
 * Whether a fetch after `error` replaces what it says: a branch that moved was read again, a remote
 * out of reach is said by the fetch, and a request without an answer is settled once a fetch
 * `succeeded`.
 */
export const replacedByFetch = (error: unknown, succeeded: boolean): boolean =>
  isStale(error) ||
  branchRemoteRefusal(error)?.code === 'PUSH_FAILED' ||
  (succeeded && !answered(error) && branchRemoteRefusal(error) === undefined);

/** A failure without a refusal of the push, the pull or the update: no permission, no answer, a broken Runtime. */
export function plainFailure(error: unknown, forbidden: Message, unknown: Message): Message {
  return isApiError(error) && answered(error)
    ? error.kind === 'forbidden'
      ? forbidden
      : apiErrorMessage(error).description
    : unknown;
}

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
    return {
      tone: 'danger',
      text: plainFailure(
        error,
        message('git.remote.pushForbidden'),
        message('git.remote.pushUnknown'),
      ),
    };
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
  const blocked = blockedText(error);
  if (blocked) {
    return { tone: 'attention', text: blocked };
  }

  return body?.code === 'PULL_STALE'
    ? { tone: 'attention', text: message('git.remote.pullStale') }
    : {
        tone: 'danger',
        text: body
          ? (body.message ?? body.error)
          : plainFailure(
              error,
              message('git.remote.pullForbidden'),
              message('git.remote.pullUnknown'),
            ),
      };
}

/**
 * A pull that moved nothing. Only what the state read again does not say: uncommitted files, files it
 * would overwrite and a branch in use. `localBranch`: the integration branch that was pulled, not the
 * Specification's.
 */
export function pullNotice(result: FastForward, localBranch?: string): RemoteNotice | undefined {
  if (!result.moved && result.reason === 'ignored-file-in-the-way') {
    const { paths, count } = result;
    const files = { count, path: paths[0] ?? '' };

    return {
      tone: 'attention',
      text:
        localBranch === undefined
          ? message('git.remote.pullOverwrites', files)
          : message('git.remote.pullLocalOverwrites', { ...files, branch: localBranch }),
      ...(count > 1 ? { detail: paths.join('\n') } : {}),
    };
  }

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
