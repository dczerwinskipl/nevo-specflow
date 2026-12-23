import type { FindingDecision } from '../state/finding-decision';
import type { WorkflowRun } from '../state/model';
import {
  closedFindingCounts,
  foldFindings,
  openFindings,
  pendingFindingChanges,
  type ClosedFindingCounts,
  type Finding,
} from './fold';
import type { FindingChange } from './model';

/** The findings of a run as its projection shows them. */
export interface RunFindings {
  /** Blocking ones first, each group in the order it was raised. */
  readonly open: readonly Finding[];
  readonly closed: ClosedFindingCounts;
  /**
   * What a result that waits for the owner's confirmation says about findings; it is in neither
   * list until the owner confirms the result. Absent when nothing waits.
   */
  readonly pending?: readonly FindingChange[];
}

/** `undefined` for a run that has no finding, so nothing is shown for it. */
export function runFindings(
  run: WorkflowRun,
  decisions: readonly FindingDecision[],
): RunFindings | undefined {
  const findings = foldFindings(run, decisions);
  const pending = pendingFindingChanges(run);

  return findings.length === 0 && pending.length === 0
    ? undefined
    : {
        open: openFindings(findings),
        closed: closedFindingCounts(findings),
        ...(pending.length > 0 ? { pending } : {}),
      };
}

/** The findings part of a step context (`StepContext.findings`). */
export interface StepFindings extends Omit<RunFindings, 'pending'> {
  /**
   * An earlier attempt of this step raised findings: the attempt checks how they were answered
   * instead of judging everything again.
   */
  readonly raisedHere?: true;
}

/** `undefined` for a run that has no finding yet. */
export function stepFindings(
  run: WorkflowRun,
  decisions: readonly FindingDecision[],
  step: string,
): StepFindings | undefined {
  const findings = foldFindings(run, decisions);

  return findings.length === 0
    ? undefined
    : {
        open: openFindings(findings),
        closed: closedFindingCounts(findings),
        ...(findings.some((finding) => finding.step === step) ? { raisedHere: true as const } : {}),
      };
}
