import type { SpecFlowEngine } from '../../../application';
import { sha256Hex } from '../../../hash';
import { holdsProjectControlLock } from '../../../project/control-lock';
import { openVersionControl } from '../../../version-control';
import type { CommitPort } from '../../../version-control/commits/port';
import { resolveSpecification } from '../../discovery';
import {
  LEDGER_BRANCH_MAX_CHARACTERS,
  LedgerCorruptError,
  LedgerLimitError,
  SharedResourceError,
  ensureJournalDirectory,
  exceedsLedgerLimit,
  moveJournalToSettled,
  publishJournal,
  readLedgerRecord,
  recordLedgerEntries,
  validateJournalOperationId,
  writePayload,
  type OwnedExecutionClaim,
} from '../../durable';
import { DocumentError } from '../../document-rules/errors';
import { isAgentNotePathOf, isExecutionStatePath } from '../../execution-paths';
import { resourcesForDocumentChange } from '../changes/claims';
import { documentChangeError } from '../changes/errors';
import { DOCUMENT_CHANGE_JOURNAL_KIND } from '../changes/journal/kind';
import { UNCOMMITTED_COMMIT_BLOCKED, type DocumentChangeJournal } from '../changes/journal/model';
import { DOCUMENT_BATCH_MAX_PATHS } from '../changes/limits';
import { WORKFLOW_SUMMARY_MAX_CHARACTERS, encodePlan } from '../changes/plan/codec';
import { containerDirectory } from '../changes/plan/container';
import {
  DOCUMENT_CHANGE_PLAN_VERSION,
  type DocumentChangePlan,
  type FileState,
} from '../changes/plan/model';
import { queueCapacityOf } from '../changes/queue-capacity';
import { claimConflictOf } from './claim-source';
import {
  admitGitCommit,
  isAgentAttemptExecution,
  type GitAdmission,
  type GitPreflightOptions,
} from './git-preflight';
import { findDocumentChangeJournal, listDocumentChangeJournals } from './journal-store';
import { assertNoClaimedBatchOverlap } from './reservation-guard';
import { UNCOMMITTED_AUTO_COMMIT_OFF } from './uncommitted-write';
import type { BatchViewProvider, DocumentWriteDependencies } from './writer-types';

/**
 * Commits of the Specification execution store's writes (`.execution/**`, `tasks/**`), owner decision
 * of 2026-11-12: a workflow change made by the owner, the UI or the CLI is committed like a change of
 * the Specification's documents. It is ONE document operation of action `workflow` in the document
 * journal store, with the same commit policy (`git.commits.auto.documents`, pinned at admission),
 * claims, queue, batches, trailers, ledger and recovery as a document change; only its files were
 * written by the execution store, not by the document writer (`source: written`).
 *
 * The store calls {@link admitExecutionStateCommit} under the project control lock with the paths it
 * is about to write (before its own journal exists: a change the policy refuses writes nothing, as for
 * a document), then `record` in the same lock section with what it wrote:
 *
 * - auto-commit on: (except for an agent attempt's change, recorded as with auto-commit off for
 *   its attempt commit, D15) the journal is published `queued` (its `checkout-scoped` claim held; the
 *   composition `documents/api.ts` wakes the scheduler); the queue commits it with the next batch,
 *   `pre`/`post` checked like any member;
 * - auto-commit off: the ledger entries are upserted and the journal ends `completed` (`uncommitted`,
 *   `auto-commit-off`), as a manual-mode document write does;
 * - Git disabled: nothing is recorded.
 *
 * One exception to the preflight: an agent note of a Turn without an attempt (a Session's ad-hoc
 * note, ADR 0031) is never lost to a Git preflight that refuses the commit (a detached HEAD, a locked
 * index, a protected branch). With automatic commits on, such a refusal records the note as with
 * them off (the ledger, attributed to the Turn), its operation `uncommitted` with reason
 * `commit-blocked` and the refusal in `blockedBy`, instead of refusing it. Every other change keeps the preflight's refusal.
 *
 * Ordering with the Task documents (D03): a Task document change refuses while the store has a pending
 * change of the Task, and the store refuses (`WORKFLOW_TASK_BUSY`) while a Task document change is not
 * final, so neither ever writes a file the other has not recorded. A queued `workflow` operation is
 * not such a pending change (its plan names no Task): a later document change of the same `task.yaml`
 * plans from the file the store wrote and queues after it, the batch keeping the first `pre` and the
 * last `post`. What can still meet is a claimed batch: the admission refuses a path a batch being
 * committed holds (`SPEC_BUSY`, `commit-in-progress`), exactly like a document reservation. No barrier
 * check is needed: no document writer writes execution state outside those D03 exclusions, and a
 * `workflow` operation is never in a writing stage.
 *
 * A stop between the store's files and `record` leaves them dirty and outside the ledger; a
 * Specification Close takes them into its archive commit (`specs/lifecycle`).
 */

