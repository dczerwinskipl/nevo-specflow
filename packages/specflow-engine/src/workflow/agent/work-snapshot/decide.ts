import { WorkflowError } from '../../errors';
import { loadSubject } from '../../operations/loaded-execution';
import { agentAttemptBindingOf, type WorkflowSubject } from '../../state/model';
import { heldDeclaredOf } from '../suspension/held';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  agentPostActionId,
  type AgentAttemptJournal,
  type AgentDeclaredPath,
  type AgentPostActionRecord,
} from '../journal/model';
import { preflightWorkSnapshot } from './git';

/**
 * The owner's decision to discard an agent's work (ADR 0037), as the interrupt and the Confirm of a
 * held suspension record it: checked in their section before anything is recorded, then two post
 * actions in order, the snapshot of the agent's files and the commit of SpecFlow's records.
 */

/**
 * Refuses a discard the checkout cannot carry out exactly, before anything is recorded: Git off
 * (`WORKFLOW_WORK_UNSUPPORTED`), no file of the agent's to discard (`WORKFLOW_INPUT_INVALID`), or a
 * file Git cannot secure and restore exactly (`preflightWorkSnapshot`, naming each path).
 */
export async function assertWorkDiscardable(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  workspaceId: string,
  declared: readonly AgentDeclaredPath[],
): Promise<readonly AgentDeclaredPath[]> {
  const root = await dependencies.work?.root(workspaceId);
  if (root === undefined) {
    throw new WorkflowError(
      'WORKFLOW_WORK_UNSUPPORTED',
      "SpecFlow discards an agent's work only with Git on; commit it instead.",
    );
  }

  if (declared.length === 0) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      "The agent changed no files besides SpecFlow's documents, which are always committed; there is nothing to discard.",
    );
  }

  return preflightWorkSnapshot(root, declared);
}

/**
 * The post actions of a discard: `work-snapshot` with the files it secures and the decision's date
 * (the snapshot commit's, so a repeated run builds the same commit), then the `attempt-commit` of
 * SpecFlow's records and documents only, marked `discard`.
 */
export function discardPostActions(
  journal: AgentAttemptJournal,
  stepTitle: string,
  declared: readonly AgentDeclaredPath[],
  marker: Pick<AgentPostActionRecord, 'interrupted' | 'suspended'>,
  at: string,
): readonly AgentPostActionRecord[] {
  return [
    {
      kind: 'work-snapshot',
      operationId: agentPostActionId(journal.operationId, 'work-snapshot'),
      stepTitle,
      state: 'pending',
      declared,
      snapshot: { disposition: 'discard', at },
    },
    {
      kind: 'attempt-commit',
      operationId: agentPostActionId(journal.operationId, 'attempt-commit'),
      stepTitle,
      state: 'pending',
      declared: [],
      ...marker,
    },
  ];
}

/** Whether the work can be discarded now, as the interrupt check and the Confirm dialog show it. */
export type WorkDiscardOption =
  | {
      readonly kind: 'available';
      readonly count: number;
      /** The first files (sorted) the discard sets back, of `count`. */
      readonly paths: readonly string[];
    }
  | {
      readonly kind: 'unavailable';
      readonly code: string;
      readonly message: string;
      readonly paths?: readonly string[];
    };

const DISCARD_PATHS_SHOWN = 50;

/** {@link assertWorkDiscardable} as an option to show before the click (Git reads, no lock). */
export async function workDiscardOptionOf(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  workspaceId: string,
  declared: readonly AgentDeclaredPath[],
): Promise<WorkDiscardOption> {
  try {
    const kept = await assertWorkDiscardable(dependencies, workspaceId, declared);

    return {
      kind: 'available',
      count: kept.length,
      paths: kept
        .map((entry) => entry.path)
        .sort()
        .slice(0, DISCARD_PATHS_SHOWN),
    };
  } catch (error) {
    if (!(error instanceof WorkflowError)) {
      throw error;
    }

    const paths =
      'attribution' in error
        ? (error as WorkflowError & { attribution: { paths: readonly string[] } }).attribution.paths
        : undefined;

    return {
      kind: 'unavailable',
      code: error.code,
      message: error.message,
      ...(paths !== undefined && paths.length > 0 ? { paths: paths.slice(0, 50) } : {}),
    };
  }
}

export interface HeldSuspensionDiscardCheckInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
}

/**
 * Whether the Confirm of the suspension held for the owner at `step#attempt` can discard its work
 * now (the Confirm dialog's option, explained before the click). Lock-free; Git reads only.
 * `WORKFLOW_ATTEMPT_MISMATCH` when no suspension of that attempt waits for the owner.
 */
export async function checkHeldSuspensionDiscard(
  dependencies: AgentAttemptDependencies,
  input: HeldSuspensionDiscardCheckInput,
): Promise<WorkDiscardOption> {
  const snapshot = await dependencies.workflow.store.read(input.subject.specId);
  const record = loadSubject(
    dependencies.workflow.catalogue,
    snapshot,
    input.subject,
  ).run.attempts.find((entry) => entry.step === input.step && entry.attempt === input.attempt);
  const attemptId = agentAttemptBindingOf(record)?.attemptId;
  const journal = attemptId !== undefined ? await dependencies.journal.read(attemptId) : undefined;
  if (journal?.suspension?.state !== 'held') {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      `${input.step}#${String(input.attempt)} has no suspension that waits for the owner.`,
    );
  }

  return workDiscardOptionOf(dependencies, journal.workspaceId, heldDeclaredOf(journal));
}
