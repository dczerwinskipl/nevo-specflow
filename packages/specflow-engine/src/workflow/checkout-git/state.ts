import type { SpecFlowEngine } from '../../application';
import { sha256Hex } from '../../hash';
import { resourcesForBranchUpdate } from '../../specs/branch-update/model';
import { unfinishedGitOperationOf } from '../../specs/coordination/git-operation';
import { readCheckoutHolder } from '../../specs/coordination/resources';
import {
  GIT_OPERATION_IN_PROGRESS,
  type UnfinishedGitOperation,
} from '../../version-control/git/unfinished-operation';
import { resolveSpecificationForRead } from '../../specs/discovery';
import { type LedgerRecord } from '../../specs/durable/ledger/model';
import { listLedgerRecords } from '../../specs/durable';
import { closureOf, scopeEntriesOf, type ScopeEntry } from '../../specs/manual-commit';
import type { AttemptCommitPathHold } from '../../specs/uncommitted/attempts';
import { openVersionControl } from '../../version-control';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { effectiveAutoCommit } from '../../version-control/worktrees/policy';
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
  type DirtyPathFact,
} from '../agent/boundary/attribution';
import { heldSuspensionsOf, specificationWaitOf } from '../attempt-commit-admission';
import { engineAttributionFacts } from '../agent/boundary/engine-facts';
import type { AgentAttemptDependencies } from '../agent/dependencies';
import { readAttemptCommitHolds } from '../agent/finalize/attempt-commit/holds';
import type { AgentAttemptJournal } from '../agent/journal/model';
import { agentAttemptBindingOf } from '../state/model';
import { attemptWorkPaths, attemptWorkState } from './attempt-work';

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
 *   (`attemptWorkPaths`); a Task's documents and content are.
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
   * or the definitions' saved file), `oversize` (too large to verify), `folder` (a nested
   * repository), `attempt-commit-pending` (the attempt's own commit is about to run).
   */
  readonly locked?: 'other-owner' | 'oversize' | 'folder' | 'symlink' | 'attempt-commit-pending';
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

/**
 * Why an action waits, the first that applies: an unfinished Git operation
 * (`unfinishedGitOperationOf`); an agent attempt's commit that failed or has not run; a suspension
 * that waits for the owner; uncommitted files the action does not accept.
 */
export type CheckoutWaitReason =
  typeof GIT_OPERATION_IN_PROGRESS | 'attempt-commit' | 'held-suspension' | 'uncommitted-files';

/** Which actions wait now, each with its reason; an action without one does not wait. */
export interface CheckoutWaits {
  /**
   * An agent that can write is not started: the Git operation, a waiting attempt commit, a held
   * suspension, or the clean-baseline admission of an agent Turn refuses it.
   */
  readonly runWithAgent?: CheckoutWaitReason;
  /**
   * Git refuses every commit here, Commit & switch and Commit & suspend included. What keeps single
   * files out of a commit is said by them (`locked`) and by `incomplete`.
   */
  readonly commit?: CheckoutWaitReason;
  /**
   * The workflow admission refuses a write: the Git operation while SpecFlow commits it (with
   * automatic commits off Confirm saves, and only its commit waits), or a waiting attempt commit.
   */
  readonly confirm?: CheckoutWaitReason;
  /** Close's preflight refuses the Git operation or a dirty path (not its own execution state). */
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
       * `holder` are not in it, so neither makes a commit stale.
       */
      readonly revision: string;
      readonly files: readonly CheckoutFile[];
      /** More files are uncommitted than SpecFlow can tell apart: nothing can be committed here. */
      readonly incomplete: boolean;
      /** A Git operation in the checkout is unfinished: Git refuses every commit here. */
      readonly operation?: Pick<UnfinishedGitOperation, 'kind' | 'startedBy'>;
      readonly attempts: readonly CheckoutAttempt[];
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
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
  specId: string,
): Promise<CheckoutGitFacts | { readonly git: 'off' }> {
  const policy = (await readProjectGitPolicy(engine.context)).policy;
  if (!policy.enabled) {
    return { git: 'off' };
  }

  const found = await resolveSpecificationForRead(engine, specId);
  if (found.status !== 'available') {
    throw new Error('The Specification source is unavailable.');
  }

  const { workspaceId, workspaceRoot } = found;
  const operation = await unfinishedGitOperationOf(engine.context, {
    workspaceId,
    root: workspaceRoot,
  });
  const [facts, holdsRead, listing, { branch, head }, withWork] = await Promise.all([
    engineAttributionFacts(engine, workspaceId),
    readAttemptCommitHolds(engine, workspaceId),
    listLedgerRecords(engine.context, { workspaceId }),
    checkedOut(engine, workspaceRoot, operation),
    agentAttemptsWithWork(dependencies, specId),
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
  const groups = groupsOf(entries);
  const holds = holdsRead.readable
    ? holdsRead.holds.filter((hold) => hold.wait.subject.specId === specId)
    : [];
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

  // A symbolic link is never a file the manual commit can prove (`readWorkingContent`).
  const links = new Set<string>();
  for (const fact of dirtyFacts) {
    if (await isSymbolicLink(join(workspaceRoot, ...fact.path.split('/')))) {
      links.add(fact.path);
    }
  }

  const pendingAttempts = new Set(
    attempts.filter((entry) => entry.state === 'commit-pending').map((entry) => entry.attemptId),
  );
  const files: CheckoutFile[] = dirtyFacts.map((fact) => {
    const attemptId = attemptOf.get(fact.path);
    const kind: CheckoutFileKind =
      attemptId !== undefined ? 'attempt' : isEngineAttributed(fact) ? 'saved' : 'outside';
    const locked: CheckoutFile['locked'] =
      fact.area.kind === 'nested-repository'
        ? 'folder'
        : links.has(fact.path)
          ? 'symlink'
          : fact.oversize === true
            ? 'oversize'
            : others.has(fact.path) && !ledger.has(fact.path)
              ? 'other-owner'
              : attemptId !== undefined && pendingAttempts.has(attemptId)
                ? 'attempt-commit-pending'
                : undefined;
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
  const incomplete = facts === undefined || facts.incomplete || !holdsRead.readable;
  const siblings = await siblingSpecificationDirectories(
    workspaceRoot,
    workspaceId,
    await readWorkspaceRegistry(engine.context),
    specId,
  );
  const holder = await readCheckoutHolder(
    engine.context,
    resourcesForBranchUpdate({
      workspaceId,
      branch,
      occupants: [specId, ...siblings.map((sibling) => sibling.specId)],
    }),
  );
  const waits = waitsOf({
    operation,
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
    revision: sha256Hex(
      JSON.stringify([
        branch,
        files.map((file) => [file.path, file.kind, file.group ?? null, file.locked ?? null]),
        dirtyFacts.map((fact) => [fact.path, fact.sha256]),
        attempts.map((entry) => [entry.attemptId, entry.state]),
      ]),
    ),
    files,
    incomplete,
    ...(operation ? { operation: { kind: operation.kind, startedBy: operation.startedBy } } : {}),
    attempts,
    waits,
  };

  return { state, workspaceId, dirty, ledger, holds };
}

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
 * unfinished Git operation first, whatever the files (`unfinishedGitOperationOf`); Run with agent by the
 * clean-baseline admission of an agent Turn (`assertCleanBaseline`) and the workflow write admission
 * of a waiting attempt commit (`specificationWaitOf`); Close by its clean-tree check
 * (`isAcceptedDirtyPath`: the Specification's own and its siblings' execution state are accepted, an
 * attempt's held path never); Confirm and Reject by the workflow write admission. A rule that cannot
 * judge (records unreadable) waits.
 *
 * Display only: files a start cut short restored from secured work still read as waiting here, although
 * the next start accepts them. Telling them apart would need more Git calls on a page read.
 */
function waitsOf(input: {
  readonly operation: UnfinishedGitOperation | undefined;
  /** SpecFlow commits its saves itself: a workflow write is refused where Git takes no commit. */
  readonly autoCommit: boolean;
  readonly facts: AttributionFacts | undefined;
  readonly holds: AttemptCommitHolds;
  readonly specId: string;
  readonly check: CleanTreeCheck;
}): CheckoutWaits {
  let attemptWaits: boolean;
  let held: boolean;
  try {
    attemptWaits = specificationWaitOf(input.holds, input.specId) !== undefined;
    // A held suspension in the checkout waits for the owner's decision (#328): no agent runs and
    // the checkout does not close; its own Confirm is what decides it.
    held = heldSuspensionsOf(input.holds).length > 0;
  } catch {
    attemptWaits = true;
    held = true;
  }

  let baselineRefused = false;
  if (input.facts !== undefined) {
    try {
      assertCleanBaseline(input.facts);
    } catch (error) {
      if (!(error instanceof AttributionRefusalError)) {
        throw error;
      }

      baselineRefused = true;
    }
  }

  const unaccepted =
    input.facts === undefined ||
    input.facts.incomplete ||
    input.facts.paths.some((fact) => !isAcceptedDirtyPath(fact.path, input.check));

  const operation = input.operation && GIT_OPERATION_IN_PROGRESS;
  const attempts = attemptWaits ? 'attempt-commit' : held ? 'held-suspension' : undefined;
  const runWithAgent =
    operation ?? attempts ?? (baselineRefused ? ('uncommitted-files' as const) : undefined);
  const close = operation ?? attempts ?? (unaccepted ? ('uncommitted-files' as const) : undefined);
  const confirm =
    (input.autoCommit ? operation : undefined) ??
    (attemptWaits ? ('attempt-commit' as const) : undefined);

  return {
    ...(runWithAgent ? { runWithAgent } : {}),
    ...(operation ? { commit: operation } : {}),
    ...(confirm ? { confirm } : {}),
    ...(close ? { close } : {}),
  };
}

/**
 * {@link readCheckoutGitFacts}, as the owner sees it. A read request: the Specification lookups
 * verify the checkout from disk, and the only Git processes are the facts' own (status, branch).
 */
export async function readCheckoutGitState(
  engine: SpecFlowEngine,
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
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
