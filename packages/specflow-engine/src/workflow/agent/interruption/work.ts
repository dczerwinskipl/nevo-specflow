import { canonicalJson } from '@nevo/workflow';

import { sha256Hex } from '../../../hash';
import type { LedgerEntry } from '../../../specs/durable/ledger/model';
import {
  attemptInvocations,
  selectAttemptLedgerEntries,
} from '../finalize/attempt-commit/selection';
import { isSpecFlowRecord } from '../history/records';
import type { AgentAttemptJournal, AgentDeclaredPath } from '../journal/model';

/**
 * What an open agent attempt's work is when the owner interrupts it (ADR 0036), from its journal and
 * the Specification's ledger alone. Pure: no I/O, no Git. The interrupt then verifies it against the
 * checkout (`verify.ts`).
 *
 * - `ledger` (L): the ledger entries only the attempt's Turns made (the attempt commit's own rule,
 *   `selectAttemptLedgerEntries`); `mixed`: entries it shares with another author (refused);
 * - `records` (R) ⊆ L: SpecFlow's own records (`isSpecFlowRecord`), committed with the interrupt
 *   whatever its `work`, never "work" themselves;
 * - `documents` (D) = L \ R: the Specification and Task documents and Task drafts it wrote;
 * - `declared` (W, as recorded): the paths of the dirty set recorded when its last Turn settled that
 *   no ledger entry of the Specification holds, each with the hash recorded then. None when no Turn
 *   settled.
 */
export interface InterruptionWork {
  readonly ledger: readonly string[];
  readonly mixed: readonly string[];
  readonly records: readonly string[];
  readonly documents: readonly string[];
  readonly declared: readonly AgentDeclaredPath[];
}

export function interruptionWorkOf(
  journal: AgentAttemptJournal,
  entries: readonly LedgerEntry[],
  directory: string,
): InterruptionWork {
  const selected = selectAttemptLedgerEntries(entries, attemptInvocations(journal));
  const held = new Set(entries.map((entry) => entry.path));
  const records = selected.paths.filter((path) => isSpecFlowRecord(path, directory));
  const documents = selected.paths.filter((path) => !isSpecFlowRecord(path, directory));
  const declared = (journal.dirtySet?.paths ?? [])
    .filter((entry) => !held.has(entry.path))
    .map((entry): AgentDeclaredPath => ({
      path: entry.path,
      sha256: entry.sha256,
      ...(entry.oversize ? { oversize: true as const } : {}),
    }));

  return { ledger: selected.paths, mixed: selected.mixed, records, documents, declared };
}

/** Whether the work holds anything of the attempt's own beyond SpecFlow's records. */
export function hasInterruptionWork(
  work: Pick<InterruptionWork, 'documents' | 'declared'>,
): boolean {
  return work.documents.length > 0 || work.declared.length > 0;
}

/** The paths the interrupt names to the owner: the documents and the declared files, sorted. */
export function interruptionPathsOf(
  work: Pick<InterruptionWork, 'documents' | 'declared'>,
): readonly string[] {
  return [...new Set([...work.documents, ...work.declared.map((entry) => entry.path)])].sort();
}

/**
 * `interruptsDigest`: what the owner is shown and names, as one digest over the attempt, its last
 * Turn, when that Turn's dirty set was recorded, the declared files with their hashes, the ledger
 * paths and the proposal's state. Git-free, so the projection and `workflow actions` can show it; a
 * new Turn (an automatic Continue) changes it.
 */
export function interruptsDigestOf(journal: AgentAttemptJournal, work: InterruptionWork): string {
  return sha256Hex(
    canonicalJson({
      attemptId: journal.operationId,
      lastInvocationId: journal.turns.at(-1)!.invocationId,
      dirtySetRecordedAt: journal.dirtySet?.recordedAt ?? '',
      declared: work.declared.map((entry) => ({
        path: entry.path,
        sha256: entry.sha256,
        ...(entry.oversize ? { oversize: true } : {}),
      })),
      ledger: [...work.ledger],
      proposalState: journal.proposal?.state ?? '',
    }),
  );
}

/** The digest the interrupt records for its request, so the same request replays. */
export function interruptRequestDigest(input: {
  readonly step: string;
  readonly attempt: number;
  readonly requestId: string;
  readonly work: 'none' | 'commit' | 'set-aside' | 'discard';
  readonly interruptsDigest: string;
}): string {
  return sha256Hex(
    canonicalJson({
      kind: 'interrupt',
      step: input.step,
      attempt: input.attempt,
      requestId: input.requestId,
      work: input.work,
      interruptsDigest: input.interruptsDigest,
    }),
  );
}
