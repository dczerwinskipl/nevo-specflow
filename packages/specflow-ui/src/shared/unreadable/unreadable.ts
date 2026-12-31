import { asApiError, isReplacedRepository } from '../../api';
import type { MessageKey } from '../../i18n/message';

/**
 * Why something the Runtime holds could not be read, as the owner is told it. Never "not
 * supported": a read that fails now may work in a moment.
 * - `busy`: the Runtime said so (the project control lock was held: `CONTROL_LOCK_BUSY` or a 503
 *   with `Retry-After`), e.g. while SpecFlow recovers from a stop;
 * - `source`: the Runtime could not read its source (`specification_source_unavailable` without
 *   `Retry-After`, a section's `source_unavailable`): busy, recovering or a file it cannot read;
 * - `recovery`: the project lock is held by a process nothing proves stopped (or is corrupt):
 *   only an operator's recovery helps, and the copy names the command;
 * - `replaced`: the project's Git repository is another one than when SpecFlow started
 *   (`PROJECT_HOME_MISMATCH`): only a restart helps;
 * - `worktreeMissing`, `worktreeMismatch`, `manifestMissing`: the folder of the worktree is not at its
 *   place, is another one than SpecFlow registered, or has no files of the Specification: a person
 *   puts them back;
 * - `worktreeUnreadable`: the system does not let SpecFlow read that folder: permissions, or a program
 *   that holds it;
 * - `manifestInvalid`: a `specification.yaml` in the worktree is not valid: a person corrects it;
 * - `unreachable`: no answer from the Runtime (offline, timeout);
 * - `failed`: anything else (an unexpected server error or answer).
 */
export type UnreadableCause =
  | 'busy'
  | 'recovery'
  | 'source'
  | 'replaced'
  | 'worktreeMissing'
  | 'worktreeMismatch'
  | 'worktreeUnreadable'
  | 'manifestMissing'
  | 'manifestInvalid'
  | 'unreachable'
  | 'failed';

/** What is wrong with the checkout of a Specification, from the code of the answer. */
const CHECKOUT_CAUSES: Readonly<Record<string, UnreadableCause>> = {
  SPEC_WORKSPACE_UNAVAILABLE: 'worktreeMissing',
  SPEC_WORKSPACE_MISMATCH: 'worktreeMismatch',
  SPEC_WORKSPACE_UNREADABLE: 'worktreeUnreadable',
  SPEC_MANIFEST_MISSING: 'manifestMissing',
  SPEC_MANIFEST_INVALID: 'manifestInvalid',
};

/** The cause of a failed read, from the classified error of its request. */
export function unreadableCauseOf(error: unknown): UnreadableCause {
  const failure = asApiError(error, { operation: 'read', method: 'GET' });
  if (!failure) {
    return 'failed';
  }

  switch (failure.kind) {
    case 'network':
    case 'timeout':
      return 'unreachable';
    case 'unavailable':
      return failure.code === 'CONTROL_LOCK_BUSY' || failure.retryAfterMs !== undefined
        ? 'busy'
        : failure.code === 'CONTROL_LOCK_RECOVERY_REQUIRED'
          ? 'recovery'
          : isReplacedRepository(failure)
            ? 'replaced'
            : (CHECKOUT_CAUSES[failure.code ?? ''] ?? 'source');
    default:
      return 'failed';
  }
}

/** The cause of a section the Runtime could not read, from its `reason`. */
export function unreadableCauseOfSection(reason: string | undefined): UnreadableCause {
  return reason === 'source_busy' ? 'busy' : reason === 'source_recovery' ? 'recovery' : 'source';
}

/** The plain-language reason and what to do next, one line each. */
export function unreadableCopy(cause: UnreadableCause): {
  readonly title: MessageKey;
  readonly description: MessageKey;
} {
  return {
    title: `unreadable.${cause}.title` as MessageKey,
    description: `unreadable.${cause}.description` as MessageKey,
  };
}

/** Whether the cause stays until a person does something: no later read succeeds by itself. */
export function isLastingCause(cause: UnreadableCause): boolean {
  return cause === 'replaced' || Object.values(CHECKOUT_CAUSES).includes(cause);
}

/** A cause of {@link isLastingCause} as text over data that was read earlier. */
export function lastingCauseText(cause: UnreadableCause): readonly MessageKey[] | undefined {
  if (!isLastingCause(cause)) {
    return undefined;
  }

  const { title, description } = unreadableCopy(cause);

  // The description of a replaced repository says all of it.
  return cause === 'replaced' ? [description] : [title, description];
}
