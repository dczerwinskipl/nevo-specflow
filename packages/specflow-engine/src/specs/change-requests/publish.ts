import type { SpecFlowEngine } from '../../application';
import { BranchRemoteError, pushBranch } from '../branch-remote';
import type { MergedChange } from '../branch-update';
import {
  readProposedBranch,
  type ChangeRequestPush,
  type NewChangeRequest,
  type ProposedBranch,
} from './new-change-request';

export interface ChangeRequestPublication extends Pick<ProposedBranch, 'branch' | 'head' | 'base'> {
  readonly specId: string;
  /** The push the user allowed; absent: none was asked for. */
  readonly push?: ChangeRequestPush['kind'];
  readonly merged: readonly MergedChange[];
}

/** Nothing was sent: the branch cannot be proposed, or is not the one the user saw. */
export class NewChangeRequestError extends Error {
  readonly code: 'CHANGE_REQUEST_UNAVAILABLE' | 'CHANGE_REQUEST_STALE';
  /** With `CHANGE_REQUEST_UNAVAILABLE`; `nothing-new` also when a push could not send it. */
  readonly reason?: Exclude<NewChangeRequest, 'available'> | 'nothing-new';

  constructor(
    code: NewChangeRequestError['code'],
    message: string,
    reason?: NewChangeRequestError['reason'],
  ) {
    super(message);
    this.name = 'NewChangeRequestError';
    this.code = code;
    if (reason !== undefined) {
      this.reason = reason;
    }
  }
}

/**
 * Makes the remote have the branch as the user saw it, so that the host can show it in a new change
 * request: pushes it when that is needed and allowed. Repeating it is safe. A refused push is the
 * `BranchRemoteError` of `pushBranch`.
 */
export async function publishChangeRequestBranch(
  engine: SpecFlowEngine,
  { specId, branch, head, base, push, merged }: ChangeRequestPublication,
): Promise<{ readonly pushed: boolean }> {
  const found = await readProposedBranch(engine, specId, merged);
  if (typeof found !== 'object') {
    throw new NewChangeRequestError(
      'CHANGE_REQUEST_UNAVAILABLE',
      'A change request cannot be created from the branch now.',
      found ?? 'nothing-new',
    );
  }

  if (found.branch !== branch || found.head !== head || found.base !== base) {
    throw new NewChangeRequestError(
      'CHANGE_REQUEST_STALE',
      'The branch has changed. Check it and create the change request again.',
    );
  }

  if (found.push === undefined) {
    return { pushed: false };
  }

  if (push === undefined || (found.push.kind === 'new-branch' && push !== 'new-branch')) {
    throw new BranchRemoteError(
      'PUSH_CONFIRMATION_REQUIRED',
      'The remote does not have the branch as it is here. Confirm the push.',
    );
  }

  // ADR 0047: a checkout with an unfinished Git operation is refused here, before the push.
  const { pushed } = await pushBranch(engine, {
    specId,
    branch,
    head,
    publish: push === 'new-branch',
    merged,
  });

  return { pushed };
}
