import type { SpecFlowEngine } from '../../application';
import {
  cancelClosing,
  closeSpecification,
  findPendingClose,
  inspectCloseWithoutGit,
  resumeCloseWithoutGit,
} from '../lifecycle';
import {
  closeWorktree,
  closeWorkspace,
  previewWorktreeFiles,
  resumeClose,
  type CloseFilesChoice,
  type CloseJournal,
  type CloseSpecificationResult,
  type PendingCleanup,
} from '../lifecycle';
import { previewWithDocumentFlush, previewWithDocumentHold, type CloseRequest } from '../lifecycle';
import { inspectCloseOperation } from '../lifecycle';
import {
  anotherOperation,
  assertNoAgentInTarget,
  readCloseMergeFacts,
  readCloseMergeState,
} from '../lifecycle';
import { closingWorkOf, readClosingWorkWithoutGit } from '../../workflow/agent/work-snapshot/close';
import {
  projectCloseOperation,
  projectClosePlan,
  projectClosePreview,
  projectWorkspaceClosePreview,
  projectWorkspaceCloseOperation,
  type PublicWorkspaceClosePreview,
  type PublicWorkspaceCloseOperation,
  type PublicCloseOperation,
  type PublicClosePlan,
  type PublicClosePreview,
  type PublicCloseSourceWorkspace,
} from './projection';
import { describeCloseRefusal } from './refusal';

/**
 * Supported Engine application API for CLI and HTTP.
 * A durable journal is an internal recovery authority, never a regular
 * operation response or a method exposed from the Engine package root.
 */
export interface PublicCloseInspection extends PublicCloseOperation {
  readonly integrationRequired: boolean;
  readonly sourceWorkspace: PublicCloseSourceWorkspace;
}

