import type { LedgerEntry } from '../../specs/durable/ledger/model';
import type { TaskManifest } from '../../tasks/resource/model';
import {
  attemptInvocations,
  selectAttemptLedgerEntries,
} from '../agent/finalize/attempt-commit/selection';
import {
  isSpecFlowRecord,
  registeredDocumentsOf,
  type RecordsSpecification,
} from '../agent/history/records';
import type { AgentAttemptJournal } from '../agent/journal/model';

/**
 * Whether an agent attempt's work is listed in the Git state, and as what: `taken-over` once the
 * owner took it over; `open` while it has no outcome yet and one of its Turns settled (one
 * finalized, or its dirty set recorded), whatever its last Turn is now (ended, stopped, never
 * started, or working again); else not at all (finished, returned, abandoned, or no Turn settled).
 * Pure.
 */
export function attemptWorkState(
  outcome: { readonly kind: string } | undefined,
  journal: Pick<AgentAttemptJournal, 'turns' | 'dirtySet'>,
): 'taken-over' | 'open' | undefined {
  if (outcome?.kind === 'taken-over') {
    return 'taken-over';
  }

  return outcome === undefined &&
    (journal.dirtySet !== undefined || journal.turns.some((turn) => turn.finalizedAt !== undefined))
    ? 'open'
    : undefined;
}

/**
 * An agent attempt's uncommitted work in the checkout now (ADR 0029, the one definition every view
 * shows): what its Turns wrote (the ledger entries they made, alone or `mixed`), the dirty set
 * recorded when a Turn last settled and the paths its proposal declared, as far as they are
 * uncommitted now (`dirty`), never SpecFlow's own records (`isSpecFlowRecord`). Sorted. Pure.
 */
export function attemptWorkPaths(input: {
  readonly journal: AgentAttemptJournal;
  /** The Specification's ledger entries. */
  readonly ledger: readonly LedgerEntry[];
  /** The checkout's uncommitted paths now. */
  readonly dirty: ReadonlySet<string> | ReadonlyMap<string, unknown>;
  readonly specification: RecordsSpecification;
  /** The Specification's Task manifests (a Task attempt's own registered documents). */
  readonly manifests: readonly TaskManifest[];
}): string[] {
  const { journal, specification } = input;
  const written = selectAttemptLedgerEntries(input.ledger, attemptInvocations(journal));
  const changed = (journal.dirtySet?.paths ?? []).map((entry) => entry.path);
  const declared = journal.proposal?.changes?.paths ?? [];
  const registered = registeredDocumentsOf(specification, journal.subject, input.manifests);

  return [...new Set([...written.paths, ...written.mixed, ...changed, ...declared])]
    .filter(
      (path) =>
        input.dirty.has(path) && !isSpecFlowRecord(path, specification.directory, registered),
    )
    .sort();
}
