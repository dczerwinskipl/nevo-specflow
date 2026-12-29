import { randomUUID } from 'node:crypto';

import type { SpecFlowEngine } from '../../application';
import { readExecutionJournal } from '../../execution/journal';
import { settleWorkspaceExecutionInSection } from '../../execution/operations';
import type {
  WorkspaceExecutionIntent,
  WorkspaceExecutionJournal,
  WorkspaceExecutionReceipt,
} from '../../execution/model';
import type { WorkspaceExecutionTarget } from '../../execution/operations';
import { readWorkspaceRegistry } from '../../project/workspace/registry/registry';
import { readLedgerRecord, type OwnedExecutionClaim } from '../../specs/durable';
import type { LedgerEntry } from '../../specs/durable/ledger/model';
import type { AttemptCommitHolds } from '../../specs/uncommitted/attempts';
import { unfinishedGitOperationOf } from '../../specs/coordination/git-operation';
import type { UnfinishedGitOperation } from '../../version-control/git/unfinished-operation';
import { listUncleanPaths } from '../../specs/lifecycle/preflight';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { engineExecutionStore, openWorkflow, type OpenWorkflowOptions } from '../composition';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import type { WorkflowSubject } from '../state/model';
import { pendingExecutionChangeSummary } from '../state/pending-task-change';
import type { WorkflowStore } from '../state/store';
import { executionClaimAdmission, type WorkflowWriteAdmission } from '../write-admission';
import type { AttributionFacts } from './boundary/attribution';
import { engineAnswerWait, type AnswerWaitReader } from './confirmation/answer';
import { engineAgentContextSource } from './context/engine-source';
import type { AgentContextSource } from './context/gather';
import { dirtySetOf, recordedDirtySet, type DirtySetFacts } from './boundary/dirty-set';
import { engineAttributionFacts, engineWhitespaceOnlyPaths } from './boundary/engine-facts';
import { readAttemptCommitHolds } from './finalize/attempt-commit/holds';
import { attemptCommitRunner } from './finalize/attempt-commit/run';
import { workCheckoutRoot } from './work-snapshot/runner';
import { ownerStatePaths } from './boundary/owner-state';
import { startCommitPathsOf } from '../../specs/documents/execution-state-commit-plan';
import { resolveSpecification, resolveSpecificationForRead } from '../../specs/discovery';
import { containerDirectory } from '../../specs/documents/changes/plan/container';
import { findManualCommitJournal } from '../../specs/manual-commit';
import type { AgentPostActionRunner, FinalizeBoundary } from './finalize/ports';
import { openDocumentWritesOf } from './finalize/open-writes';
import { filesystemAgentAttemptJournal, type AgentAttemptJournalStore } from './journal/store';
import type { AttemptSpecification } from './history/attempt';
import { engineFinishDocuments } from './proposal/engine-documents';
import type { FinishDocumentsPort } from './proposal/with-documents';

