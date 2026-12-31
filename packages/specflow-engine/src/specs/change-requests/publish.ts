import type { SpecFlowEngine } from '../../application';
import {
  assertBranchWritable,
  BranchRemoteError,
  pushBranch,
  readBranchRemoteState,
} from '../branch-remote';
import type { MergedChange } from '../branch-update';
import {
  readProposedBranch,
  type ChangeRequestPush,
  type NewChangeRequest,
  type ProposedBranch,
} from './new-change-request';

export interface ChangeRequestPublication extends Pick<ProposedBranch, 'branch' | 'head' | 'base'> {
  /** Whose branch it is; absent: `branch` is taken by its name, whoever made it. */
  readonly specId?: string;
  /** The push the user allowed; absent: none was asked for. */
  readonly push?: ChangeRequestPush['kind'];
  readonly merged: readonly MergedChange[];
}

/** Nothing was sent: the branch cannot be proposed, or is not the one the user saw. */
export class NewChangeRequestError extends Error {
  readonly code: 'CHANGE_REQUEST_UNAVAILABLE' | 'CHANGE_REQUEST_STALE';
  /** With `CHANGE_REQUEST_UNAVAILABLE`; absent: a push could not send the branch. */
  readonly reason?: Exclude<NewChangeRequest, 'available'>;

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
 * request: pushes it when that is needed and allowed. Repeating it is safe. A refused push, and a branch
 * by its name that SpecFlow does not write to, is the `BranchRemoteError` of `pushBranch`. `onPush` is called just before a push starts.
 */
export async function publishChangeRequestBranch(
  engine: SpecFlowEngine,
  { specId, branch, head, base, push, merged }: ChangeRequestPublication,
  onPush?: () => void,
): Promise<{ readonly pushed: boolean }> {
  const ref = specId ?? { branch };
  await assertBranchWritable(engine, ref);
  const found = await readProposedBranch(engine, ref, merged);
  if (found === undefined && specId === undefined) {
    await refuseBlockedPush(engine, branch);
  }

  if (typeof found !== 'object') {
    throw new NewChangeRequestError(
      'CHANGE_REQUEST_UNAVAILABLE',
      'A change request cannot be created from the branch now.',
      found,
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

  onPush?.();
  const { pushed } = await pushBranch(engine, {
    ...(specId !== undefined ? { specId } : {}),
    branch,
    head,
    publish: push === 'new-branch',
    merged,
  });

  return { pushed };
}

/** What keeps a branch by its name from being pushed is for its page to say. */
async function refuseBlockedPush(engine: SpecFlowEngine, branch: string): Promise<void> {
  const state = await readBranchRemoteState(engine, { branch }, { commits: false });
  if (state.remote !== null && state.blockers.length > 0) {
    throw new BranchRemoteError('PUSH_BLOCKED', 'The branch cannot be pushed now.', {
      blockers: state.blockers,
    });
  }
}
