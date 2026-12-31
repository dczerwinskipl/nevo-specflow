import {
  BranchRemoteError,
  type BranchRemoteErrorCode,
  type BranchRemoteState,
} from '@nevo/specflow-engine';

const STATUS: Readonly<Record<BranchRemoteErrorCode, 409 | 422 | 503>> = {
  PUSH_NO_REMOTE: 422,
  PUSH_BLOCKED: 409,
  PUSH_BUSY: 409,
  PUSH_STALE: 409,
  PUSH_CONFIRMATION_REQUIRED: 409,
  PUSH_REJECTED: 409,
  PUSH_REFUSED: 409,
  PUSH_FAILED: 503,
  PULL_STALE: 409,
  BRANCH_BLOCKED: 409,
};

/** A refused push or pull as an HTTP answer, with the branch's state as this caller may read it. */
export function branchRemoteRefusal(
  error: unknown,
  present: (state: BranchRemoteState) => unknown,
) {
  if (!(error instanceof BranchRemoteError)) {
    return undefined;
  }

  const { code, message, details } = error;
  const { state, ...named } = details;

  return {
    status: STATUS[code],
    body: { error: code, code, message, ...named, ...(state ? { state: present(state) } : {}) },
  };
}