/** What the agent attempt operations need besides the workflow operations themselves. */
export interface AgentAttemptDependencies {
  readonly workflow: WorkflowDependencies;
  readonly journal: AgentAttemptJournalStore;
  /** What the agent context of a subject reads (D13): the brief of a Turn and its digest. */
  readonly context: AgentContextSource;
  /**
   * The writer-claim admission of a journal write, inside the `serialize` section: `owned` names the
   * execution claim of the Turn that writes (the `turn` form; the `finalize` form only in the
   * finalize section), none for an owner's request.
   */
  readonly admission: (owned: OwnedExecutionClaim | undefined) => WorkflowWriteAdmission;
  /**
   * The execution store whose changes are attributed to the agent Turn `executionId` in the ledger
   * (`executions`) and admitted like any change without an own claim: the start of an attempt,
   * made for its first Turn before that Turn's claim exists, and a Task change the owner allowed
   * after the Turn ended.
   */
  attributedStore(executionId: string): WorkflowStore;
  /**
   * The words of a change of the Specification's execution store that a stop left unfinished;
   * `undefined` when there is none. Absent (tests): there never is one.
   */
  pendingChange?(specId: string): Promise<string | undefined>;
  /** A new attempt id (a UUID). */
  readonly newId: () => string;
  readonly finalize: AgentFinalizeDependencies;
  /** What the attribution checks of an agent attempt read (B3, B6). */
  readonly boundary: AgentBoundaryDependencies;
  /** What keeps a saved answer of the owner from being applied now (ADR 0049). Lock-free. */
  readonly answerWait: AnswerWaitReader;
  /** Writes the documents a finish hands over (`proposal/with-documents.ts`). */
  readonly finishDocuments: FinishDocumentsPort;
  /**
   * The uncommitted-changes ledger entries of a Specification in a checkout (lock-free): what an
   * attempt's history lists as the work SpecFlow wrote for it and has not committed.
   */
  ledger(workspaceId: string, specId: string): Promise<readonly LedgerEntry[]>;
  /**
   * The Specification's folder in a checkout and its registered documents, checkout-relative:
   * what an attempt's work groups its paths by (`AgentAttemptChanges`); `undefined` when the
   * Specification is not available in that checkout (lock-free, Git-free).
   */
  specification(workspaceId: string, specId: string): Promise<AttemptSpecification | undefined>;
  /**
   * The Specification's uncommitted execution state that is the owner's to commit
   * (`boundary/owner-state.ts`), checkout-relative: a new agent attempt starts only once it is
   * committed (lock-free).
   */
  ownerWorkflowState(workspaceId: string, specId: string): Promise<readonly string[]>;
  /**
   * What a new agent attempt's start commits of the owner's workflow state before it runs (#259,
   * Run with agent and Hand to agent): the owner's operations on the subject's run record
   * (`operationIds`) and, as far as the ledger tells, the paths that commit takes (`paths`,
   * `startCommitPathsOf`), checkout-relative. Lock-free, Git-free.
   */
  ownerStartCommit(
    workspaceId: string,
    subject: WorkflowSubject,
  ): Promise<{ readonly operationIds: readonly string[]; readonly paths: readonly string[] }>;
  /**
   * Where the owner's commit `operationId` (a manual commit, ADR 0029) stands: `completed` with its
   * sha, `failed`, else still under way; `undefined` when it never reserved. What an owner's commit
   * recorded on a failed attempt resolves to after a crash. Absent: such records wait.
   */
  ownerCommitOutcome?(operationId: string): Promise<OwnerCommitOutcome | undefined>;
  /**
   * The work operations' access to a checkout (ADR 0037): set-aside, discard, Restore and Drop of an agent's
   * work. Absent (tests without Git): none of them is available.
   */
  readonly work?: AgentWorkDependencies;
}

export interface AgentWorkDependencies {
  /** The root of the registered checkout while Git is on; `undefined` otherwise. Lock-free. */
  root(workspaceId: string): Promise<string | undefined>;
  /** The checkout the Specification is available in; `undefined` when none. Lock-free. */
  workspaceOf(specId: string): Promise<string | undefined>;
  /** The Project Home whose checkout lease the work operations take. */
  readonly home: SpecFlowEngine['context'];
}

/** Where an owner's commit stands (its manual commit journal). */
export interface OwnerCommitOutcome {
  readonly stage: 'completed' | 'failed' | 'under-way';
  readonly sha?: string;
}

/** The facts the attribution boundary judges, read from the attempt's checkout. */
export interface AgentBoundaryDependencies {
  /**
   * What is uncommitted in the checkout now and which of it the Engine wrote; `undefined` with Git
   * off. Lock-free.
   */
  facts(workspaceId: string): Promise<AttributionFacts | undefined>;
  /** The Git operation the checkout is in the middle of (`unfinishedGitOperationOf`). Lock-free. */
  unfinishedGitOperation(workspaceId: string): Promise<UnfinishedGitOperation | undefined>;
  /**
   * Which of `paths` (tracked, modified files of the checkout) changed only in whitespace or line
   * endings, for the finish's informational notice; none when Git cannot tell. Never throws.
   */
  whitespaceOnly(workspaceId: string, paths: readonly string[]): Promise<readonly string[]>;
}