/** One path the store wrote, relative to the Specification directory, with its content before and after. */
export interface ExecutionStateWrite {
  readonly path: string;
  readonly pre: FileState;
  readonly post: FileState;
}

/** A change the commit policy admitted; `record` must run in the same control-lock section. */
export interface AdmittedExecutionStateCommit {
  /**
   * Records the paths written: `queued` for the queue (the caller wakes the scheduler), `uncommitted`
   * in the ledger, `nothing` when `writes` is empty or Git is disabled.
   */
  record(summary: string, writes: readonly ExecutionStateWrite[]): Promise<ExecutionStateRecord>;
}

export type ExecutionStateRecord = 'queued' | 'uncommitted' | 'nothing';

export interface ExecutionStateCommitDependencies {
  readonly assertClaims: DocumentWriteDependencies['assertClaims'];
  /** The batches and manual commits that hold paths (the queue's batch store). */
  readonly batches: BatchViewProvider;
}

export interface ExecutionStateCommitOptions {
  /**
   * The execution claim the change is made under, named in-process by the Engine (the opened
   * workflow's owned execution): that claim admits it in the phases its form allows.
   */
  readonly ownedExecution?: OwnedExecutionClaim;
  /**
   * The agent Turn the change is made for when it is not admitted under that Turn's claim: the start
   * of an agent attempt, made for its first Turn before the claim exists. Only attributes the ledger
   * entries (`executions`); it admits nothing. An owned execution attributes its own changes.
   */
  readonly attributedExecution?: string;
  /**
   * The owner's change made beside `ownedExecution`'s running Turn (a decision, ADR 0034): that claim
   * admits it, and nothing else of the Turn applies. It is not the agent's work (no `executions`), and
   * it is left uncommitted whatever the policy: `commitLeftDecisions` commits it after the Turn.
   */
  readonly besideExecution?: true;
  readonly commits?: CommitPort;
  readonly git?: GitPreflightOptions;
  readonly now?: () => Date;
}

const NOTHING_TO_RECORD: AdmittedExecutionStateCommit = {
  record: () => Promise.resolve('nothing'),
};

/**
 * Admits a change of the Specification execution store whose writes will touch `paths` (relative to
 * the Specification directory). Caller MUST hold the project control lock. Refusals are the document
 * vocabulary: the Git policy and preflight (`admitGitCommit`), a Create or Close holding the checkout,
 * a full queue, a batch being committed that holds a path (`SPEC_BUSY`) and the bounds of a batch or
 * of the ledger. `operationId` is the id the store fixed in its journal before writing: the record
 * of a change finished again after a stop uses it, and records nothing when that operation exists.
 */