export async function inspectPublicCloseOperation(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<PublicCloseInspection | undefined> {
  const journal = await inspectCloseOperation(engine, operationId);
  if (!journal || journal.plan.kind === 'workspace-close') {
    return undefined;
  }

  return inspectionOf(journal);
}

async function inspectionOf(journal: CloseJournal): Promise<PublicCloseInspection> {
  const { integrationRequired, sourceWorkspace } = projectClosePlan(journal.plan);

  return { ...(await operationOf(journal)), integrationRequired, sourceWorkspace };
}

async function operationOf(
  journal: CloseJournal,
  cleanup?: PendingCleanup,
): Promise<PublicCloseOperation> {
  return projectCloseOperation(journal, {
    cleanup,
    mergeState: await readCloseMergeState(journal),
  });
}

async function workspaceOperationOf(
  journal: CloseJournal,
  cleanup?: PendingCleanup,
): Promise<PublicWorkspaceCloseOperation> {
  return projectWorkspaceCloseOperation(journal, {
    cleanup,
    mergeState: await readCloseMergeState(journal),
  });
}

/**
 * The Close of a Specification that is to be finished: with {@link resumeCloseOperation}, or with a
 * Worktree Close when its `reason` is `archived-not-merged`.
 */
export async function pendingCloseOperation(
  engine: SpecFlowEngine,
  specId: string,
): Promise<PublicCloseInspection | PublicWorkspaceCloseOperation | undefined> {
  const journal = await findPendingClose(engine, specId);

  return (
    journal &&
    (journal.plan.kind === 'workspace-close'
      ? workspaceOperationOf(journal)
      : inspectionOf(journal))
  );
}

export async function previewPublicCloseOperation(
  engine: SpecFlowEngine,
  request: CloseRequest,
): Promise<PublicClosePreview> {
  // A dirty tree held by document commits is answered as the Close would: DOCUMENT_COMMITS_PENDING.
  const plan = await previewWithDocumentHold(engine, request);
  await assertNoAgentInTarget(engine.context, plan);
  const worktree = await previewWorktreeFiles(engine, plan);
  const preview = {
    ...projectClosePreview(plan, await readCloseMergeFacts(plan)),
    ...(worktree ? { worktree } : {}),
  };
  if (plan.kind !== 'specification-close') {
    return preview;
  }

  if (plan.gitOff === true) {
    // Git integration off: nothing is deleted, but secured-work refs left from when it was on block.
    const { setAside } = await readClosingWorkWithoutGit(plan.source.root, plan.specId);

    return setAside.length > 0 ? { ...preview, setAsideWork: setAside } : preview;
  }

  // The discarded work Close deletes, and the set-aside work that blocks it, named before it: a
  // listing that fails refuses the preview.
  const closing = await closingWorkOf(engine, plan.source.workspaceId, plan.specId);

  return {
    ...preview,
    securedWork: closing.deleted,
    ...(closing.setAside.length > 0 ? { setAsideWork: closing.setAside } : {}),
  };
}

/** Resolve immutable retry authorization from the journal, never mutable query options. */
export interface PlanPublicCloseOptions {
  /**
   * Commit the queued document changes of the checkouts the request names before the plan is made, as
   * the admission of the Close does (a checkout that is dirty only because of Nevo is not a Close
   * problem). Without it the plan is the pure preview. A commit that stays pending, failed or
   * abandoned is `DOCUMENT_COMMITS_PENDING`.
   */
  readonly flushDocumentCommits?: boolean;
}

export async function planPublicCloseOperation(
  engine: SpecFlowEngine,
  request: CloseRequest,
  options: PlanPublicCloseOptions = {},
): Promise<PublicClosePlan> {
  const preview = async (): Promise<PublicClosePlan> =>
    projectClosePlan(
      options.flushDocumentCommits === true
        ? await previewWithDocumentFlush(engine, request, {})
        : await previewWithDocumentHold(engine, request),
    );
  if (!request.operationId) {
    return preview();
  }

  const existing = await inspectCloseOperation(engine, request.operationId);
  if (existing) {
    if (
      existing.plan.kind !== request.kind ||
      (request.kind === 'workspace-close'
        ? existing.plan.workspaceId !== request.workspaceId
        : existing.plan.specId !== request.specId)
    ) {
      throw anotherOperation();
    }

    return projectClosePlan(existing.plan);
  }

  return preview();
}

export async function closeWorktreeOperation(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly specId: string;
    readonly finishAfterExternalMerge?: boolean;
    readonly files?: CloseFilesChoice;
  },
): Promise<PublicCloseOperation> {
  return projectResult(await closeWorktree(engine, request));
}

export async function closeSpecificationOperation(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly specId: string;
    readonly integrateToTargetBranch?: boolean;
    readonly finishAfterExternalMerge?: boolean;
    /** The secured work the owner confirmed from the preview, ref and sha (`closeSpecification`). */
    readonly securedWork?: readonly { readonly ref: string; readonly sha: string }[];
    readonly files?: CloseFilesChoice;
    /** The person who closes; needed for a Close through a change request. */
    readonly startedBy?: string;
  },
): Promise<PublicCloseOperation> {
  return projectResult(await closeSpecification(engine, request));
}

/**
 * Runs an unfinished Close again from where it stopped, mostly to finish the removal of its
 * worktree. `files` replaces the decision about its files. `startedBy`: see `resumeClose`.
 */
export async function resumeCloseOperation(
  engine: SpecFlowEngine,
  operationId: string,
  files?: CloseFilesChoice,
  startedBy?: string,
): Promise<PublicCloseOperation | PublicWorkspaceCloseOperation> {
  const result = await resumeClose(engine, operationId, files, startedBy);

  return result.journal.plan.kind === 'workspace-close'
    ? workspaceOperationOf(result.journal, cleanupOf(result))
    : projectResult(result);
}

/**
 * Cancels a Close through a change request for the person `by`. `cancelled`: it is over and the
 * Specification is open; otherwise the host has not confirmed it yet, or the archive was merged first.
 */