/** The lock-held forms the finalize section calls, and what runs after it. */
export interface AgentFinalizeDependencies {
  /**
   * The execution store whose changes are admitted with `owned` as the caller's own claim: the
   * `finalize` form of the ended Turn's claim, only inside the finalize section, or the `turn` form
   * of the running Turn whose Task change the owner allowed.
   */
  store(owned: OwnedExecutionClaim): WorkflowStore;
  /** The claim settlement with the native-result receipt, inside the section (never locks). */
  settleClaim(
    intent: WorkspaceExecutionIntent,
    receipt: WorkspaceExecutionReceipt,
    target: WorkspaceExecutionTarget,
  ): Promise<void>;
  /** The execution claim of `invocationId`, `undefined` when none (lock-free read). */
  claim(
    invocationId: string,
  ): Promise<Pick<WorkspaceExecutionJournal, 'phase' | 'settlement' | 'workspace'> | undefined>;
  /**
   * The document changes of the Turn `invocationId` that are still writing (operation ids); the
   * finalize refuses while there is one.
   */
  openWrites(invocationId: string): Promise<readonly string[]>;
  /** What the attempt's checkout has uncommitted now; `undefined` when Git is off. */
  dirtySet(workspaceId: string): Promise<DirtySetFacts | undefined>;
  /** Runs a pending post action after the section: the attempt commit (D15). */
  readonly postActions: AgentPostActionRunner;
  /** Told each time an attempt commit is left waiting for a Git operation: it has to be run again. */
  readonly commitWaits?: (attemptId: string) => void;
  /** Test seam: called at each crash boundary of the finalize; a throw simulates the crash. */
  readonly faults?: (boundary: FinalizeBoundary) => void | Promise<void>;
}

async function registeredWorkspace(engine: SpecFlowEngine, workspaceId: string) {
  return (await readWorkspaceRegistry(engine.context)).workspaces.find(
    (entry) => entry.workspaceId === workspaceId,
  );
}

/** The dirty set of a registered checkout, from its Git status; none with Git off. */
async function engineDirtySet(
  engine: SpecFlowEngine,
  workspaceId: string,
): Promise<DirtySetFacts | undefined> {
  if (!(await readProjectGitPolicy(engine.context)).policy.enabled) {
    return undefined;
  }

  const workspace = await registeredWorkspace(engine, workspaceId);
  if (!workspace) {
    return undefined;
  }

  const unclean = await listUncleanPaths(workspace.root);

  return recordedDirtySet(
    await dirtySetOf(
      workspace.root,
      unclean.map((entry) => entry.path),
    ),
  );
}

/**
 * The agent attempt operations of an opened Engine. `options` open its workflow operations (the
 * project documents of `project-document` context references; never an owned execution: every
 * agent attempt operation names the claim it runs under itself).
 */
