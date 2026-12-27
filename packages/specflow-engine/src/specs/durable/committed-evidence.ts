import { GitCapabilityError } from '../../git/errors';

/**
 * Files already exist when a commit is attempted, so a policy refusal (`BRANCH_PROTECTED`,
 * `COMMIT_BLOCKED`) there is surfaced as `COMMIT_FAILED` (recovery required), never as the "nothing
 * was created" admission codes. Any other error is returned unchanged.
 */
export function guardRefusalAsCommitFailed(error: unknown): unknown {
  if (
    error instanceof GitCapabilityError &&
    (error.code === 'BRANCH_PROTECTED' || error.code === 'COMMIT_BLOCKED')
  ) {
    return new GitCapabilityError(
      'COMMIT_FAILED',
      'The Engine commit failed.',
      error.code + ':' + (error.reason ?? ''),
    );
  }

  return error;
}
