import type { SpecFlowEngine } from '../../application';
import { resolveSpecificationForRead } from '../discovery';
import {
  firstCheckUntil,
  isCleanupPending,
  isCloseEffective,
  listCloseJournals,
  type CloseArchiveRequest,
  type CloseBranchRequest,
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

/** The change request of the branch itself, which was still open when the closing started. */
export type PublicBranchRequest = Omit<CloseBranchRequest, 'headCommit'>;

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
  readonly branchRequest?: PublicBranchRequest;
  /** What it waits for. `paths` and `detail` are for a person who may close. */
  readonly standing?: CloseStanding;
  /**
   * With the standing `ci-running`, while no check exists: the time of the look that goes on without
   * one. It is in the past while the host still works out the merge.
   */
  readonly firstCheckUntil?: string;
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
  const until = firstCheckUntil(journal);

  return {
    operationId: plan.operationId,
    specId: plan.specId,
    step: stepOf(journal),
    isCancelling: stage === 'cancel-initiated',
    startedAt,
    startedBy,
    ...(isCloseEffective(stage) && merged !== undefined ? { closedAt: merged.at } : {}),
    ...(changeRequest !== undefined ? { changeRequest } : {}),
    ...branchRequestOf(request),
    ...(standing !== undefined ? { standing } : {}),
    ...(until !== undefined ? { firstCheckUntil: until } : {}),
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

export function branchRequestOf({ branchRequest }: CloseArchiveRequest): {
  readonly branchRequest?: PublicBranchRequest;
} {
  if (branchRequest === undefined) {
    return {};
  }

  const { headCommit: _headCommit, ...shown } = branchRequest;

  return { branchRequest: shown };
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
export const listClosings = async (engine: SpecFlowEngine): Promise<readonly PublicClosing[]> =>
  (await readClosings(engine)).closings;

/** A Specification that was closed through a change request, also after its Close is over. */
export interface ClosedSpecification {
  readonly specId: string;
  /** Since when the integration branch of the remote has the archive. */
  readonly closedAt: string;
  /** The branch it was made on; its worktree may be gone. */
  readonly branch?: string;
  readonly integration?: string;
  /** The one that brought the archive. Absent on a host without an API. */
  readonly changeRequest?: { readonly number: number; readonly url: string };
  /** As the closing left it: somebody can have closed it since. */
  readonly branchRequest?: PublicBranchRequest;
}

/**
 * The Closes through a change request as their journals tell them: those that go on, and what they
 * closed, the newest last. A Specification can have been opened again since.
 */
export async function readClosings(engine: SpecFlowEngine): Promise<{
  readonly closings: readonly PublicClosing[];
  readonly closed: readonly ClosedSpecification[];
}> {
  const journals = await listCloseJournals(engine.context);

  return {
    closings: journals.flatMap((journal) => projectClosing(journal) ?? []),
    closed: journals
      .flatMap(({ stage, plan, request }) =>
        request?.merged === undefined || !isCloseEffective(stage) || plan.gitOff
          ? []
          : [
              {
                specId: plan.specId,
                closedAt: request.merged.at,
                ...(plan.source.branch !== undefined ? { branch: plan.source.branch } : {}),
                ...(plan.targetBranch !== undefined ? { integration: plan.targetBranch } : {}),
                ...(request.changeRequest !== undefined
                  ? { changeRequest: request.changeRequest }
                  : {}),
                ...branchRequestOf(request),
              },
            ],
      )
      .sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt)),
  };
}

/** How one Specification stands to its Closes through a change request. */
export interface SpecificationClosings {
  /** The one that goes on. */
  readonly closing?: PublicClosing;
  /**
   * What closed it, while it is closed: it is in the archive, or only its worktree still has it as
   * active. Absent once it was opened again.
   */
  readonly closed?: ClosedSpecification;
}

export async function readClosingsOf(
  engine: SpecFlowEngine,
  specId: string,
): Promise<SpecificationClosings> {
  const { closings, closed } = await readClosings(engine);
  const closing = closings.find((one) => one.specId === specId);
  const last = closed.findLast((one) => one.specId === specId);
  const isClosed =
    last !== undefined && (closing?.closedAt !== undefined || (await isInArchive(engine, specId)));

  return { ...(closing ? { closing } : {}), ...(isClosed ? { closed: last } : {}) };
}

async function isInArchive(engine: SpecFlowEngine, specId: string): Promise<boolean> {
  const found = await resolveSpecificationForRead(engine, specId);

  return found.status === 'available' && found.specification.location === 'archive';
}
