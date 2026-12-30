import { dirname, join, posix } from 'node:path';

import type { SpecFlowEngine } from '../application';
import { withProjectControlLock } from '../project/control-lock';
import {
  isReadRequest,
  memoizeVerification,
  runReadRequest,
  runVerifiedMutation,
} from '../project/request-verification-memo';
import { resolveSpecification } from '../specs/discovery';
import { createDefaultDefinitionRegistry } from '../definitions/shipped-registry';
import { loadDefinitions } from '../specs/definitions/loader';
import {
  DEFINITIONS_RELATIVE_PATH,
  createFilesystemDefinitionSource,
} from '../specs/definitions/source';
import { createFilesystemDefinitionWriter } from '../specs/definitions/filesystem-writer';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from './definitions/catalogue';
import { WorkflowError as CoreWorkflowError } from '@nevo/workflow';
import { SpecificationMissingError, WorkflowError } from './errors';
import type { ExecutionHolds, WorkflowDependencies } from './operations/loaded-execution';
import type { WorkflowSubject } from './state/model';
import type { DecisionReader } from './operations/decision-facts';
import { exitStateOf, readSpecificationExitState } from './operations/specification-exit';
import {
  closeBlockers,
  specificationLifecycleActions,
  type CloseBlocker,
  type SpecificationLifecycleActions,
} from './close/blockers';
import { inspectActionsWithCandidates, type SpecificationExitPort } from './operations/actions';
import { listFindings } from './operations/decide-finding';
import {
  assertNoForeignExecutionClaim,
  assertSharedResourcesAvailable,
  specificationWriteScope,
} from '../specs/coordination/resources';
import {
  SharedResourceError,
  ownedTurnOf,
  type OwnedExecution,
  type OwnedExecutionClaim,
} from '../specs/durable';
import { guardExecutionClaims } from './state/claim-guard';
import { executionClaimAdmission } from './write-admission';
import {
  checkoutHeldSuspensions,
  guardAttemptCommits,
  specificationAttemptCommitWait,
} from './attempt-commit-admission';
import type { RememberModelDependencies } from './definitions/remember-model';
import type { TaskReferences } from './operations/task-references';
import { UNREADABLE_ATTEMPT_ADVICE } from '../specs/documents/attempt-commit-hold';
import { readTaskDocuments } from '../specs/documents/task-document-reader';
import {
  hasPendingTaskDocumentChange,
  pendingTaskDocumentChanges,
} from '../specs/documents/write/pending-task-change';
import { readRegisteredDocumentsOfType } from '../specs/documents/document-reader';
import { DocumentError } from '../specs/document-rules/errors';
import { SpecificationError } from '../specs/model';
import { admitExecutionStateChange } from '../specs/documents/api';
import {
  commitExecutionState,
  type ExecutionStateCommitChange,
} from '../specs/documents/execution-state-commit';
import { ofSubject } from './operations/loaded-execution';
import type { PostActionResult, WorkflowPostActions } from './operations/post-actions';
import { hasPendingExecutionChange } from './state/pending-task-change';
import { createFilesystemWorkflowStore } from './state/filesystem-store';
import type { WorkflowStore } from './state/store';
import {
  guardTaskDocumentChanges,
  type PendingTaskDocumentChange,
} from './state/task-document-guard';
import { checkoutPathExists, readCheckoutText } from './checkout-paths';
import {
  readExecution,
  readSpecificationListing,
  readSpecificationListings,
} from './operations/execution-read';
import { guardCloseReservations } from './state/close-guard';
// Not the lifecycle entry point: a Close through a change request compares branches, which reads this.
import { listCloseJournals } from '../specs/lifecycle/journal/store';
import { isCloseEffective, isLevelPending } from '../specs/lifecycle/model';
import { readAutomation } from './automation';
import { listAgentNotes, readAgentNote } from './notes';

/**
 * Production wiring of the workflow operations for one opened Engine: definitions from the Project
 * Home's `.nevo/definitions`, execution state next to each Specification in the checkout that owns it
 * (resolved through discovery, never a stale primary copy) and mutations serialized by the project
 * control lock.
 */

function definitionsRoot(engine: SpecFlowEngine): string {
  return join(engine.context.project.homeRoot, ...DEFINITIONS_RELATIVE_PATH.split('/'));
}

