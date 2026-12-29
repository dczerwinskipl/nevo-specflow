/**
 * Where one branch update (#264) is, for the progress of the request that runs it.
 */
import type { SpecFlowEngine } from '../../application';
import { findBranchUpdateJournal } from './journal-store';
import {
  BRANCH_UPDATE_STAGE_FACTS,
  type BranchUpdateOutcome,
  type BranchUpdateStage,
} from './model';
import { runningInProcess } from './steps';

export interface BranchUpdateProgress {
  readonly operationId: string;
  /** Absent: the update is not reserved (or was swept after its retention). */
  readonly stage?: BranchUpdateStage;
  /** This process is changing Git for the update now. */
  readonly running: boolean;
  readonly outcome?: BranchUpdateOutcome;
}

/**
 * Reads the journal of the update and nothing else: no Git, no control lock, no other journal. A
 * caller can ask it often while the update runs. The journal is written before every Git effect, so
 * the stage is the durable one, also after a restart.
 */
export async function readBranchUpdateProgress(
  engine: SpecFlowEngine,
  { specId, operationId }: { readonly specId: string; readonly operationId: string },
): Promise<BranchUpdateProgress> {
  // Before the read as well: a step that ends during it is not a stopped one.
  const before = runningInProcess.has(operationId);
  const journal = await findBranchUpdateJournal(engine.context, operationId);
  if (!journal?.plan.occupants.includes(specId)) {
    return { operationId, running: false };
  }

  const { stage, outcome } = journal;

  return {
    operationId,
    stage,
    running:
      BRANCH_UPDATE_STAGE_FACTS[stage].mutating && (before || runningInProcess.has(operationId)),
    ...(outcome !== undefined ? { outcome } : {}),
  };
}