export async function admitExecutionStateCommit(
  engine: SpecFlowEngine,
  deps: ExecutionStateCommitDependencies,
  specId: string,
  paths: readonly string[],
  operationId: string,
  options: ExecutionStateCommitOptions = {},
): Promise<AdmittedExecutionStateCommit> {
  const context = engine.context;
  if (!holdsProjectControlLock(context)) {
    throw new Error('The execution-state commit is admitted under the project control lock.');
  }

  if (paths.some((path) => !isExecutionStatePath(path))) {
    throw new Error('Only execution state of the Specification is committed this way.');
  }

  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available' || found.specification.location !== 'active') {
    throw documentChangeError('source-unavailable', 'The Specification source is unavailable.');
  }

  const { workspaceId, workspaceRoot } = found;
  const slug = found.specification.slug;
  const directory = containerDirectory(slug, { kind: 'specification' });
  const checkoutPaths = paths.map((path) => directory + '/' + path);
  const commits = options.commits ?? openVersionControl(engine).commits;
  // A change made under an agent attempt's Turn, or for it (the attempt's start), is the attempt's
  // work: recorded in the ledger for its attempt commit whatever the commit policy (D15).
  const attemptWrite =
    options.attributedExecution !== undefined ||
    (await isAgentAttemptExecution(context, options.ownedExecution?.operationId));
  // A Session's ad-hoc note (a Turn's change of agent notes only, no attempt): see the module.
  const beside = options.besideExecution === true;
  const adHocNote =
    !beside &&
    !attemptWrite &&
    options.ownedExecution !== undefined &&
    checkoutPaths.every((path) => isAgentNotePathOf(directory, path));
  let git: GitAdmission;
  let refused: UncommittedReason | undefined;
  try {
    git = await admitGitCommit(
      engine,
      commits,
      workspaceRoot,
      checkoutPaths,
      options.git,
      attemptWrite || beside,
    );
  } catch (error) {
    if (!adHocNote || !(error instanceof DocumentError)) {
      throw error;
    }

    // Recorded without a commit (no preflight runs for it); an invalid policy still refuses.
    git = await admitGitCommit(engine, commits, workspaceRoot, checkoutPaths, options.git, true);
    refused = { blockedBy: error.details?.blockedBy ?? error.details?.reason ?? 'commit-blocked' };
  }

  if (!git.enabled) {
    return NOTHING_TO_RECORD;
  }

  validateJournalOperationId(DOCUMENT_CHANGE_JOURNAL_KIND, operationId);
  // The id is the change's own: an operation of another action under it (a document write whose
  // client request id a note reused) would make `record` take that one for this change.
  const earlier = await findDocumentChangeJournal(context, operationId);
  if (earlier !== undefined && earlier.action !== 'workflow') {
    throw documentChangeError(
      'operation-conflict',
      'Another operation already used this operation id; send the change as a new request.',
    );
  }

  try {
    await deps.assertClaims(context, resourcesForDocumentChange({ workspaceId }), {
      kind: 'document-change',
      operationId,
      ...(options.ownedExecution !== undefined ? { ownedExecution: options.ownedExecution } : {}),
    });
  } catch (error) {
    if (error instanceof SharedResourceError) {
      if (error.code === 'RESOURCE_JOURNAL_CORRUPT') {
        throw documentChangeError('journal-corrupt', 'A journal is corrupt; recover it.');
      }

      const conflict = claimConflictOf(error);

      throw documentChangeError(conflict.cause, conflict.message);
    }

    throw error;
  }

  const journals = (await listDocumentChangeJournals(context)).filter(
    (journal) => journal.workspaceId === workspaceId,
  );
  const capacity = queueCapacityOf(journals);
  if (capacity === 'queue-full') {
    throw documentChangeError(
      'busy-queue-full',
      'Too many document changes are waiting; retry shortly.',
    );
  }

  if (capacity === 'held-limit') {
    throw documentChangeError(
      'busy-held-limit',
      'Too many document changes wait for a decision; retry, abandon or recover them.',
    );
  }

  assertNoClaimedBatchOverlap(
    workspaceId,
    checkoutPaths,
    await deps.batches.list(context, workspaceId),
  );
  await assertWithinBounds(engine, git, { workspaceId, specId }, checkoutPaths);

  const executionId = beside
    ? undefined
    : (options.ownedExecution?.operationId ?? options.attributedExecution);
  const target: RecordTarget = {
    engine,
    git,
    operationId,
    specId,
    slug,
    directory,
    workspaceId,
    workspaceRoot,
    commits,
    now: options.now ?? (() => new Date()),
    ...(executionId !== undefined ? { executionId } : {}),
    ...(refused !== undefined ? { uncommitted: refused } : {}),
  };

  return { record: (summary, writes) => recordWrites(target, summary, writes) };
}

