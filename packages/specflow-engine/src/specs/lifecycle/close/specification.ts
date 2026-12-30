import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../../../application';
import { deleteConfirmedWork } from '../../../workflow/agent/work-snapshot/close';
import type { CloseFilesChoice } from '../cleanup/model';
import { cleanUpClosedWorktree, type FinishedClose } from '../cleanup/resume';
import { publishCloseCheckpoint } from './checkpoint';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { readWorkspaceSpecification } from '../../repository';
import { archiveSpecificationWithCommit, inspectArchivePhysicalRecovery } from '../archive-effects';
import { prepareCloseGitIntegration } from '../git/preparation';
import { readCloseJournal } from '../journal/store';
import {
  CloseOperationError,
  assertNoExternalMergeForSpecificationClose,
  isCleanupPending,
  type CloseJournal,
  type ConfirmedWorkRef,
} from '../model';
import { reserveCloseOperation } from '../reservation';
import { pruneUncommitted } from '../../uncommitted';
import { advanceCloseIntegration } from './integration';
import { advanceClosing } from '../closing/advance';
import { requireQuietCheckoutBeforeClose } from '../checkout-quiescence';
import { releaseRefusedClose, type HeldClose } from './release';
import { finishCloseWithoutGit } from './without-git';

export type CloseSpecificationResult =
  | FinishedClose
  /** Through a change request: it goes on by itself, and {@link CloseArchiveRequest.standing} says how it stands. */
  | { readonly status: 'in-progress'; readonly journal: CloseJournal }
  | {
      readonly status: 'requires-resolution';
      readonly journal: CloseJournal;
      readonly conflictPaths: readonly string[];
      /** What stopped the merge; absent when the operation is read again later. */
      readonly refusal?: unknown;
    };

function recovery(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_RECOVERY_REQUIRED', message);
}

function needsIntegration(journal: CloseJournal): boolean {
  return (
    journal.plan.source.instanceId !== undefined && journal.plan.integrateToTargetBranch === true
  );
}

/** Canonical archive is physically owned by source until a proven CAS rebind. */
async function assertArchivedAt(root: string, specId: string): Promise<void> {
  const specification = await readWorkspaceSpecification(root, specId);
  if (specification.location !== 'archive') {
    throw recovery('Canonical archived Specification is not physically present.');
  }
}

async function settleArchiveWithoutIntegration(
  engine: SpecFlowEngine,
  journal: CloseJournal,
): Promise<CloseJournal> {
  if (
    journal.stage !== 'archive-committed' ||
    !journal.archive?.committedHead ||
    needsIntegration(journal)
  ) {
    throw recovery('Archive cannot be settled without commit proof.');
  }

  if (
    (await inspectArchivePhysicalRecovery(engine, journal.plan.operationId)) !==
    'committed-and-verified'
  ) {
    throw recovery('Archive commit is not physically verified.');
  }

  const registry = await readWorkspaceRegistry(engine.context);
  const binding = registry.specBindings.find((x) => x.specId === journal.plan.specId);
  if (
    registry.revision !== journal.plan.registryRevision ||
    (journal.plan.source.instanceId !== undefined &&
      (binding?.workspaceId !== journal.plan.source.workspaceId ||
        binding.generation !== journal.plan.bindingGeneration))
  ) {
    throw recovery('Canonical binding changed before archive-only settlement.');
  }

  await assertArchivedAt(journal.plan.source.root, journal.plan.specId);
  // The agents' secured work goes as the last step before `completed` (ADR 0037): exactly the set
  // the admission recorded, while the unsettled journal still holds the Specification.
  if (journal.plan.kind === 'specification-close') {
    await deleteConfirmedWork(journal.plan.source.root, journal.securedWork ?? []);
  }

  const next: CloseJournal = {
    ...journal,
    stage: 'completed',
    outcome: journal.plan.source.instanceId ? 'archive-only-closed' : 'archived-in-primary',
  };

  return publishCloseCheckpoint(engine, journal, next, {
    onConflict: 'Archive settlement lost its pinned journal or registry.',
    onConflictCode: 'CLOSE_RECOVERY_REQUIRED',
    onReadbackFailure: 'Archive settlement was not durable.',
    verifyCurrent: async () => {
      const latest = await readWorkspaceRegistry(engine.context);
      if (latest.revision !== journal.plan.registryRevision) {
        throw recovery('Archive settlement lost its pinned journal or registry.');
      }
    },
  });
}

/** The archive commit and the optional integration of an admitted Close, from the stage it is in. */
async function archiveAndIntegrate(engine: SpecFlowEngine, held: HeldClose): Promise<CloseJournal> {
  const { operationId } = held.journal.plan;
  await requireQuietCheckoutBeforeClose(engine, held.journal);
  if (held.journal.stage === 'reserved') {
    // The Specification exit gate (D07) admitted this Close in its reservation, under the lock.
    held.journal = await archiveSpecificationWithCommit(engine, operationId);
    // The archive commit took the uncommitted execution state along: its ledger entries now equal
    // HEAD (absent at the active path) and go. Best effort; any later prune removes them too.
    await pruneUncommitted(engine, { workspaceId: held.journal.plan.source.workspaceId }).catch(
      () => undefined,
    );
  }

  if (held.journal.stage === 'archive-committed') {
    held.journal = needsIntegration(held.journal)
      ? await prepareCloseGitIntegration(engine, operationId)
      : await settleArchiveWithoutIntegration(engine, held.journal);
  }

  return advanceCloseIntegration(engine, held);
}