async function availableSpecification(engine: SpecFlowEngine, specId: string) {
  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    const message = `The Specification "${specId}" is not available in a registered checkout (${found.status}).`;

    throw found.status === 'manifest_missing'
      ? new SpecificationMissingError(message)
      : new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', message);
  }

  return found;
}

async function specificationDirectory(engine: SpecFlowEngine, specId: string): Promise<string> {
  const found = await availableSpecification(engine, specId);

  return dirname(
    join(found.workspaceRoot, ...found.specification.relativeManifestPath.split(/[\\/]/u)),
  );
}

/** That directory relative to the checkout root, with `/` separators. */
async function specificationPath(engine: SpecFlowEngine, specId: string): Promise<string> {
  const { specification } = await availableSpecification(engine, specId);

  return specification.relativeManifestPath.split(/[\\/]/u).slice(0, -1).join('/');
}

/** The registered checkout that owns a Specification (its workspace or worktree). */
export interface SpecificationCheckout {
  readonly workspaceId: string;
  readonly root: string;
}

/**
 * An active project document found by its stable id: `path` is its file, relative to the checkout
 * root with `/` separators. The agent context hashes that file, so the document's content is part of
 * the attempt's context digest; a bare `true` pins the document by its id only.
 */
export interface ProjectDocumentHit {
  readonly path: string;
}

export interface OpenWorkflowOptions {
  /**
   * Whether the documentation of the Specification's checkout has an active document of this
   * stable id, for `project-document` context references. The Engine resolves the checkout as for
   * `path` references; reading its documentation belongs to the caller (the Runtime, the CLI).
   * Without it no project document resolves, so such a reference is refused.
   */
  readonly projectDocument?: (
    checkout: SpecificationCheckout,
    id: string,
  ) => Promise<boolean | ProjectDocumentHit>;
  /**
   * The agent execution whose running Turn makes these workflow writes (the Runtime broker, D11):
   * its `dispatched` claim admits them; every other unsettled writer still refuses them. Named
   * in-process by the trusted host, never taken from a request. Without it, every unsettled agent
   * claim on the Specification's checkout refuses a write.
   */
  readonly ownedExecution?: OwnedExecution;
  /** What automation does with the owner's decisions, which only the Runtime knows. */
  readonly decisionAutomation?: DecisionReader['decisionAutomation'];
}

/**
 * The Task lookups of an opened Engine: the archetype and the registered documents from the
 * Specification's manifest, paths in the checkout that owns it, and whether a change of a Task's
 * documents is pending (Task-scoped Documents, D03).
 */
function engineReferences(engine: SpecFlowEngine, options: OpenWorkflowOptions): TaskReferences {
  const projectDocumentOf = async (specId: string, id: string) => {
    if (!options.projectDocument) {
      return false;
    }

    const found = await availableSpecification(engine, specId);

    return options.projectDocument(
      { workspaceId: found.workspaceId, root: found.workspaceRoot },
      id,
    );
  };

  return {
    archetype: async (specId) =>
      (await availableSpecification(engine, specId)).specification.archetype.id,
    specificationDocument: async (specId, id) =>
      (await availableSpecification(engine, specId)).specification.documents.some(
        (document) => document.id === id,
      ),
    projectDocument: async (specId, id) => (await projectDocumentOf(specId, id)) !== false,
    projectDocumentPath: async (specId, id) => {
      const hit = await projectDocumentOf(specId, id);

      return typeof hit === 'object' ? hit.path : undefined;
    },
    path: async (specId, path) =>
      checkoutPathExists((await availableSpecification(engine, specId)).workspaceRoot, path),
    documentText: async (specId, document) => {
      const found = await availableSpecification(engine, specId);
      // The registered paths are below the Specification folder (`specs/<location>/<slug>`).
      const folder = posix.dirname(found.specification.relativeManifestPath);
      let path: string | undefined;
      if (document.kind === 'task-document') {
        path = posix.join(folder, 'tasks', document.taskId, document.path);
      } else if (document.kind === 'specification-document') {
        const registered = found.specification.documents.find(
          (candidate) => candidate.id === document.id,
        );
        path = registered ? posix.join(folder, registered.path) : undefined;
      } else {
        const hit = await projectDocumentOf(specId, document.id);
        path = typeof hit === 'object' ? hit.path : undefined;
      }

      return path === undefined ? undefined : readCheckoutText(found.workspaceRoot, path);
    },
    pendingDocumentChange: (specId, taskId) =>
      hasPendingTaskDocumentChange(engine.context, specId, taskId),
    pendingDocumentChanges: async (specId) =>
      new Set((await pendingTaskDocumentChanges(engine.context, specId)).keys()),
    taskDocumentRevisions: async (specId, taskId) =>
      (await readTaskDocuments(engine, specId, taskId)).documents.map((document) => ({
        path: document.path,
        revision: document.file?.revision ?? null,
      })),
    documentsOfType: async (scope, documentType) => {
      try {
        return await readRegisteredDocumentsOfType(engine, scope, documentType);
      } catch (error) {
        if (error instanceof DocumentError && error.code === 'DOCUMENT_NOT_FOUND') {
          throw new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'The gate scope does not exist.');
        }

        // The source cannot be used now: the same unavailable answer as a Specification lookup.
        if (error instanceof DocumentError && error.code === 'SPEC_SOURCE_UNAVAILABLE') {
          throw new SpecificationError(
            'SPEC_SOURCE_INVALID',
            'The documents a gate reads are unavailable.',
          );
        }

        throw error;
      }
    },
  };
}