export async function cancelCloseOperation(
  engine: SpecFlowEngine,
  operationId: string,
  by: string,
): Promise<PublicCloseOperation> {
  return projectResult(await cancelClosing(engine, operationId, by));
}

async function projectResult(result: CloseSpecificationResult): Promise<PublicCloseOperation> {
  if (result.status === 'cancelled') {
    const { operationId, specId } = result.journal.plan;

    return { operationId, specId, kind: 'specification-close', status: 'cancelled' };
  }

  const operation = await operationOf(result.journal, cleanupOf(result));
  const refusal =
    result.status === 'requires-resolution' ? describeCloseRefusal(result.refusal) : undefined;

  return refusal ? { ...operation, refusal } : operation;
}

function cleanupOf(result: CloseSpecificationResult) {
  return result.status === 'cleanup-pending' ? result.cleanup : undefined;
}

/** Read-only: where an interrupted Close with Git off stopped (`specs close-recover --preview`). */
export async function inspectCloseWithoutGitOperation(
  engine: SpecFlowEngine,
  operationId: string,
): ReturnType<typeof inspectCloseWithoutGit> {
  return inspectCloseWithoutGit(engine, operationId);
}

/** The operator's recovery of a Close with Git off stuck after its archive intent. */
export async function resumeCloseWithoutGitOperation(
  engine: SpecFlowEngine,
  operationId: string,
  confirmedStopped: true,
): Promise<PublicCloseOperation> {
  return projectCloseOperation(await resumeCloseWithoutGit(engine, operationId, confirmedStopped));
}

/** The plan of a new Workspace Close with the files of the worktree it removes. */
export async function previewPublicWorkspaceCloseOperation(
  engine: SpecFlowEngine,
  request: { readonly operationId: string; readonly workspaceId: string },
): Promise<PublicWorkspaceClosePreview> {
  const plan = await previewWithDocumentHold(engine, { ...request, kind: 'workspace-close' });
  await assertNoAgentInTarget(engine.context, plan);
  const worktree = await previewWorktreeFiles(engine, plan);

  return { ...projectWorkspaceClosePreview(plan), ...(worktree ? { worktree } : {}) };
}

/** Workspace auth must happen before calling these methods at the HTTP edge. */
export async function planPublicWorkspaceCloseOperation(
  engine: SpecFlowEngine,
  request: { readonly operationId: string; readonly workspaceId: string },
  options: PlanPublicCloseOptions = {},
): Promise<PublicWorkspaceClosePreview> {
  // Rehydrate only an immutable matching plan. Caller supplies no occupant list.
  const existing = await inspectCloseOperation(engine, request.operationId);
  if (existing) {
    if (
      existing.plan.kind !== 'workspace-close' ||
      existing.plan.workspaceId !== request.workspaceId
    ) {
      throw anotherOperation();
    }

    return projectWorkspaceClosePreview(existing.plan);
  }

  const intent = { ...request, kind: 'workspace-close' } as const;

  return projectWorkspaceClosePreview(
    options.flushDocumentCommits === true
      ? await previewWithDocumentFlush(engine, intent, {})
      : await previewWithDocumentHold(engine, intent),
  );
}

export async function closeWorkspaceOperation(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly workspaceId: string;
    readonly files?: CloseFilesChoice;
  },
): Promise<PublicWorkspaceCloseOperation> {
  const result = await closeWorkspace(engine, request);

  return workspaceOperationOf(result.journal, cleanupOf(result));
}

export async function inspectPublicWorkspaceCloseOperation(
  engine: SpecFlowEngine,
  operationId: string,
  workspaceId: string,
): Promise<PublicWorkspaceCloseOperation | undefined> {
  const journal = await inspectCloseOperation(engine, operationId);
  if (journal?.plan.kind !== 'workspace-close' || journal.plan.workspaceId !== workspaceId) {
    return undefined;
  }

  return workspaceOperationOf(journal);
}