/**
 * E2.T15: Engine owns the scoped archive commit and the optional linked
 * integration. Uncertain Git/archive effects are never automatically retried. A Close refused before
 * its archive commit is withdrawn and the refusal thrown; one refused after it, before the merge, is
 * settled and answers `requires-resolution` with the refusal ({@link releaseRefusedClose}).
 */
export async function closeSpecification(
  engine: SpecFlowEngine,
  request: {
    readonly operationId: string;
    readonly specId: string;
    readonly integrateToTargetBranch?: boolean;
    /** Person-initiated: finish after the content was already merged externally (#157). */
    readonly finishAfterExternalMerge?: boolean;
    /**
     * The agents' secured work the owner confirmed from the Close preview (ADR 0037), each ref
     * with its sha: the admission refuses `CLOSE_SECURED_WORK_CHANGED` unless the current work
     * equals it exactly (absent: only when there is none), and records it; exactly it is deleted.
     */
    readonly securedWork?: readonly ConfirmedWorkRef[];
    readonly files?: CloseFilesChoice;
    /** The person who closes; needed for a Close through a change request. */
    readonly startedBy?: string;
  },
): Promise<CloseSpecificationResult> {
  // Refused before any mutation, and before admission even starts (owner decision 2026-11-20): do
  // not rely on the type system alone, since a caller outside the typed HTTP/CLI boundary can still
  // pass the field.
  assertNoExternalMergeForSpecificationClose({ kind: 'specification-close', ...request });

  const admission = await reserveCloseOperation(engine, {
    kind: 'specification-close',
    ...request,
  });
  if (admission.journal.plan.via !== undefined) {
    return advanceClosing(engine, request.operationId, request.files);
  }

  // The reservation decided the repository mode once (or replays the mode it pinned).
  const gitOff = admission.journal.plan.gitOff === true;
  const held: HeldClose = { journal: admission.journal };
  let journal: CloseJournal;
  let refusal: unknown;
  try {
    journal = gitOff
      ? await finishCloseWithoutGit(engine, admission.journal)
      : await archiveAndIntegrate(engine, held);
  } catch (error) {
    const settled = await releaseRefusedClose(engine, held).catch(() => undefined);
    if (!settled) {
      throw error;
    }

    journal = settled;
    refusal = error;
  }

  if (gitOff) {
    return { status: 'completed', journal };
  }

  if (journal.stage === 'archived-linked-awaiting-integration') {
    if (
      (await inspectArchivePhysicalRecovery(engine, request.operationId)) !==
      'committed-and-verified'
    ) {
      throw recovery('Retained archive commit is not verified.');
    }

    const registry = await readWorkspaceRegistry(engine.context);
    const binding = registry.specBindings.find((x) => x.specId === request.specId);
    if (
      binding?.workspaceId !== journal.plan.source.workspaceId ||
      binding.generation !== journal.plan.bindingGeneration
    ) {
      throw recovery('Retained source binding changed without reconciliation.');
    }

    await assertArchivedAt(journal.plan.source.root, request.specId);

    return {
      status: 'requires-resolution',
      journal,
      conflictPaths: journal.scratch?.conflictPaths ?? [],
      ...(refusal === undefined ? {} : { refusal }),
    };
  }

  // Merged; the removal of the worktree never fails the Close.
  if (journal.integration && (journal.stage === 'completed' || isCleanupPending(journal.stage))) {
    return cleanUpClosedWorktree(engine, request.operationId, request.files);
  }

  if (journal.stage !== 'completed' || !journal.archive?.committedHead) {
    throw recovery('Close is nonterminal; inspect its exact physical effects before recovery.');
  }

  const final = await readCloseJournal(engine.context, request.operationId);
  const registry = await readWorkspaceRegistry(engine.context);
  if (!final || !isDeepStrictEqual(final, journal)) {
    throw recovery('Completion journal changed during final verification.');
  }

  if (
    (await inspectArchivePhysicalRecovery(engine, request.operationId)) !== 'committed-and-verified'
  ) {
    throw recovery('Completed archive commit is not verified.');
  }

  await assertArchivedAt(journal.plan.source.root, request.specId);
  if (journal.plan.source.instanceId) {
    const binding = registry.specBindings.find((x) => x.specId === request.specId);
    if (
      binding?.workspaceId !== journal.plan.source.workspaceId ||
      binding.generation !== journal.plan.bindingGeneration
    ) {
      throw recovery('Archive-only close changed the canonical linked binding.');
    }
  }

  return { status: 'completed', journal: final };
}