/** D03: a change of the Task's documents (`specs/documents`) is not final yet. */
function pendingTaskDocuments(engine: SpecFlowEngine): PendingTaskDocumentChange {
  return async (specId, taskId) =>
    (await pendingTaskDocumentChanges(engine.context, specId)).get(taskId) ?? false;
}

/**
 * A Close that is not merged or settled yet names the Specification, itself or as an occupant; also one
 * that is merged on the remote only, because it still removes the worktree with these files.
 */
export async function closeInProgress(engine: SpecFlowEngine, specId: string): Promise<boolean> {
  return (await listCloseJournals(engine.context)).some(
    (journal) =>
      (!isCloseEffective(journal.stage) || isLevelPending(journal.stage)) &&
      (journal.plan.specId === specId ||
        (journal.plan.occupants ?? []).some((occupant) => occupant.specId === specId)),
  );
}

/** What holds a Specification besides its execution records: the store's journal and the claims. */
function engineHolds(engine: SpecFlowEngine): ExecutionHolds {
  return {
    pendingExecutionChange: (specId) =>
      hasPendingExecutionChange(engine.context.project.stateRoot, specId),
    async operationInProgress(specId) {
      try {
        await assertSharedResourcesAvailable(engine.context, ['spec:' + specId]);
        // An agent execution claims the checkout the Specification is bound to, not its id.
        await assertNoForeignExecutionClaim(engine.context, undefined, () =>
          specificationWriteScope(engine.context, specId),
        );

        return false;
      } catch (error) {
        if (error instanceof SharedResourceError && error.code === 'RESOURCE_CONFLICT') {
          return true;
        }

        throw error;
      }
    },
    closeInProgress: (specId) => closeInProgress(engine, specId),
    attemptCommit: (specId) => specificationAttemptCommitWait(engine, specId),
    heldSuspensions: (specId) => checkoutHeldSuspensions(engine, specId),
    ...(engine.savedAnswers
      ? { resultAnswer: (attemptId: string) => engine.savedAnswers!.read(attemptId) }
      : {}),
  };
}

/**
 * The execution store of an opened Engine, every change admitted against the writer claims with
 * `owned` as the caller's own claim (none: every unsettled agent claim refuses). The host forms come
 * from {@link OpenWorkflowOptions.ownedExecution} (`turn`); the agent attempt's finalize section uses
 * the `finalize` form, inside that section only (`workflow/agent`). `attributedExecution` names the
 * agent Turn a change without its own claim is made for (the start of an agent attempt): its ledger
 * entries name that Turn, so the attempt commit can take them (D15); it admits nothing.
 * `besideExecution`: the owner's own change beside the running Turn `owned` (`storeBesideAgent`).
 */
