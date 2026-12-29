/**
 * What every operation of a branch update (#264) shares: the owner's view of an update, the one-at-a-time run per operation in this process, and opening a Specification's journal.
 */
import type { SpecFlowEngine } from '../../application';
import { findBranchUpdateJournal, readConflictSet } from './journal-store';
import {
  branchUpdateError,
  type BranchUpdateBase,
  type BranchUpdateJournal,
  type BranchUpdateOutcome,
  type BranchUpdatePlan,
  type BranchUpdateRecoveryFacts,
  type BranchUpdateStage,
  type ConflictEntry,
  type ResolverRecord,
} from './model';
import { runningInProcess } from './steps';

/** An update as the owner sees it. */
export interface BranchUpdateOperationView {
  readonly operationId: string;
  readonly specId: string;
  readonly occupants: readonly string[];
  readonly stage: BranchUpdateStage;
  readonly branch: string;
  readonly head: string;
  readonly integration: BranchUpdatePlan['integration'];
  readonly base: BranchUpdateBase;
  readonly bridge?: BranchUpdatePlan['bridge'];
  readonly merged?: BranchUpdatePlan['merged'];
  /** The pinned conflict set C with each path's kind (from `conflicts` on). */
  readonly conflicts: readonly ConflictEntry[];
  readonly resolvers: readonly ResolverRecord[];
  readonly outcome?: BranchUpdateOutcome;
  /** `completed`: the merge commit. */
  readonly sha?: string;
  readonly reason?: string;
  readonly facts?: BranchUpdateRecoveryFacts;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export async function viewOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
): Promise<BranchUpdateOperationView> {
  const { plan } = journal;

  return {
    operationId: journal.operationId,
    specId: plan.specId,
    occupants: plan.occupants,
    stage: journal.stage,
    branch: plan.branch,
    head: plan.head,
    integration: plan.integration,
    base: plan.base,
    ...(plan.bridge !== undefined ? { bridge: plan.bridge } : {}),
    ...(plan.merged !== undefined ? { merged: plan.merged } : {}),
    conflicts: (await readConflictSet(engine.context, journal)).map(({ path, kind, from }) => ({
      path,
      kind,
      ...(from !== undefined ? { from } : {}),
    })),
    resolvers: journal.resolvers,
    ...(journal.outcome !== undefined ? { outcome: journal.outcome } : {}),
    ...(journal.sha !== undefined ? { sha: journal.sha } : {}),
    ...(journal.reason !== undefined ? { reason: journal.reason } : {}),
    ...(journal.facts !== undefined ? { facts: journal.facts } : {}),
    createdAt: journal.createdAt,
    updatedAt: journal.updatedAt,
  };
}

export async function inProcess<T>(operationId: string, action: () => Promise<T>): Promise<T> {
  if (runningInProcess.has(operationId)) {
    throw branchUpdateError('BRANCH_UPDATE_BUSY', 'This branch update is already running.');
  }

  runningInProcess.add(operationId);
  try {
    return await action();
  } finally {
    runningInProcess.delete(operationId);
  }
}

/** The open journal `operationId` of `specId`, or a refusal. */
export async function openJournal(
  engine: SpecFlowEngine,
  specId: string,
  operationId: string,
): Promise<BranchUpdateJournal> {
  const journal = await findBranchUpdateJournal(engine.context, operationId);
  if (!journal?.plan.occupants.includes(specId)) {
    throw branchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'There is no such branch update.');
  }

  return journal;
}