export async function openAgentAttempts(
  engine: SpecFlowEngine,
  options: Pick<OpenWorkflowOptions, 'projectDocument' | 'decisionAutomation'> &
    Pick<AgentFinalizeDependencies, 'commitWaits'> = {},
): Promise<AgentAttemptDependencies> {
  const workflow = await openWorkflow(engine, options);

  return {
    workflow,
    journal: filesystemAgentAttemptJournal(engine.context),
    context: engineAgentContextSource(engine),
    admission: (owned) => executionClaimAdmission(engine, owned),
    attributedStore: (executionId) => engineExecutionStore(engine, undefined, executionId),
    pendingChange: (specId) =>
      pendingExecutionChangeSummary(engine.context.project.stateRoot, specId),
    newId: randomUUID,
    work: {
      root: (workspaceId) => workCheckoutRoot(engine, workspaceId),
      async workspaceOf(specId) {
        const found = await resolveSpecificationForRead(engine, specId);

        return found.status === 'available' ? found.workspaceId : undefined;
      },
      home: engine.context,
    },
    boundary: {
      facts: (workspaceId) => engineAttributionFacts(engine, workspaceId),
      async unfinishedGitOperation(workspaceId) {
        const workspace = await registeredWorkspace(engine, workspaceId);

        return workspace && unfinishedGitOperationOf(engine.context, workspace);
      },
      whitespaceOnly: (workspaceId, paths) => engineWhitespaceOnlyPaths(engine, workspaceId, paths),
    },
    answerWait: engineAnswerWait(engine),
    finishDocuments: engineFinishDocuments(engine),
    async ledger(workspaceId, specId) {
      const record = await readLedgerRecord(engine.context, workspaceId, {
        kind: 'specification',
        id: specId,
      });

      return record?.entries ?? [];
    },
    async specification(workspaceId, specId) {
      const found = await resolveSpecificationForRead(engine, specId);
      if (found.status !== 'available' || found.workspaceId !== workspaceId) {
        return undefined;
      }

      const manifest = found.specification.relativeManifestPath;
      const directory = manifest.slice(0, manifest.lastIndexOf('/'));

      return {
        directory,
        documents: found.specification.documents.map((entry) => `${directory}/${entry.path}`),
      };
    },
    async ownerCommitOutcome(operationId) {
      const journal = await findManualCommitJournal(engine.context, operationId);
      if (journal === undefined) {
        return undefined;
      }

      return journal.stage === 'completed'
        ? { stage: 'completed', ...(journal.sha !== undefined ? { sha: journal.sha } : {}) }
        : journal.stage === 'failed'
          ? { stage: 'failed' }
          : { stage: 'under-way' };
    },
    async ownerWorkflowState(workspaceId, specId) {
      const found = await resolveSpecification(engine, specId);
      if (found.status !== 'available' || found.workspaceId !== workspaceId) {
        return [];
      }

      const record = await readLedgerRecord(engine.context, workspaceId, {
        kind: 'specification',
        id: specId,
      });

      return ownerStatePaths(
        record?.entries ?? [],
        containerDirectory(found.specification.slug, { kind: 'specification' }),
        executionsOf(await readAttemptCommitHolds(engine, workspaceId)),
      );
    },
    async ownerStartCommit(workspaceId, subject) {
      const found = await resolveSpecification(engine, subject.specId);
      if (found.status !== 'available' || found.workspaceId !== workspaceId) {
        return { operationIds: [], paths: [] };
      }

      const record = await readLedgerRecord(engine.context, workspaceId, {
        kind: 'specification',
        id: subject.specId,
      });

      return startCommitPathsOf({
        ledger: record?.entries ?? [],
        directory: containerDirectory(found.specification.slug, { kind: 'specification' }),
        pending: executionsOf(await readAttemptCommitHolds(engine, workspaceId)),
        subject: subject.kind === 'task' ? { taskId: subject.taskId } : {},
      });
    },
    finalize: {
      store: (owned) => engineExecutionStore(engine, owned),
      async settleClaim(intent, receipt, target) {
        await settleWorkspaceExecutionInSection(engine, intent, receipt, target);
      },
      claim: (invocationId) => readExecutionJournal(engine.context, invocationId),
      openWrites: (invocationId) => openDocumentWritesOf(engine.context, invocationId),
      dirtySet: (workspaceId) => engineDirtySet(engine, workspaceId),
      postActions: attemptCommitRunner(engine),
      ...(options.commitWaits ? { commitWaits: options.commitWaits } : {}),
    },
  };
}

/** The agent executions an attempt commit still takes; `undefined` when the holds cannot be read. */
function executionsOf(holds: AttemptCommitHolds): ReadonlySet<string> | undefined {
  return holds.readable ? holds.executions : undefined;
}