export function engineExecutionStore(
  engine: SpecFlowEngine,
  owned: OwnedExecutionClaim | undefined,
  attributedExecution?: string,
  besideExecution?: true,
): WorkflowStore {
  // The claim admission first: an agent Turn's claim is the holder a refusal names. Then, for every
  // write not made under an agent Turn's own claim, none while an agent attempt of the Specification
  // waits for its commit (`attempt-commit-admission.ts`).
  const store = guardCloseReservations(
    guardTaskDocumentChanges(
      createFilesystemWorkflowStore({
        stateRoot: engine.context.project.stateRoot,
        specificationDirectory: (specId) => specificationDirectory(engine, specId),
        specificationPath: (specId) => specificationPath(engine, specId),
        commits: {
          admit: (specId, paths, operationId) =>
            admitExecutionStateChange(engine, specId, paths, operationId, {
              ...(owned !== undefined ? { ownedExecution: owned } : {}),
              ...(attributedExecution !== undefined ? { attributedExecution } : {}),
              ...(besideExecution ? { besideExecution } : {}),
            }),
        },
      }),
      pendingTaskDocuments(engine),
    ),
    (specId) => closeInProgress(engine, specId),
  );

  const holds =
    attributedExecution === undefined
      ? engineHolds(engine)
      : {
          // The attributed Turn's own attempt is never held by its own wait (`specificationWaitOf`).
          attemptCommit: (specId: string) =>
            specificationAttemptCommitWait(engine, specId, attributedExecution),
        };

  return guardExecutionClaims(
    owned === undefined || besideExecution ? guardAttemptCommits(store, holds) : store,
    executionClaimAdmission(engine, owned),
  );
}

/** The execution catalogue of the Project Home's definitions as they are now (no workflow state). */
export async function loadExecutionCatalogue(engine: SpecFlowEngine): Promise<ExecutionCatalogue> {
  return resolveExecutionCatalogue(
    await loadDefinitions(
      createFilesystemDefinitionSource(definitionsRoot(engine)),
      createDefaultDefinitionRegistry(),
    ),
  );
}

/**
 * Load the execution catalogue now. The returned dependencies hold that snapshot of the definitions:
 * after a definition edit (including `rememberArchetypeModel`) call `openWorkflow` again to see it.
 */
export async function openWorkflow(
  engine: SpecFlowEngine,
  options: OpenWorkflowOptions = {},
): Promise<WorkflowDependencies> {
  const reloadCatalogue = () => loadExecutionCatalogue(engine);

  const owned = ownedTurnOf(options.ownedExecution).ownedExecution;
  const dependencies: Omit<WorkflowDependencies, 'specificationExit'> = {
    // One read may open the workflow in several places; an operation loads them itself.
    catalogue: await (isReadRequest()
      ? memoizeVerification('execution-catalogue:' + definitionsRoot(engine), reloadCatalogue)
      : reloadCatalogue()),
    reloadCatalogue,
    store: engineExecutionStore(engine, owned),
    storeBesideAgent: (operationId) =>
      engineExecutionStore(engine, { operationId, form: 'turn' }, undefined, true),
    references: engineReferences(engine, options),
    holds: engineHolds(engine),
    now: () => new Date(),
    // One Git-backed verification per operation (the lock admission proves the Project Home; the
    // Specification lookups and later lock sections of the same operation reuse it), not one per lookup.
    serialize: (operation) =>
      runVerifiedMutation(() => withProjectControlLock(engine.context, operation)),
    operation: runVerifiedMutation,
    postActions: enginePostActions(engine),
    ...(options.decisionAutomation ? { decisionAutomation: options.decisionAutomation } : {}),
  };

  return { ...dependencies, specificationExit: specificationExitPort(dependencies) };
}

/**
 * A read-only workflow operation as an Engine read request: the Project Home and checkout
 * verification (the control lock's included) uses on-disk evidence only and spawns no Git process,
 * like every other read path (`resolveSpecificationForRead`). For presentation reads only; a mutation
 * keeps the full verification of its own operation.
 */
function asReadRequest<Args extends unknown[], Result>(
  operation: (...args: Args) => Promise<Result>,
): (...args: Args) => Promise<Result> {
  return (...args) => runReadRequest(() => operation(...args));
}

/** {@link readExecution} without Git (Workspace and Task reads). */
export const readExecutionForRead = asReadRequest(readExecution);

/** {@link readAutomation} without Git (what automation decides from; the start itself is verified). */
export const readAutomationForRead = asReadRequest(readAutomation);

/** {@link readSpecificationListing} without Git (the Specs list rows). */
export const readSpecificationListingForRead = asReadRequest(readSpecificationListing);

/** {@link readSpecificationListings} without Git (the whole Specs list, one short lock per row). */
export const readSpecificationListingsForRead = asReadRequest(readSpecificationListings);

/**
 * The action projection for the Runtime, without Git (the workflow `actions` read): it carries the
 * Session candidates the Runtime judges, which the Runtime never passes on.
 */
