import type { SpecFlowEngine } from '../../application';
import {
  isCleanupPending,
  isCloseEffective,
  listCloseJournals,
  type CloseJournal,
  type CloseStanding,
  type PendingCleanup,
} from '../lifecycle';

/**
 * The parts of a Close through a change request, in their order: the archive gets its change request,
 * waits for the checks and rules of the host, is merged, gets into the local integration branch, and
 * the worktree is removed.
 */
export type ClosingStep = 'request' | 'waiting' | 'merge' | 'local-branch' | 'worktree';

/** A Close through a change request that is not over, as its journal tells it without any host. */
export interface PublicClosing {
  readonly operationId: string;
  readonly specId: string;
  readonly step: ClosingStep;
  readonly isCancelling: boolean;
  readonly startedAt: string;
  /** The person whose rights it needs, as the host names people. */
  readonly startedBy: string;
  /**
   * Since when the integration branch of the remote has the archive. The Specification is closed then,
   * although its files are still found in the worktree.
   */
  readonly closedAt?: string;
  readonly changeRequest?: { readonly number: number; readonly url: string };
  /** What it waits for. `paths` and `detail` are for a person who may close. */
  readonly standing?: CloseStanding;
  /** With the step `worktree`: the last try to remove it; without a `reason` it runs or was cut off. */
  readonly removal?: {
    readonly attempt?: string;
    readonly reason?: PendingCleanup['reason'];
  };
  /** The worktree it removes. */
  readonly workspaceId: string;
}

/** `undefined`: another kind of Close, or one that is over. */
export function projectClosing(journal: CloseJournal): PublicClosing | undefined {
  const { plan, stage, request, cleanup } = journal;
  if (request === undefined || stage === 'completed') {
    return undefined;
  }

  const { startedAt, startedBy, changeRequest, standing, merged } = request;

  return {
    operationId: plan.operationId,
    specId: plan.specId,
    step: stepOf(journal),
    isCancelling: stage === 'cancel-initiated',
    startedAt,
    startedBy,
    ...(isCloseEffective(stage) && merged !== undefined ? { closedAt: merged.at } : {}),
    ...(changeRequest !== undefined ? { changeRequest } : {}),
    ...(standing !== undefined ? { standing } : {}),
    ...(isCleanupPending(stage)
      ? {
          removal: {
            ...(cleanup?.attempt !== undefined ? { attempt: cleanup.attempt } : {}),
            ...(cleanup?.pending !== undefined ? { reason: cleanup.pending.reason } : {}),
          },
        }
      : {}),
    workspaceId: plan.source.workspaceId,
  };
}

function stepOf({ stage, request }: CloseJournal): ClosingStep {
  switch (stage) {
    case 'reserved':
    case 'archive-prepared':
    case 'request-initiated':
      // The archive is made again on a newer integration branch while its change request is open.
      return request?.changeRequest === undefined ? 'request' : 'waiting';
    case 'merge-initiated':
      return 'merge';
    case 'merge-confirmed':
    case 'main-level-initiated':
      return 'local-branch';
    case 'binding-rebound':
    case 'disposal-initiated':
      return 'worktree';
    default:
      return 'waiting';
  }
}

/** Every one of the project. */
export async function listClosings(engine: SpecFlowEngine): Promise<readonly PublicClosing[]> {
  return (await listCloseJournals(engine.context)).flatMap((journal) => {
    const closing = projectClosing(journal);

    return closing === undefined ? [] : [closing];
  });
}
