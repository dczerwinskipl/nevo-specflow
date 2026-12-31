import type { SpecFlowEngine } from '../../application';
import { sha256Hex } from '../../hash';
import { resourcesForBranchUpdate } from '../../specs/branch-update/model';
import { DocumentError } from '../../specs/document-rules/errors';
import { unfinishedGitOperationOf } from '../../specs/coordination/git-operation';
import { isCheckoutInOperation, readExecutionClaimOn } from '../../specs/coordination/resources';
import {
  GIT_OPERATION_IN_PROGRESS,
  type UnfinishedGitOperation,
} from '../../version-control/git/unfinished-operation';
import { resolveSpecificationForRead } from '../../specs/discovery';
import type { LedgerRecord } from '../../specs/durable/ledger/model';
import { listLedgerRecords } from '../../specs/durable';
import { closureOf, scopeEntriesOf, type ScopeEntry } from '../../specs/manual-commit';
import type { AttemptCommitPathHold } from '../../specs/uncommitted/attempts';
import { openVersionControl } from '../../version-control';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { effectiveAutoCommit } from '../../version-control/worktrees/policy';
import { createHmac, randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { runReadRequest } from '../../project/request-verification-memo';
import { readWorkspaceRegistry } from '../../project/workspace/registry/registry';
import {
  isAcceptedDirtyPath,
  siblingSpecificationDirectories,
  type CleanTreeCheck,
} from '../../specs/lifecycle/preflight';
import type { AttemptCommitHolds } from '../../specs/uncommitted/attempts';
import {
  AttributionRefusalError,
  assertCleanBaseline,
  isEngineAttributed,
  type AttributionFacts,
  type AttributionIncompleteCause,
  type DirtyPathFact,
} from '../agent/boundary/attribution';
import { heldSuspensionsOf, specificationWaitOf } from '../attempt-commit-admission';
import { engineAttributionFacts } from '../agent/boundary/engine-facts';
import { answersToCommit } from '../agent/confirmation/answer';
import type { AgentAttemptDependencies } from '../agent/dependencies';
import { readAttemptCommitHolds } from '../agent/finalize/attempt-commit/holds';
import type { AgentAttemptJournal } from '../agent/journal/model';
import { agentAttemptBindingOf } from '../state/model';
import { attemptWorkPaths, attemptWorkState } from './attempt-work';

const REVISION_KEY = randomBytes(32);
/**
 * The revision of the files as `facts` tell them. Everybody who sees the state gets it, so it must not
 * let them test guesses of a file's content: its key is a random value of this process. It is only
 * compared with another one of the same process; after a restart the state is read again.
 */
const keyedRevision = (facts: string): string =>
  createHmac('sha256', REVISION_KEY).update(facts).digest('hex');

/**
 * What one uncommitted file of the checkout is (ADR 0029):
 *
 * - `saved`: SpecFlow saved it (a document, a Task file, the execution state) and it still holds
 *   what SpecFlow wrote; Run with agent does not wait for it, Close does;
 * - `outside`: it changed outside SpecFlow (an edit on disk, a tool, a terminal); Run with agent
 *   and Close wait for it;
 * - `attempt`: it is the work of a finished agent attempt whose own commit failed or has not run,
 *   of an attempt the owner took over, or of an open agent attempt (no outcome yet) one of whose
 *   Turns settled (`attemptId`). SpecFlow's own records (the manifest, the execution state, the
 *   Task index and each Task's `task.yaml`) are never an attempt's work: they keep their kind
 *   (`attemptWorkPaths`); a Task's documents and content are. What the attempt of another
 *   Specification of the checkout holds is an attempt's work too, without its `attemptId`.
 */
export type CheckoutFileKind = 'saved' | 'outside' | 'attempt';

/** One uncommitted file, as the Git widget and the commit panel show it. */
export interface CheckoutFile {
  readonly path: string;
  /** The status letter: `A` new, `M` modified, `D` removed, `R` renamed, `U` in conflict. */
  readonly status: 'A' | 'M' | 'D' | 'R' | 'U';
  readonly kind: CheckoutFileKind;
  /** The attempt whose work it is (`kind: attempt`). */
  readonly attemptId?: string;
  /**
   * Files saved together share a group (the first path of it): they are committed together or not
   * at all. Absent for a file that travels alone.
   */
  readonly group?: string;
  /**
   * Why the owner cannot commit it here, when they cannot: `other-owner` (another Specification's
   * or the definitions' saved file, or the work another Specification's attempt holds), `oversize` (too large to verify), `folder` (a nested
   * repository), `attempt-commit-pending` (the attempt's own commit is about to run),
   * `held-suspension` (the owner decides on its agent's suspension first), `document-save-pending`
   * (SpecFlow is still saving and committing it), `document-commit-failed` (that commit failed: it is
   * retried in Documents).
   */
  readonly locked?:
    | 'other-owner'
    | 'oversize'
    | 'folder'
    | 'symlink'
    | 'attempt-commit-pending'
    | 'held-suspension'
    | 'document-save-pending'
    | 'document-commit-failed';
}

/** A finished, taken-over or open agent attempt with uncommitted work in the checkout. */
export interface CheckoutAttempt {
  readonly attemptId: string;
  readonly step: string;
  readonly attempt: number;
  readonly taskId?: string;
  /**
   * `commit-failed` and `commit-pending` hold Confirm and Reject; `suspension-held` (its agent's
   * suspension waits for the owner, #328) holds its files until the owner decided; `taken-over` and
   * `open` (no outcome yet, one of its Turns settled: stopped, its result waits, or its last Turn
   * never started) hold nothing.
   */
  readonly state: 'commit-failed' | 'commit-pending' | 'suspension-held' | 'taken-over' | 'open';
  /** Its uncommitted files (checkout-relative, sorted). */
  readonly paths: readonly string[];
}

/** A Confirm or Reject that was applied and whose commit failed again (ADR 0049). */
export interface UncommittedDecision {
  readonly step: string;
  readonly attempt: number;
  readonly taskId?: string;
  readonly decision: 'confirm' | 'reject';
  /** Why the commit failed. */
  readonly code: string;
}

/** An agent whose Turn holds the checkout, or one SpecFlow cannot tell the outcome of. */
export type CheckoutAgent = 'agent-working' | 'agent-outcome-unknown';

/**
 * Why an action waits, the first that applies: an unfinished Git operation
 * (`unfinishedGitOperationOf`); an agent at work in the checkout; an agent attempt's commit that
 * failed or has not run; a suspension that waits for the owner; a document commit that failed, or
 * files SpecFlow is still saving; the work of open attempts, which SpecFlow commits when their step
 * ends; another Specification's files, its failed attempt commit's included, which the owner commits
 * there; uncommitted files the action does not accept. An attempt commit that has not run may be
 * another Specification's.
 */
export type CheckoutWaitReason =
  | typeof GIT_OPERATION_IN_PROGRESS
  | CheckoutAgent
  | 'attempt-commit-failed'
  | 'attempt-commit-pending'
  | 'held-suspension'
  | 'document-commit-failed'
  | 'document-save-pending'
  | 'attempt-open'
  | 'other-specification'
  | 'uncommitted-files';

/** Which actions wait now, each with its reason; an action without one does not wait. */
export interface CheckoutWaits {
  /**
   * An agent that can write is not started: the Git operation, another agent, a waiting attempt
   * commit, a held suspension, or the clean-baseline admission of an agent Turn refuses it; so does
   * what an applied decision left uncommitted (`uncommittedDecisions`).
   */
  readonly runWithAgent?: CheckoutWaitReason;
  /**
   * The owner can commit nothing here: Git refuses every commit (Commit & switch and Commit & suspend
   * included), an agent holds the checkout, an attempt's own commit is about to run, a document
   * commit failed, or every file waits for SpecFlow or a decision. What keeps single files out of a
   * commit is said by them (`locked`) and by `incompleteCause`.
   */
  readonly commit?: CheckoutWaitReason;
  /**
   * An answer to an agent's result is refused: the Git operation while SpecFlow commits it (with
   * automatic commits off Confirm saves, and only its commit waits), or a waiting attempt commit. An
   * agent at work refuses none: the answer is saved and applied after its Turn (ADR 0049).
   */
  readonly confirm?: CheckoutWaitReason;
  /**
   * Close's preflight refuses the Git operation, an agent, or a dirty path (not its own execution
   * state, nor a save still in the queue: Close waits for that one itself).
   */
  readonly close?: CheckoutWaitReason;
}

export type CheckoutGitState =
  | { readonly git: 'off' }
  | {
      readonly git: 'on';
      readonly branch: string;
      /** The commit of HEAD; absent before the first one. */
      readonly head?: string;
      /**
       * What works in the checkout now, so that nothing can be pushed from it: an operation of
       * SpecFlow (a branch update, a Close) or an agent.
       */
      readonly holder?: 'operation' | 'agent';
      /** The branch Close integrates into, when the project names one. */
      readonly base?: string;
      /**
       * The identity of the files the owner looked at: a commit of another state is stale. `head` and
       * `holder` are not in it, so neither makes a commit stale. Good in this process only.
       */
      readonly revision: string;
      readonly files: readonly CheckoutFile[];
      /** SpecFlow cannot tell the uncommitted files apart, and why: nothing can be committed here. */
      readonly incompleteCause?: AttributionIncompleteCause;
      /** A Git operation in the checkout is unfinished: Git refuses every commit here. */
      readonly operation?: Pick<UnfinishedGitOperation, 'kind' | 'startedBy'>;
      readonly attempts: readonly CheckoutAttempt[];
      /** The owner's decisions whose files still wait for their commit; absent without one. */
      readonly uncommittedDecisions?: readonly UncommittedDecision[];
      readonly waits: CheckoutWaits;
    };

/** What the read derives a commit from, beside the answer (the owner's commit judges these). */
export interface CheckoutGitFacts {
  readonly state: Extract<CheckoutGitState, { git: 'on' }>;
  readonly workspaceId: string;
  /** The dirty paths with their content now. */
  readonly dirty: ReadonlyMap<string, DirtyPathFact>;
  /** The ledger entries of the Specification, by path. */
  readonly ledger: ReadonlyMap<string, ScopeEntry>;
  readonly holds: readonly AttemptCommitPathHold[];
}

/** What the read asks beside the Engine's own records. */
export interface CheckoutGitDependencies extends Pick<
  AgentAttemptDependencies,
  'workflow' | 'journal'
> {
  /**
   * The agent holding the checkout. The Runtime answers it, because only the Session tells that a
   * Turn whose claim still reads as running has an unknown outcome; absent, the claim decides.
   */
  readonly agent?: (workspaceId: string, specId: string) => Promise<CheckoutAgent | undefined>;
}

function letterOf(fact: DirtyPathFact): CheckoutFile['status'] {
  const status = fact.status ?? '';
  if (status.includes('U') || status === 'AA' || status === 'DD') {
    return 'U';
  }

  if (status.includes('R') || status.includes('C')) {
    return 'R';
  }

  if (status.includes('D') || (fact.sha256 === null && fact.oversize !== true && !fact.added)) {
    return 'D';
  }

  return fact.added ? 'A' : 'M';
}

/**
 * The groups of saved files: paths that share an operation travel together (`closureOf`). When
 * closure cannot be proven (an entry forgot its oldest operation ids), every saved file is one group:
 * only all of them together can be committed.
 */
function groupsOf(entries: readonly ScopeEntry[]): Map<string, string> {
  const groups = new Map<string, string>();
  for (const entry of entries) {
    if (groups.has(entry.path)) {
      continue;
    }

    const closure = closureOf(entries, [entry.path]);
    if (!closure.ok) {
      const all = entries.map((candidate) => candidate.path).sort();

      return new Map(all.length < 2 ? [] : all.map((path) => [path, all[0]!] as const));
    }

    if (closure.paths.length < 2) {
      continue;
    }

    for (const path of closure.paths) {
      groups.set(path, closure.paths[0]!);
    }
  }

  return groups;
}

/**
 * The agent attempts of the Specification and its Tasks whose work may be uncommitted, with their
 * journals (`attemptWorkState`): the taken-over ones and the open ones one of whose Turns settled.
 */
async function agentAttemptsWithWork(
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
  specId: string,
) {
  const snapshot = await dependencies.workflow.store.read(specId);
  const runs = [
    ...(snapshot.specification ? [{ run: snapshot.specification.value.run }] : []),
    ...snapshot.runs.map((entry) => ({ run: entry.value.run, taskId: entry.value.taskId })),
  ];
  const found: {
    journal: AgentAttemptJournal;
    taskId?: string;
    state: 'taken-over' | 'open';
  }[] = [];
  for (const { run, taskId } of runs as { run: (typeof runs)[number]['run']; taskId?: string }[]) {
    for (const record of run.attempts) {
      const binding = agentAttemptBindingOf(record);
      if (
        binding === undefined ||
        (record.outcome !== undefined && record.outcome.kind !== 'taken-over')
      ) {
        continue;
      }

      const journal = await dependencies.journal.read(binding.attemptId);
      const state = journal ? attemptWorkState(record.outcome, journal) : undefined;
      if (journal !== undefined && state !== undefined) {
        found.push({ journal, ...(taskId !== undefined ? { taskId } : {}), state });
      }
    }
  }

  return found;
}

/**
 * The Git state of a Specification's checkout for the owner (ADR 0029): its branch, every
 * uncommitted file with its kind (SpecFlow's save, changed outside SpecFlow, an agent attempt's
 * work), the attempts whose work it is and which actions wait. Built from the Engine's own facts,
 * never duplicated: Git's status and the attribution of each dirty path to the Engine's uncommitted
 * writes (`engineAttributionFacts`, the rule Run with agent judges a baseline by), the finished
 * attempts' holds (`readAttemptCommitHolds`, the rule Confirm and Reject are refused by) and the
 * ledger. `git: 'off'` while the project has Git disabled. Lock-free and read-only.
 */
export async function readCheckoutGitFacts(
  engine: SpecFlowEngine,
  dependencies: CheckoutGitDependencies,
  specId: string,
): Promise<CheckoutGitFacts | { readonly git: 'off' }> {
  const policy = (await readProjectGitPolicy(engine.context)).policy;
  if (!policy.enabled) {
    return { git: 'off' };
  }

  const found = await resolveSpecificationForRead(engine, specId);
  if (found.status !== 'available') {
    throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The Specification source is unavailable.');
  }

  const { workspaceId, workspaceRoot } = found;
  // In the order the work moves: an agent records what it leaves before it lets go of the checkout,
  // and its commit ends before Git has nothing uncommitted. Whatever ended before one read is seen by
  // the next, so the answer never shows the files without who takes them.
  const agent = await (dependencies.agent ?? claimingAgentOf(engine))(workspaceId, specId);
  const [holdsRead, withWork] = await Promise.all([
    readAttemptCommitHolds(engine, workspaceId),
    agentAttemptsWithWork(dependencies, specId),
  ]);
  const operation = await unfinishedGitOperationOf(engine.context, {
    workspaceId,
    root: workspaceRoot,
  });
  const [facts, listing, { branch, head }] = await Promise.all([
    engineAttributionFacts(engine, workspaceId),
    listLedgerRecords(engine.context, { workspaceId }),
    checkedOut(engine, workspaceRoot, operation),
  ]);
  const records: readonly LedgerRecord[] = listing.records;
  const mine = records.filter(
    (record) => record.owner.kind === 'specification' && record.owner.id === specId,
  );
  const entries = scopeEntriesOf(mine);
  const ledger = new Map(entries.map((entry) => [entry.path, entry]));
  const others = new Set(
    records
      .filter((record) => !mine.includes(record))
      .flatMap((record) => record.entries.map((entry) => entry.path)),
  );
  const definitions = new Set(
    records
      .filter((record) => record.owner.kind === 'definitions')
      .flatMap((record) => record.entries.map((entry) => entry.path)),
  );
  const groups = groupsOf(entries);
  const checkoutHolds = holdsRead.readable ? holdsRead.holds : [];
  const holds = checkoutHolds.filter((hold) => hold.wait.subject.specId === specId);
  // What the attempts of the checkout's other Specifications hold: never committed from here.
  const othersHold = new Map(
    checkoutHolds
      .filter((hold) => hold.wait.subject.specId !== specId)
      .flatMap((hold) => hold.paths.map((path) => [path, hold.wait.reason] as const)),
  );
  const dirtyFacts = facts?.paths ?? [];
  const dirty = new Map(dirtyFacts.map((fact) => [fact.path, fact]));

  const manifest = found.specification.relativeManifestPath;
  const directory = manifest.slice(0, manifest.lastIndexOf('/'));

  // Whose attempt work a path is: a held attempt's first, then a taken-over or open attempt's.
  const attemptOf = new Map<string, string>();
  const attempts: CheckoutAttempt[] = [];
  for (const hold of holds) {
    const paths = hold.paths.filter((path) => dirty.has(path) || ledger.has(path));
    paths.forEach((path) => attemptOf.set(path, hold.wait.attemptId));
    attempts.push({
      attemptId: hold.wait.attemptId,
      step: hold.wait.step,
      attempt: hold.wait.attempt,
      ...(hold.wait.subject.taskId !== undefined ? { taskId: hold.wait.subject.taskId } : {}),
      state:
        hold.wait.reason === 'attempt-commit-failed'
          ? 'commit-failed'
          : hold.wait.reason === 'held-suspension'
            ? 'suspension-held'
            : 'commit-pending',
      paths,
    });
  }

  const ledgerEntries = mine.flatMap((record) => record.entries);
  for (const { journal, taskId, state } of withWork) {
    if (attempts.some((entry) => entry.attemptId === journal.operationId)) {
      continue;
    }

    const paths = attemptWorkPaths({
      journal,
      ledger: ledgerEntries,
      dirty,
      directory,
    }).filter((path) => !attemptOf.has(path));
    if (paths.length === 0) {
      continue;
    }

    paths.forEach((path) => attemptOf.set(path, journal.operationId));
    attempts.push({
      attemptId: journal.operationId,
      step: journal.step,
      attempt: journal.attempt,
      ...(taskId !== undefined ? { taskId } : {}),
      state,
      paths,
    });
  }

  const { journals } = await dependencies.journal.listActive();
  const decisions = decisionsToCommit(
    journals,
    specId,
    dirtyFacts.flatMap(({ engine = [] }) => engine),
  );
  // An agent waits for what the owner has to commit, never for what the queue does.
  const decided = decisionsToCommit(
    journals,
    specId,
    ledgerEntries.filter((entry) => dirty.has(entry.path)),
  );

  // A symbolic link is never a file the manual commit can prove (`readWorkingContent`).
  const links = new Set<string>();
  for (const fact of dirtyFacts) {
    if (await isSymbolicLink(join(workspaceRoot, ...fact.path.split('/')))) {
      links.add(fact.path);
    }
  }

  const attemptStates = new Map(attempts.map((entry) => [entry.attemptId, entry.state]));
  const files: CheckoutFile[] = dirtyFacts.map((fact) => {
    const attemptId = attemptOf.get(fact.path);
    const kind: CheckoutFileKind =
      attemptId !== undefined || othersHold.has(fact.path)
        ? 'attempt'
        : isEngineAttributed(fact)
          ? 'saved'
          : 'outside';
    const locked: CheckoutFile['locked'] =
      fact.area.kind === 'nested-repository'
        ? 'folder'
        : links.has(fact.path)
          ? 'symlink'
          : fact.oversize === true
            ? 'oversize'
            : othersHold.has(fact.path) || (others.has(fact.path) && !ledger.has(fact.path))
              ? 'other-owner'
              : attemptId !== undefined && attemptStates.get(attemptId) === 'commit-pending'
                ? 'attempt-commit-pending'
                : attemptId !== undefined && attemptStates.get(attemptId) === 'suspension-held'
                  ? 'held-suspension'
                  : documentLockOf(fact);
    const group = groups.get(fact.path);

    return {
      path: fact.path,
      status: letterOf(fact),
      kind,
      ...(attemptId !== undefined ? { attemptId } : {}),
      ...(group !== undefined ? { group } : {}),
      ...(locked !== undefined ? { locked } : {}),
    };
  });
  const incompleteCause =
    facts === undefined
      ? 'status-unreadable'
      : (facts.incompleteCause ?? (holdsRead.readable ? undefined : 'records-unreadable'));
  const siblings = await siblingSpecificationDirectories(
    workspaceRoot,
    workspaceId,
    await readWorkspaceRegistry(engine.context),
    specId,
  );
  // The agent the waits name, never one read later.
  const holder = agent
    ? 'agent'
    : (await isCheckoutInOperation(
          engine.context,
          resourcesForBranchUpdate({
            workspaceId,
            branch,
            occupants: [specId, ...siblings.map((sibling) => sibling.specId)],
          }),
        ))
      ? 'operation'
      : undefined;
  const waits = waitsOf({
    operation,
    agent,
    files,
    openAttempts: new Set(
      attempts.filter((entry) => entry.state === 'open').flatMap((entry) => entry.paths),
    ),
    decided: decided.length > 0,
    elsewhere: committedElsewhere(files, othersHold, definitions),
    directory,
    autoCommit: effectiveAutoCommit(policy, 'documents').auto,
    facts,
    holds: holdsRead,
    specId,
    check: {
      specificationDirectory: directory,
      acceptExecutionState: true,
      siblingDirectories: siblings.map((sibling) => sibling.directory),
      ...(holdsRead.readable ? { holds: holdsRead } : {}),
    },
  });
  const state: CheckoutGitFacts['state'] = {
    git: 'on',
    branch,
    ...(head !== undefined ? { head } : {}),
    ...(holder !== undefined ? { holder } : {}),
    ...(policy.integrationTargetBranch ? { base: policy.integrationTargetBranch } : {}),
    revision: keyedRevision(
      JSON.stringify([
        branch,
        files.map((file) => [file.path, file.kind, file.group ?? null, file.locked ?? null]),
        dirtyFacts.map((fact) => [fact.path, fact.sha256]),
        attempts.map((entry) => [entry.attemptId, entry.state]),
      ]),
    ),
    files,
    ...(incompleteCause !== undefined ? { incompleteCause } : {}),
    ...(operation ? { operation: { kind: operation.kind, startedBy: operation.startedBy } } : {}),
    attempts,
    ...(decisions.length > 0 ? { uncommittedDecisions: decisions } : {}),
    waits,
  };

  return { state, workspaceId, dirty, ledger, holds };
}

/**
 * The decisions among the `uncommitted` saves: a commit made anywhere, in a terminal too, ends one at
 * once, and the next try of its own commit then finds nothing left to do.
 */
function decisionsToCommit(
  journals: readonly AgentAttemptJournal[],
  specId: string,
  uncommitted: readonly { readonly operationIds: readonly string[] }[],
): readonly UncommittedDecision[] {
  const operations = new Set(uncommitted.flatMap(({ operationIds }) => operationIds));

  return answersToCommit(journals, specId)
    .filter(({ confirmation }) => operations.has(confirmation.answer.operationId))
    .map(({ step, attempt, subject, confirmation: { answer } }) => ({
      step,
      attempt,
      ...(subject.kind === 'task' ? { taskId: subject.taskId } : {}),
      decision: answer.decision,
      code: answer.reason!.code,
    }));
}

/** What the owner's commit leaves to SpecFlow's own commit of a saved document. */
function documentLockOf({
  engine,
}: DirtyPathFact): 'document-save-pending' | 'document-commit-failed' | undefined {
  const change = engine?.find((write) => write.latest)?.change;

  return change && (change === 'pending' ? 'document-save-pending' : 'document-commit-failed');
}

/** The agent of an unsettled execution claim on the checkout, by the claim alone. */
const claimingAgentOf =
  (engine: SpecFlowEngine) =>
  async (workspaceId: string): Promise<CheckoutAgent | undefined> => {
    const claim = await readExecutionClaimOn(engine.context, ['checkout-scoped:' + workspaceId]);

    return claim && (claim.phase === 'unknown' ? 'agent-outcome-unknown' : 'agent-working');
  };

/** The branch and its commit, from one Git process. A rebase detaches HEAD, so it names its branch. */
async function checkedOut(
  engine: SpecFlowEngine,
  root: string,
  operation: UnfinishedGitOperation | undefined,
): Promise<{ readonly branch: string; readonly head?: string }> {
  const read = await executeGit(root, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD']);
  const [head, ref = ''] = read.exitCode === 0 ? read.stdout.trim().split('\n') : [];
  const attached = /^refs\/heads\/(.+)$/u.exec(ref)?.[1];

  return {
    branch:
      operation?.branch ??
      attached ??
      // Before the first commit; it refuses a detached HEAD.
      (await openVersionControl(engine).commits.currentBranch(root)),
    ...(head ? { head } : {}),
  };
}

async function isSymbolicLink(absolute: string): Promise<boolean> {
  try {
    return (await lstat(absolute)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Which actions wait and why, judged by the very rules that admit them, never re-derived: an
 * unfinished Git operation first, whatever the files (`unfinishedGitOperationOf`); then an agent's
 * claim on the checkout, which refuses every start and commit, and Close; Run with agent by the
 * clean-baseline admission of an agent Turn (`assertCleanBaseline`) and the workflow write admission
 * of a waiting attempt commit (`specificationWaitOf`); Close by its clean-tree check
 * (`isAcceptedDirtyPath`: the Specification's own and its siblings' execution state are accepted, an
 * attempt's held path never; a save still in the queue is committed by Close before it looks);
 * Confirm and Reject by what refuses an answer, which an agent at work only delays. A rule that cannot judge (records unreadable)
 * waits. Files only the work of open attempts are named so (`attempt-open`): SpecFlow commits them
 * when the step ends, so they are no request to the owner, who still may commit them. What an applied
 * decision left uncommitted, because its commit failed, is one: the start of another agent refuses it.
 *
 * Display only: files a start cut short restored from secured work still read as waiting here, although
 * the next start accepts them. Telling them apart would need more Git calls on a page read.
 */
function waitsOf(input: {
  readonly operation: UnfinishedGitOperation | undefined;
  readonly agent: CheckoutAgent | undefined;
  readonly files: readonly CheckoutFile[];
  /** The uncommitted paths of open attempts. */
  readonly openAttempts: ReadonlySet<string>;
  /** A commit of the owner's decision was not made, and its files still wait for one of the owner. */
  readonly decided: boolean;
  /** What belongs to the checkout's other Specifications. */
  readonly elsewhere: CommittedElsewhere;
  /** The Specification's folder, checkout-relative. */
  readonly directory: string;
  /** SpecFlow commits its saves itself: a workflow write is refused where Git takes no commit. */
  readonly autoCommit: boolean;
  readonly facts: AttributionFacts | undefined;
  readonly holds: AttemptCommitHolds;
  readonly specId: string;
  readonly check: CleanTreeCheck;
}): CheckoutWaits {
  let attempt: 'attempt-commit-failed' | 'attempt-commit-pending' | undefined;
  let held: boolean;
  try {
    attempt = attemptCommitOf(input.holds, input.specId);
    // A held suspension in the checkout waits for the owner's decision (#328): no agent runs and
    // the checkout does not close; its own Confirm is what decides it.
    held = heldSuspensionsOf(input.holds).length > 0;
  } catch {
    attempt = 'attempt-commit-failed';
    held = true;
  }

  const { facts, files, elsewhere } = input;
  const operation = input.operation && GIT_OPERATION_IN_PROGRESS;
  const holding = operation ?? input.agent;
  const waiting = holding ?? attempt ?? (held ? 'held-suspension' : undefined);
  const documents = documentsHolding(files, input.directory);
  /**
   * Whose the files in the way are, by what is left in the way without some of them (`clears`); no
   * commit is asked for while the owner can make none here. What another Specification's owner has
   * to commit is named before the commit that is about to run.
   */
  const inTheWay = (clears: (paths: ReadonlySet<string>) => boolean): CheckoutWaitReason => {
    if (clears(input.openAttempts)) {
      return 'attempt-open';
    }

    if (documents !== undefined) {
      return documents;
    }

    const notHere = new Set([...input.openAttempts, ...elsewhere.pending, ...elsewhere.owner]);
    if (!clears(notHere)) {
      return 'uncommitted-files';
    }

    return clears(new Set([...input.openAttempts, ...elsewhere.pending]))
      ? 'attempt-commit-pending'
      : 'other-specification';
  };

  const runWithAgent =
    waiting ??
    (input.decided ? 'uncommitted-files' : undefined) ??
    (facts !== undefined && !isCleanBaseline(facts)
      ? inTheWay((paths) => isCleanBaseline(without(facts, paths)))
      : undefined);
  const saving = new Set(
    files.filter((file) => file.locked === 'document-save-pending').map((file) => file.path),
  );
  const unaccepted = (facts?.paths ?? []).filter(
    (fact) => !saving.has(fact.path) && !isAcceptedDirtyPath(fact.path, input.check),
  );
  const close =
    waiting ??
    (facts === undefined || facts.incomplete || unaccepted.length > 0
      ? inTheWay(
          (paths) => unaccepted.length > 0 && unaccepted.every((fact) => paths.has(fact.path)),
        )
      : undefined);
  const commit =
    holding ??
    (attempt === 'attempt-commit-pending' ? attempt : undefined) ??
    documents ??
    nothingToCommit(files, elsewhere, held);
  const confirm = (input.autoCommit ? operation : undefined) ?? attempt;

  return {
    ...(runWithAgent ? { runWithAgent } : {}),
    ...(commit ? { commit } : {}),
    ...(confirm ? { confirm } : {}),
    ...(close ? { close } : {}),
  };
}

/** Whether the admission of an agent Turn accepts the checkout as its baseline. */
function isCleanBaseline(facts: AttributionFacts): boolean {
  try {
    assertCleanBaseline(facts);

    return true;
  } catch (error) {
    if (!(error instanceof AttributionRefusalError)) {
      throw error;
    }

    return false;
  }
}

const without = (facts: AttributionFacts, paths: ReadonlySet<string>): AttributionFacts => ({
  ...facts,
  paths: facts.paths.filter((fact) => !paths.has(fact.path)),
});

/** The files another Specification of the checkout commits: by its attempt's own commit, or its owner. */
interface CommittedElsewhere {
  /** Its attempt's commit is about to run. */
  readonly pending: ReadonlySet<string>;
  /** The owner commits them, or retries their commit, there. */
  readonly owner: ReadonlySet<string>;
}

function committedElsewhere(
  files: readonly CheckoutFile[],
  othersHold: ReadonlyMap<string, AttemptCommitPathHold['wait']['reason']>,
  definitions: ReadonlySet<string>,
): CommittedElsewhere {
  // The Specification's own failed document commit is named before (`documentsHolding`).
  const paths = files
    .filter(
      ({ locked, path }) =>
        (locked === 'other-owner' && (othersHold.has(path) || !definitions.has(path))) ||
        locked === 'document-commit-failed',
    )
    .map(({ path }) => path);
  const isPending = (path: string) => othersHold.get(path) === 'attempt-commit-pending';

  return {
    pending: new Set(paths.filter(isPending)),
    owner: new Set(paths.filter((path) => !isPending(path))),
  };
}

/** Why the owner can choose no file, when every one waits for SpecFlow, a decision or elsewhere. */
function nothingToCommit(
  files: readonly CheckoutFile[],
  { pending, owner }: CommittedElsewhere,
  held: boolean,
): CheckoutWaitReason | undefined {
  const waits = files.every(
    ({ locked, path }) =>
      locked === 'held-suspension' ||
      locked === 'document-save-pending' ||
      pending.has(path) ||
      owner.has(path),
  );
  if (files.length === 0 || !waits) {
    return undefined;
  }

  return held
    ? 'held-suspension'
    : owner.size > 0
      ? 'other-specification'
      : 'attempt-commit-pending';
}

/** The attempt commit that holds the Specification's workflow; a failed one, which needs the owner, first. */
function attemptCommitOf(
  holds: AttemptCommitHolds,
  specId: string,
): 'attempt-commit-failed' | 'attempt-commit-pending' | undefined {
  // The admission's own answer decides whether one waits (and whether the holds can be read).
  if (specificationWaitOf(holds, specId) === undefined) {
    return undefined;
  }

  return holds.readable &&
    holds.holds.some(
      ({ wait }) => wait.subject.specId === specId && wait.reason === 'attempt-commit-failed',
    )
    ? 'attempt-commit-failed'
    : 'attempt-commit-pending';
}

/**
 * What SpecFlow's own document commits leave the owner to commit: nothing after one of the
 * Specification's failed (the owner's commit waits until it is retried or abandoned), nor while
 * every uncommitted file is still in the queue.
 */
function documentsHolding(
  files: readonly CheckoutFile[],
  directory: string,
): 'document-commit-failed' | 'document-save-pending' | undefined {
  if (
    files.some(
      ({ locked, path }) => locked === 'document-commit-failed' && path.startsWith(directory + '/'),
    )
  ) {
    return 'document-commit-failed';
  }

  return files.length > 0 && files.every(({ locked }) => locked === 'document-save-pending')
    ? 'document-save-pending'
    : undefined;
}

/**
 * {@link readCheckoutGitFacts}, as the owner sees it. A read request: the Specification lookups
 * verify the checkout from disk, and the only Git processes are the facts' own (status, branch).
 */
export async function readCheckoutGitState(
  engine: SpecFlowEngine,
  dependencies: CheckoutGitDependencies,
  specId: string,
): Promise<CheckoutGitState> {
  const facts = await runReadRequest(() => readCheckoutGitFacts(engine, dependencies, specId));

  return 'git' in facts ? facts : facts.state;
}

/**
 * A digest of the commit and the uncommitted paths of the Specification's checkout, to tell without a
 * full reading whether they changed. One Git process; `undefined` when it cannot be read.
 */
export async function readCheckoutChangesDigest(
  engine: SpecFlowEngine,
  specId: string,
): Promise<string | undefined> {
  const found = await resolveSpecificationForRead(engine, specId);
  if (found.status !== 'available') {
    return undefined;
  }

  const status = await executeGit(
    found.workspaceRoot,
    ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );

  return status.exitCode === 0 ? sha256Hex(status.stdout) : undefined;
}
