import type { FindingChangeKind, FindingSeverity } from '@nevo/specflow-contracts/documents';

import type { AttemptRecord } from '../state/model';

/**
 * The findings of a workflow run (ADR 0040). A run stores only what its attempts and the owner said:
 * a finish records its changes with its result ({@link AttemptFindings}), a decision of the owner
 * outside a finish is a file of the run's history (`../state/finding-decision.ts`). What is open is
 * computed from them (`./fold.ts`), never stored.
 */

/** One entry of a finish as it is recorded: a new finding with its assigned id, or one change. */
export type FindingChange =
  | {
      readonly id: string;
      readonly change: 'raised';
      readonly place: string;
      readonly severity: FindingSeverity;
      readonly text: string;
    }
  | { readonly id: string; readonly change: FindingChangeKind; readonly text: string };

/**
 * The host data of a finished attempt's result (`AttemptOutcome.hostData`): the findings it raised
 * and changed. It takes effect with the result: not while the result waits for the owner's
 * confirmation, and never once the owner rejected it.
 */
export interface AttemptFindings {
  readonly kind: 'findings';
  readonly findings: readonly FindingChange[];
}

/**
 * An entry of a finish that never took effect: as {@link FindingChange}, but a new finding has no id,
 * since the Engine assigns one only when it records the finish.
 */
export type UnrecordedFinding =
  | {
      readonly change: 'raised';
      readonly place: string;
      readonly severity: FindingSeverity;
      readonly text: string;
    }
  | { readonly id: string; readonly change: FindingChangeKind; readonly text: string };

/** What the attempt's result says about findings, whether or not the result is in effect. */
export function recordedFindingsOf(record: AttemptRecord): readonly FindingChange[] {
  const outcome = record.outcome;
  const data =
    outcome?.kind === 'transition' ? (outcome.hostData as AttemptFindings | undefined) : undefined;

  return data?.kind === 'findings' ? data.findings : [];
}
