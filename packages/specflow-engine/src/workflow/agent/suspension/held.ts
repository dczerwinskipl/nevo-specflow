import { canonicalJson } from '@nevo/workflow';

import { sha256Hex } from '../../../hash';
import type { HeldSuspensionFacts } from '../../../specs/uncommitted/attempts';
import type { AgentAttemptJournal, AgentDeclaredPath } from '../journal/model';

/**
 * A suspension held for the owner (#328 S3a, option H): an agent attempt of a Task work step whose
 * proposal takes an escalating transition while the attempt has uncommitted work, and whose
 * transition does not delegate committing it (`work.delegated: [commit]`). The finalize judges the
 * proposal as for any finish, records it `held` in the attempt's journal and publishes nothing: the
 * attempt stays open (core `active`), its Turn's claim settles as after any Turn, and its paths are
 * held (`held-suspension`) until the owner decides:
 *
 * - **Confirm**: the held finish is published as the attempt's own write and the attempt commit runs
 *   labelled work in progress (`Nevo-Outcome: suspended`, `Nevo-Work: commit`);
 * - **Reject**: the proposal is refused (`WORKFLOW_SUSPENSION_REJECTED`) and the same attempt
 *   continues, the owner's feedback queued for its next Turn; nothing is committed, stashed or
 *   discarded.
 *
 * Pure helpers over the journal; the operations are in `decide.ts`.
 */

/** A disposition of the agent's work at a suspension. */
export type SuspensionWork = 'commit' | 'set-aside' | 'discard';

/**
 * The disposition the definition applies without the owner (`work.delegated`) for an escalating
 * proposal, `undefined` when the owner decides: the agent's explicit `proposed` one if delegated;
 * without one, the delegated set's only one of `commit` and `set-aside`. `discard` is never
 * implicit: only an explicit `--work discard` the definition delegates applies it.
 */
export function delegatedWorkOf(
  delegated: readonly SuspensionWork[] | undefined,
  proposed: SuspensionWork | undefined,
): SuspensionWork | undefined {
  const set = delegated ?? [];
  if (proposed !== undefined) {
    return set.includes(proposed) ? proposed : undefined;
  }

  const implicit = set.filter((work) => work !== 'discard');

  return implicit.length === 1 ? implicit[0] : undefined;
}

/** The journal-only refusal code of a held proposal the owner rejected. */
export const SUSPENSION_REJECTED_CODE = 'WORKFLOW_SUSPENSION_REJECTED';
/** The journal-only refusal code of a held proposal whose attempt the owner took over. */
export const SUSPENSION_TAKEN_OVER_CODE = 'WORKFLOW_SUSPENSION_TAKEN_OVER';

/** Whether the attempt's suspension waits for the owner (held, or its Confirm is being applied). */
export function isSuspensionHeld(journal: AgentAttemptJournal): boolean {
  return journal.proposal?.state === 'held';
}

/**
 * What the owner's Confirm commits and applies, as one digest: the attempt, the transition and the
 * work judged at the finalize (each declared path with its hash). A newer held proposal of the same
 * attempt (after a Reject and a Continue) has another digest, so a Confirm of what the owner saw
 * earlier is refused.
 */
export function heldSuspensionDigest(journal: AgentAttemptJournal): string {
  const proposal = journal.proposal;

  return sha256Hex(
    canonicalJson({
      attemptId: journal.operationId,
      // Each hold of the attempt is its own: the same proposal of a later Turn, held again after a
      // Reject, differs by the Turn that proposed it and when it was held.
      invocationId: proposal?.invocationId ?? '',
      heldAt: journal.suspension?.heldAt ?? '',
      requestDigest: proposal?.requestDigest ?? '',
      transition: proposal?.transition ?? '',
      ...(proposal?.work !== undefined ? { work: proposal.work } : {}),
      declared: (proposal?.judged?.declared ?? []).map((entry) => ({
        path: entry.path,
        sha256: entry.sha256,
        ...(entry.oversize ? { oversize: true } : {}),
      })),
    }),
  );
}

/** The held suspension as a hold names it; `undefined` when none is held. */
export function heldSuspensionFactsOf(
  journal: AgentAttemptJournal,
): HeldSuspensionFacts | undefined {
  const proposal = journal.proposal;
  if (proposal?.state !== 'held' || journal.suspension === undefined) {
    return undefined;
  }

  const feedback = (proposal.input as { readonly feedback?: unknown }).feedback;

  return {
    transition: proposal.transition,
    ...(typeof feedback === 'string' && feedback.trim() !== '' ? { feedback } : {}),
    ...(proposal.work !== undefined ? { work: proposal.work } : {}),
    digest: heldSuspensionDigest(journal),
    heldAt: journal.suspension.heldAt,
  };
}

/** The declared paths a held proposal was judged on (what Confirm commits besides SpecFlow's). */
export function heldDeclaredOf(journal: AgentAttemptJournal): readonly AgentDeclaredPath[] {
  return journal.proposal?.state === 'held' ? (journal.proposal.judged?.declared ?? []) : [];
}

/**
 * The journal of an attempt the owner took over (F17): a held suspension ends with it, refused
 * (`WORKFLOW_SUSPENSION_TAKEN_OVER`). Taking over is no disposition: the work stays uncommitted, as
 * for any taken-over attempt, and the owner's attempt decides what happens to it.
 */
export function withHeldSuspensionTakenOver(journal: AgentAttemptJournal): AgentAttemptJournal {
  if (journal.proposal?.state !== 'held') {
    return journal;
  }

  const { suspension, ...rest } = journal;

  return {
    ...rest,
    // Kept, ended: the history still says the agent proposed it before the owner took over.
    ...(suspension ? { suspension: { ...suspension, state: 'taken-over' as const } } : {}),
    proposal: {
      ...journal.proposal,
      state: 'refused',
      refusal: {
        code: SUSPENSION_TAKEN_OVER_CODE,
        message: 'The owner took the attempt over while its suspension waited for them.',
      },
    },
  };
}
