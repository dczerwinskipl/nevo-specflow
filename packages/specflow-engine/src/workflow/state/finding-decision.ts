import type { FindingState } from '@nevo/specflow-contracts/documents';

import type { OwnerActor } from './model';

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
  /** The sequence of the last settled history entry of the run when the owner decided. */
  readonly after: number;
  /**
   * The entry after that one was not settled when the owner decided: its attempt was in progress, or
   * its result waited for the owner's confirmation. What that attempt says about the finding then
   * takes effect after the decision, so it changes nothing.
   */
  readonly during?: true;
}

export const findingNumber = (id: string): number => Number.parseInt(id.slice(1), 10);

const FINDING_ID = /^F[1-9]\d{0,8}$/u;
export const isFindingId = (id: string): boolean => FINDING_ID.test(id);

/** The order decisions are listed in: the Specification's first, then by Task id and finding. */
export function byRunAndFinding(left: FindingDecision, right: FindingDecision): number {
  const [a, b] = [left.taskId ?? '', right.taskId ?? ''];

  return a === b ? findingNumber(left.finding) - findingNumber(right.finding) : a < b ? -1 : 1;
}