async function assertWithinBounds(
  engine: SpecFlowEngine,
  git: Exclude<GitAdmission, { enabled: false }>,
  subject: { readonly workspaceId: string; readonly specId: string },
  paths: readonly string[],
): Promise<void> {
  if (paths.length > DOCUMENT_BATCH_MAX_PATHS) {
    throw documentChangeError(
      'limit-exceeded',
      'The change writes too many paths to commit at once.',
    );
  }

  if (git.mode !== 'manual') {
    return;
  }

  if ((git.branch?.length ?? 0) > LEDGER_BRANCH_MAX_CHARACTERS) {
    throw documentChangeError(
      'commit-blocked',
      'The branch name is too long to record uncommitted changes on it.',
      { blockedBy: 'branch-name-too-long' },
    );
  }

  let record;
  try {
    record = await readLedgerRecord(engine.context, subject.workspaceId, {
      kind: 'specification',
      id: subject.specId,
    });
  } catch (error) {
    if (error instanceof LedgerCorruptError) {
      throw documentChangeError('journal-corrupt', 'The uncommitted-changes ledger is corrupt.');
    }

    throw error;
  }

  const known = new Set([...(record?.entries ?? []).map((entry) => entry.path), ...paths]);
  if (exceedsLedgerLimit(known)) {
    throw documentChangeError(
      'uncommitted-limit',
      'Too many uncommitted paths; commit the pending changes first.',
    );
  }
}

interface RecordTarget {
  readonly engine: SpecFlowEngine;
  readonly git: Exclude<GitAdmission, { enabled: false }>;
  readonly operationId: string;
  readonly specId: string;
  readonly slug: string;
  readonly directory: string;
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly commits: CommitPort;
  readonly now: () => Date;
  /**
   * The agent execution the change is made under (its owned claim) or attributed to: recorded on
   * the operation and on the ledger entries it leaves (`executions`), so the attempt's own Task
   * drafts and execution state are never another author's work and the attempt commit takes them.
   */
  readonly executionId?: string;
  /** The Git preflight's refusal that left the change uncommitted, instead of `auto-commit-off`. */
  readonly uncommitted?: UncommittedReason;
}

/** The refusal of a Git preflight that left a change uncommitted (journal `blockedBy`). */
interface UncommittedReason {
  readonly blockedBy: string;
}

