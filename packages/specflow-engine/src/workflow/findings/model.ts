import type { FindingChangeKind, FindingSeverity } from '@nevo/specflow-contracts/documents';

import type { AttemptRecord, OwnerActor } from '../state/model';

/**
 * The findings of a workflow run (ADR 0040). A run stores only what its attempts and the owner said:
 * a finish records its changes with its result ({@link AttemptFindings}), a person records their own
 * answers while they work ({@link FindingProgress}), a decision of the owner outside a finish is a file
 * of the run's history (`../state/finding-decision.ts`). What is open is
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

/** What a person answers to a finding of another step: they fixed it, or they dispute it with a reason. */
export type FindingMarkAnswer =
  | { readonly kind: 'addressed'; readonly text?: string }
  | { readonly kind: 'disputed'; readonly text: string };

/** One saved answer: the latest of its author in the attempt. */
export type FindingMark = FindingMarkAnswer & {
  readonly finding: string;
  readonly at: string;
  readonly actor: OwnerActor;
};

/**
 * The host data of a person's attempt (`AttemptRecord.hostData`): the answers they saved before the
 * attempt ended (`../operations/answer-finding.ts`). They count at once and stay however the attempt
 * ends, unlike {@link AttemptFindings}, which needs a result in effect.
 */
export interface FindingProgress {
  readonly kind: 'finding-progress';
  /** At most one per finding and person, in the order they were saved. */
  readonly marks: readonly FindingMark[];
}

/** The answers a person saved in the attempt, whatever became of it. */
export function findingMarksOf(record: AttemptRecord): readonly FindingMark[] {
  const data = record.hostData as FindingProgress | undefined;

  return data?.kind === 'finding-progress' ? data.marks : [];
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