export const inspectActionsForRead = asReadRequest(inspectActionsWithCandidates);

/** {@link listFindings} without Git (the findings of a run, ADR 0040). */
export const listFindingsForRead = asReadRequest(listFindings);

/** A Specification's execution snapshot without Git (a presentation read of its Task manifests). */
export const readExecutionSnapshotForRead = asReadRequest(
  (workflow: Pick<WorkflowDependencies, 'store'>, specId: string) => workflow.store.read(specId),
);

/** {@link listAgentNotes} without Git (the agent notes of a Specification, ADR 0031). */
export const listAgentNotesForRead = asReadRequest(listAgentNotes);

/** {@link readAgentNote} without Git. */
export const readAgentNoteForRead = asReadRequest(readAgentNote);

/**
 * The post actions of an opened Engine (`operations/post-actions.ts`): after a step's finish, and
 * after an owner's change that finishes no step (Reject, Return) or before an agent's new attempt,
 * commit the Specification's execution state when auto-commit is off (with it on, the document queue
 * commits each change by itself). Seam for E6: the push of an agent step joins here.
 */
function enginePostActions(engine: SpecFlowEngine): WorkflowPostActions {
  return {
    afterStepFinished: (event) =>
      commitOwnerState(engine, event.subject.specId, {
        phrase: `finish "${event.stepTitle}"${ofSubject(event.subject)}`,
        details: [`Step ${event.step}, attempt ${event.attempt}.`],
        operationIds: event.operationIds,
        subject: commitSubjectOf(event.subject),
      }),
    afterOwnerChange: (event) =>
      commitOwnerState(engine, event.subject.specId, {
        phrase: event.phrase,
        ...(event.agentWorking ? { agentWorking: true as const } : {}),
        ...(event.details !== undefined ? { details: event.details } : {}),
        operationIds: event.operationIds,
        subject: commitSubjectOf(event.subject),
      }),
  };
}

/** The workflow subject as the owner's commit names it (`ExecutionStateCommitChange.subject`). */
const commitSubjectOf = (subject: WorkflowSubject): { readonly taskId?: string } =>
  subject.kind === 'task' ? { taskId: subject.taskId } : {};

const listed = (paths: readonly string[]): string =>
  paths.slice(0, 10).join(', ') +
  (paths.length > 10 ? ` and ${String(paths.length - 10)} more` : '');

/**
 * `commit-execution-state`: the owner's commit of the Specification's execution state. It is never
 * reported `completed` while it left any of the owner's own changes uncommitted because of an agent's
 * work: an owner's change tied to an attempt whose commit waits is `failed`
 * `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, execution state no journal can attribute `failed`
 * `WORKFLOW_STATE_CORRUPT`, both with the paths held. Only paths a person edited by hand are held
 * on a `completed` result (they stay theirs to commit), and shared files that also hold another
 * uncommitted operation's change (`held.shared`, the owner's to commit from Repository), or the whole
 * change when an earlier operation cannot be separated from it (`held.inseparable`). A change
 * that names no operation commits nothing: `skipped` `no-operation`.
 */
