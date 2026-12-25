import type { FindingDecision } from '../state/finding-decision';
import type { WorkflowDefinition } from '../definitions/model';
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
import { findingSignals, repeatedReturns, type FindingSignal } from './signals';

/** The findings of a run as its projection shows them. */
export interface RunFindings {
  /** Blocking ones first, each group in the order it was raised. */
  readonly open: readonly Finding[];
  readonly closed: ClosedFindingCounts;
  /**
   * What a result that waits for the owner's confirmation says about findings; it is in neither
   * list until the owner confirms the result. Absent when nothing waits or the run ended.
   */
  readonly pending?: readonly FindingChange[];
  /** Patterns that repeat, for the owner (`./signals`); absent when there are none or the run ended. */
  readonly signals?: readonly FindingSignal[];
}

/**
 * Every signal of a run that has not ended, also of one without findings: that the work was sent back
 * too often comes first.
 */
export function runFindingSignals(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  decisions: readonly FindingDecision[],
  findings: readonly Finding[] = foldFindings(run, decisions),
): readonly FindingSignal[] {
  if (run.position.state === 'terminal') {
    return [];
  }

  const returned = repeatedReturns(definition, run, findings, decisions);

  return [...(returned ? [returned] : []), ...findingSignals(definition, run, findings)];
}

/**
 * `undefined` for a run that has no finding, so nothing is shown for it; its signals are still in
 * {@link runFindingSignals}.
 */
export function runFindings(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  decisions: readonly FindingDecision[],
): RunFindings | undefined {
  const findings = foldFindings(run, decisions);
  const pending = pendingFindingChanges(run);
  const signals = runFindingSignals(definition, run, decisions, findings);

  return findings.length === 0 && pending.length === 0
    ? undefined
    : {
        open: openFindings(findings),
        closed: closedFindingCounts(findings),
        ...(pending.length > 0 ? { pending } : {}),
        ...(signals.length > 0 ? { signals } : {}),
      };
}

/** The findings part of a step context (`StepContext.findings`). */
export interface StepFindings extends Omit<RunFindings, 'pending' | 'signals'> {
  /**
   * An earlier attempt of this step raised findings: the attempt first checks how they were
   * answered. It may still raise new ones and judges the whole result itself.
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
