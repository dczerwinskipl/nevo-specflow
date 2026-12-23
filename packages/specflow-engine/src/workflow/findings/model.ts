import type {
  FindingChangeKind,
  FindingSeverity,
  FindingState,
} from '@nevo/specflow-contracts/documents';

import type { AttemptRecord, OwnerActor } from '../state/model';

/**
 * The findings of a workflow run (ADR 0040). A run stores only what its attempts and the owner said:
 * a finish records its changes with its result ({@link AttemptFindings}), a decision of the owner
 * outside a finish is a file of the run's history ({@link FindingDecision}). What is open is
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

/** What the attempt's result says about findings, whether or not the result is in effect. */
export function recordedFindingsOf(record: AttemptRecord): readonly FindingChange[] {
  const outcome = record.outcome;
  const data =
    outcome?.kind === 'transition' ? (outcome.hostData as AttemptFindings | undefined) : undefined;

  return data?.kind === 'findings' ? data.findings : [];
}

/** The states the owner decides outside a finish; each closes the finding for good. */
export type FindingDecisionState = Extract<FindingState, 'rejected' | 'risk-accepted'>;

/**
 * The owner's decision about an open finding outside a finish: one create-only file in the history
 * folder of the run, so a finding is decided at most once.
 */
export interface FindingDecision {
  /** The Task whose run has the finding; absent for the Specification run. */
  readonly taskId?: string;
  readonly finding: string;
  readonly state: FindingDecisionState;
  readonly reason: string;
  readonly at: string;
  readonly actor: OwnerActor;
  /** The sequence of the run's latest record when the owner decided (its active attempt included). */
  readonly after: number;
}

export const findingNumber = (id: string): number => Number.parseInt(id.slice(1), 10);

const FINDING_ID = /^F[1-9]\d{0,8}$/u;
export const isFindingId = (id: string): boolean => FINDING_ID.test(id);