async function commitOwnerState(
  engine: SpecFlowEngine,
  specId: string,
  change: ExecutionStateCommitChange,
): Promise<readonly PostActionResult[]> {
  const action = 'commit-execution-state';
  try {
    const outcome = await commitExecutionState(engine, specId, change);
    const held =
      'held' in outcome && outcome.held
        ? {
            held: {
              edited: outcome.held.edited,
              paths: outcome.held.paths,
              ...(outcome.held.shared && outcome.held.shared.length > 0
                ? { shared: outcome.held.shared }
                : {}),
              ...(outcome.held.inseparable && outcome.held.inseparable.length > 0
                ? { inseparable: outcome.held.inseparable }
                : {}),
            },
          }
        : {};
    if ('held' in outcome && outcome.held?.unattributable) {
      return [
        {
          action,
          status: 'failed',
          code: 'WORKFLOW_STATE_CORRUPT',
          message: `An agent attempt's record cannot be read, so SpecFlow cannot tell who wrote some of the workflow state (${listed(outcome.held.paths)}); it stays uncommitted. ${UNREADABLE_ATTEMPT_ADVICE} Then finish again, or commit with Git.`,
          ...held,
        },
      ];
    }

    if ('held' in outcome && outcome.held?.attempt) {
      // Never reported done while the owner's own change waits for an agent's attempt commit.
      return [
        {
          action,
          status: 'failed',
          code: 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
          message: `Some of the workflow state (${listed(outcome.held.paths)}) was changed together with an agent attempt's work whose commit has not run; it stays uncommitted until that commit ran (retry the commit), then the next commit of the workflow state takes it.`,
          ...held,
        },
      ];
    }

    switch (outcome.kind) {
      case 'committed':
        return [
          {
            action,
            status: 'completed',
            commit: {
              ...(outcome.sha !== undefined ? { sha: outcome.sha } : {}),
              paths: outcome.paths,
            },
            ...held,
          },
        ];
      case 'nothing-to-commit':
        return [{ action, status: 'completed', ...held }];
      case 'no-operation':
        // A replayed finish whose change was published before: no operation to commit, so nothing
        // is (the files it left, if any, are the owner's to commit from Repository).
        return [{ action, status: 'skipped', reason: 'no-operation' }];
      case 'not-applicable':
        return [{ action, status: 'skipped', reason: outcome.reason }];
    }
  } catch (error) {
    // The change is recorded; the state stays uncommitted (a Close takes it with its archive commit).
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'POST_ACTION_FAILED';

    return [
      {
        action,
        status: 'failed',
        code,
        message:
          error instanceof Error ? error.message : 'The commit of the workflow state failed.',
      },
    ];
  }
}

/**
 * Close and Abandon availability of the action projection (D07), from the snapshot it read. Records
 * that cannot be interpreted are one blocker for both, as in the Close guard.
 */
export function specificationExitPort(
  dependencies: Omit<WorkflowDependencies, 'specificationExit'>,
): SpecificationExitPort {
  return {
    async exitActions(snapshot): Promise<SpecificationLifecycleActions> {
      try {
        return specificationLifecycleActions(await exitStateOf(dependencies, snapshot));
      } catch (error) {
        if (error instanceof CoreWorkflowError) {
          const blockers: CloseBlocker[] = [
            {
              kind: 'execution-state-unreadable',
              subjectIds: [snapshot.specId],
              message: error.message,
            },
          ];

          return { close: { kind: 'blocked', blockers }, abandon: { kind: 'blocked', blockers } };
        }

        throw error;
      }
    },
  };
}

/**
 * Archetype edits ("remember this choice"), serialized by the same project control lock and refused
 * like every workflow write while an agent execution claim is unsettled.
 */
export function openArchetypeEditing(engine: SpecFlowEngine): RememberModelDependencies {
  return {
    source: createFilesystemDefinitionSource(definitionsRoot(engine)),
    writer: createFilesystemDefinitionWriter(engine.context.project.homeRoot),
    serialize: (operation) => withProjectControlLock(engine.context, operation),
    admission: executionClaimAdmission(engine, undefined),
  };
}

/**
 * The Close guard of the opened Engine (D07): what keeps the workflow from letting the Specification
 * be archived (`closeBlockers`), read without a lock, since Close calls it in its preview and again
 * inside its reservation under the project control lock. Execution records that cannot be read are
 * one blocker, so Close refuses with structured blockers rather than an unexpected error.
 */
export async function specificationCloseBlockers(
  engine: SpecFlowEngine,
  specId: string,
): Promise<readonly CloseBlocker[]> {
  try {
    return closeBlockers(await readSpecificationExitState(await openWorkflow(engine), specId));
  } catch (error) {
    if (error instanceof CoreWorkflowError) {
      return [{ kind: 'execution-state-unreadable', subjectIds: [specId], message: error.message }];
    }

    throw error;
  }
}

/**
 * Whether a step of the Specification run or of a Task run is in progress (position `active`, or
 * `awaiting-confirmation` of an agent's result): its finish (or the confirmation) commits the
 * execution state when automatic commits are off. Lock-free read for a refusal's
 * facts; `undefined` when the records cannot be read.
 */
export async function specificationStepInProgress(
  engine: SpecFlowEngine,
  specId: string,
): Promise<boolean | undefined> {
  try {
    const snapshot = await (await openWorkflow(engine)).store.read(specId);

    return [snapshot.specification?.value.run, ...snapshot.runs.map((record) => record.value.run)]
      .filter((run) => run !== undefined)
      .some(
        (run) => run.position.state === 'active' || run.position.state === 'awaiting-confirmation',
      );
  } catch {
    return undefined;
  }
}