async function recordWrites(
  target: RecordTarget,
  summary: string,
  writes: readonly ExecutionStateWrite[],
): Promise<ExecutionStateRecord> {
  if (writes.length === 0) {
    return 'nothing';
  }

  const context = target.engine.context;
  // Idempotent: a change the store finishes again after a stop was recorded already (or settled).
  const existing = await findDocumentChangeJournal(context, target.operationId);
  if (existing !== undefined) {
    return existing.stage === 'queued' ? 'queued' : 'nothing';
  }

  const plan: DocumentChangePlan = {
    version: DOCUMENT_CHANGE_PLAN_VERSION,
    action: 'workflow',
    specId: target.specId,
    slug: target.slug,
    directory: target.directory,
    paths: writes.map((write) => ({
      path: target.directory + '/' + write.path,
      role: 'document' as const,
      pre: write.pre,
      post: write.post,
      source: write.post === null ? { kind: 'none' as const } : { kind: 'written' as const },
    })),
    documents: [],
    removedDocumentIds: [],
    folders: [],
    allocatedIds: [],
    templates: [],
    // One line of at most the plan's bound (long step or Task ids are cut, never refused).
    summary: Array.from(summary.replace(/\s+/gu, ' ').trim())
      .slice(0, WORKFLOW_SUMMARY_MAX_CHARACTERS)
      .join('')
      .trim(),
  };
  const encoded = encodePlan(plan);
  await ensureJournalDirectory(context, DOCUMENT_CHANGE_JOURNAL_KIND);
  const journals = await listDocumentChangeJournals(context);
  const sequence =
    journals
      .filter((journal) => journal.workspaceId === target.workspaceId)
      .reduce((highest, journal) => Math.max(highest, journal.sequence), 0) + 1;
  await writePayload(context, DOCUMENT_CHANGE_JOURNAL_KIND, target.operationId, [
    { sha256: encoded.sha256, content: encoded.text },
  ]);
  const now = target.now().toISOString();
  const base = {
    version: 1 as const,
    projectId: context.project.projectId,
    operationId: target.operationId,
    specId: target.specId,
    slug: target.slug,
    workspaceId: target.workspaceId,
    workspaceRoot: target.workspaceRoot,
    action: 'workflow' as const,
    // No client request: the plan is what identifies the change.
    inputFingerprint: sha256Hex(encoded.text),
    sequence,
    createdAt: now,
    updatedAt: now,
    plan: {
      sha256: encoded.sha256,
      bytes: encoded.bytes,
      pathCount: plan.paths.length,
      documentCount: 0,
    },
    attempts: 0,
    ...(target.executionId !== undefined ? { agent: { executionId: target.executionId } } : {}),
  };

  if (target.git.mode === 'auto') {
    const queued: DocumentChangeJournal = {
      ...base,
      stage: 'queued',
      commit: { branch: target.git.branch },
      commitMode: 'auto',
      queuedAt: now,
    };
    await publishJournal(context, DOCUMENT_CHANGE_JOURNAL_KIND, queued);

    return 'queued';
  }

  // Auto-commit off: the ledger first, then the settled journal (the order of a manual-mode write).
  try {
    await recordLedgerEntries(
      context,
      {
        projectId: context.project.projectId,
        workspaceId: target.workspaceId,
        workspaceRoot: target.workspaceRoot,
        owner: { kind: 'specification', id: target.specId },
      },
      {
        operationId: target.operationId,
        ...(target.executionId !== undefined ? { executionId: target.executionId } : {}),
        reason: UNCOMMITTED_AUTO_COMMIT_OFF,
        recordedAt: now,
        ...(await ledgerPin(target)),
        paths: plan.paths.map((path) => ({
          path: path.path,
          postSha256: path.post?.sha256 ?? null,
        })),
      },
    );
  } catch (error) {
    if (error instanceof LedgerLimitError) {
      throw documentChangeError(
        'uncommitted-limit',
        'Too many uncommitted paths; commit the pending changes first.',
      );
    }

    throw error;
  }

  const completed: DocumentChangeJournal = {
    ...base,
    stage: 'completed',
    commitMode: 'manual',
    outcome: 'uncommitted',
    reason:
      target.uncommitted !== undefined ? UNCOMMITTED_COMMIT_BLOCKED : UNCOMMITTED_AUTO_COMMIT_OFF,
    ...(target.uncommitted?.blockedBy !== undefined
      ? { blockedBy: target.uncommitted.blockedBy }
      : {}),
    settledAt: now,
  };
  await publishJournal(context, DOCUMENT_CHANGE_JOURNAL_KIND, completed);
  await moveJournalToSettled(context, DOCUMENT_CHANGE_JOURNAL_KIND, target.operationId);

  return 'uncommitted';
}

/** The branch and HEAD a new ledger record pins (a record with entries keeps its own). */
async function ledgerPin(
  target: RecordTarget,
): Promise<{ readonly branch: string | null; readonly head: string | null }> {
  const existing = await readLedgerRecord(target.engine.context, target.workspaceId, {
    kind: 'specification',
    id: target.specId,
  }).catch(() => undefined);
  if (existing !== undefined && existing.entries.length > 0) {
    return { branch: existing.branch, head: existing.head };
  }

  let head: string | null = null;
  try {
    head = (await target.commits.head(target.workspaceRoot)) ?? null;
  } catch {
    // An unborn branch or an unreadable repository pins no head; the entries are still recorded.
  }

  return { branch: target.git.mode === 'manual' ? target.git.branch : null, head };
}
