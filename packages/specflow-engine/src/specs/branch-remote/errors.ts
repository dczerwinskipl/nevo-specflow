import type { RemoteFailure } from '../../version-control/remote/port';
import type { BranchUpdateBlocker } from '../branch-update';
import type { BranchRemoteState } from './state';

export type BranchRemoteErrorCode =
  /** The project has no remote. */
  | 'PUSH_NO_REMOTE'
  /** The preconditions do not hold; `blockers` says what, why and what to do. */
  | 'PUSH_BLOCKED'
  /** This process is pushing the branch already. */
  | 'PUSH_BUSY'
  /** The checkout is not on the branch and commit the request names. */
  | 'PUSH_STALE'
  /** The remote does not have the branch yet: publishing it needs `publish`. */
  | 'PUSH_CONFIRMATION_REQUIRED'
  /** The remote's branch has commits this one does not. Nothing was sent. */
  | 'PUSH_REJECTED'
  /** The `pre-push` hook or the remote refused it; `refusedBy` and `detail` say which and why. */
  | 'PUSH_REFUSED'
  /** Git could not reach the remote or finish; the remote does not show the commit. */
  | 'PUSH_FAILED'
  /** Of a branch by its name: SpecFlow does not write to it, or not now; `blockers` says why. */
  | 'BRANCH_BLOCKED'
  /** The same of a pull, or the project has another integration branch than the request names. */
  | 'PULL_STALE';

export interface BranchRemoteErrorDetails {
  readonly blockers?: readonly BranchUpdateBlocker[];
  /** How the branch stands now. */
  readonly state?: BranchRemoteState;
  readonly refusedBy?: 'pre-push-hook' | 'remote';
  /** What the hook or the remote printed. */
  readonly detail?: string;
  readonly failure?: RemoteFailure;
}

/** A push or pull that was refused or failed. No local branch, file or commit changed. */
export class BranchRemoteError extends Error {
  readonly code: BranchRemoteErrorCode;
  readonly details: BranchRemoteErrorDetails;

  constructor(
    code: BranchRemoteErrorCode,
    message: string,
    details: BranchRemoteErrorDetails = {},
  ) {
    super(message);
    this.code = code;
    this.details = details;
    this.name = 'BranchRemoteError';
  }
}
