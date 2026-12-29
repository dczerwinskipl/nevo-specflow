import { randomUUID } from 'node:crypto';

import type { SpecFlowEngine } from '../../application';
import { TASK_INDEX_FILE, TASKS_FOLDER } from '../../tasks/resource/model';
import { openVersionControl } from '../../version-control';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { effectiveAutoCommit } from '../../version-control/worktrees/policy';
import { resolveSpecification } from '../discovery';
import { listLedgerRecords, readLedgerRecord } from '../durable';
import { pruneUncommitted } from '../uncommitted';
import { NO_ATTEMPT_COMMIT_HOLDS } from '../uncommitted/attempts';
import { DocumentError } from '../document-rules/errors';
import { runRecordOfEntry } from '../execution-paths';
import {
  editedSince,
  operationsRevisionOf,
  readWorkingContents,
  scopeEntriesOf,
  type ScopeEntry,
} from '../manual-commit';
import { isAnotherCommitRunning, waitWhileRefused } from '../manual-commit/wait';
import { containerDirectory } from './changes/plan/container';
import {
  closedOver,
  leftDecisionOperationsOf,
  orphanNoteOperationsOf,
  planOwnerCommit,
  withAgentWork,
  withShared,
  type HeldExecutionState,
} from './execution-state-commit-plan';
import { foldRunRecords } from './execution-state-run-records';
import { manualCommit, type ManualCommitCommandOptions } from './manual-commit';
import { workflowCommitMessage } from './queue/commit-summary';

export type { HeldExecutionState } from './execution-state-commit-plan';

/** What committing a Specification's execution state did. */
export type ExecutionStateCommitOutcome =
  | {
      readonly kind: 'committed';
      readonly sha?: string;
      readonly paths: readonly string[];
      readonly held?: HeldExecutionState;
    }
  /**
   * The ledger holds no execution state of the Specification (or every path already equals HEAD), or
   * all of it is `held`.
   */
  | { readonly kind: 'nothing-to-commit'; readonly held?: HeldExecutionState }
  /**
   * The triggering change names no operation (a replayed finish whose change was published before):
   * nothing is committed, and nothing is swept in its name.
   */
  | { readonly kind: 'no-operation' }
  /**
   * Git is disabled, auto-commit is on (the queue commits the workflow state by itself), or an agent
   * works in the checkout (`commitLeftDecisions` commits it after its Turn).
   */
  | {
      readonly kind: 'not-applicable';
      readonly reason: 'git-disabled' | 'auto-commit-on' | 'agent-working';
    };

/** What the commit of the execution state says: `phrase` in its subject, `details` in its body. */
export interface ExecutionStateCommitChange {
  /** What happened, for example `finish "Design the solution"`. */
  readonly phrase: string;
  /** Body lines, for example the step id and attempt. */
  readonly details?: readonly string[];
  /**
   * The operations the commit is for: the store changes the triggering operation applied (or, before
   * an agent's start, the owner's operations on the subject's run record). Their ledger entries seed
   * the commit; none: nothing is committed (`no-operation`).
   */
  readonly operationIds: readonly string[];
  /**
   * The workflow subject the change is of: its run record is one of the change's own paths even
   * though the Specification run record is a shared file (`planOwnerCommit`).
   */
  readonly subject: { readonly taskId?: string | undefined };
  /** An agent works in the checkout: nothing is committed now (`agent-working`). */
  readonly agentWorking?: true;
  /** Also with automatic commits on: what the queue never commits (`commitLeftDecisions`). */
  readonly leftUncommitted?: true;
}

/** How often a commit planned on a ledger that changed before its admission is planned again. */
const PLAN_ATTEMPTS = 3;

const messageText = (message: { subject: string; body: string }): string =>
  message.body.length > 0 ? `${message.subject}\n\n${message.body}` : message.subject;

/**
 * Commits what the triggering change's own operations (`change.operationIds`) left uncommitted, as
 * `spec(workflow): <phrase> in <slug>` (never cut, see `workflowCommitMessage`), when auto-commit is
 * off for the documents: the "Next" post action of a manual step (owner decision 2026-11-12) and of
 * an owner's change (#259). It is a manual commit (ADR 0018) of the `specification` scope limited to
 * the ledger entries those operations wrote, closed under shared operation ids over every entry of
 * the Specification, documents included (an operation is never split; `planOwnerCommit`). Another
 * subject's records, another operation's documents and nothing outside the ledger are ever taken.
 * No operation ids: nothing is committed (`no-operation`), and nothing is swept in its name. Runs
 * outside the project control lock. When closure cannot be proven (an entry forgot its oldest
 * operation ids) it commits nothing and refuses `closure-unprovable`.
 *
 * The shared files (`tasks/index.yaml`, `.execution/specification.yaml`) join no operations
 * (`closureOf` `unlinked`): every Task create, edit or removal and every run rewrites them
 * whole, so they would tie the operations of all subjects into one. One goes only when an operation
 * of this commit wrote it and it holds no change of another uncommitted operation that this commit
 * does not take (`foreignSharedOf`); otherwise it is held (`held.shared`), and the Tasks this commit
 * creates or removes are held with the index (HEAD keeps the old index and exactly the Tasks it
 * lists).
 *
 * A run is one unit of the plan, its state file with its history entries (`foldRunRecords`): the
 * commit takes or holds all of its uncommitted files. An owner's decision about a finding is a unit of
 * its own while no other history entry of its run is uncommitted (ADR 0040), so it is committed while an
 * agent's attempt of the run is open.
 *
 * A path edited since the Engine wrote it (an agent or a person writing `tasks/<id>/task.md`
 * directly, for example) would refuse the whole manual commit, and keep refusing every later one.
 * So it is left out before the commit, with every path of its operations (`held`: the files of that
 * Task, not those of the other Tasks), and the rest is committed. The index goes with the rest unless
 * it would register a held Task that HEAD does not have, or drop one HEAD still has; then it is held
 * too, and the next commit after the held Task is released takes it. Other refusals are the manual
 * commit's (`MANUAL_COMMIT_CONFLICT` still, when a path is edited between this check and the commit).
 *
 * An entry an agent attempt's Turn wrote whose attempt commit still takes it (its durable authors
 * name one of the `executions` of the attempt commit holds of the Specification's own checkout,
 * `SpecFlowEngine.attemptCommitHolds`: the Task drafts and execution state of an attempt in progress
 * or waiting for its commit) is never taken, nor anything that travels with it: it belongs to that
 * attempt's own commit alone (D15), so this owner's commit can never split the agent's work. An
 * owner's change tied to it is reported `held` with `attempt`, so the commit is never reported done
 * while it stays behind. An entry of an attempt that ended without its own commit (the owner took it
 * over, or returned it) goes when this commit's operations reach it, and its agent notes go with
 * every owner's commit (`orphanNoteOperationsOf`, ADR 0031). Without readable holds (an
 * attempt journal or the ledger cannot be read) what agents wrote of this commit is held
 * `unattributable`. The caller reports neither as done.
 */
export async function commitExecutionState(
  engine: SpecFlowEngine,
  specId: string,
  change: ExecutionStateCommitChange,
  options: ManualCommitCommandOptions = {},
): Promise<ExecutionStateCommitOutcome> {
  const { policy } = await readProjectGitPolicy(engine.context);
  if (!policy.enabled) {
    return { kind: 'not-applicable', reason: 'git-disabled' };
  }

  if (change.agentWorking) {
    return { kind: 'not-applicable', reason: 'agent-working' };
  }

  if (effectiveAutoCommit(policy, 'documents').auto && change.leftUncommitted !== true) {
    return { kind: 'not-applicable', reason: 'auto-commit-on' };
  }

  if (change.operationIds.length === 0) {
    return { kind: 'no-operation' };
  }

  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    return { kind: 'nothing-to-commit' };
  }

  // The holds of the Specification's own checkout, which need not be the one the Engine opened.
  const holds = (await engine.attemptCommitHolds?.(found.workspaceId)) ?? NO_ATTEMPT_COMMIT_HOLDS;
  const pending = holds.readable ? holds.executions : undefined;
  const directory = containerDirectory(found.specification.slug, { kind: 'specification' });
  const index = `${directory}/${TASKS_FOLDER}/${TASK_INDEX_FILE}`;
  const commits = openVersionControl(engine).commits;
  const plan = async () => {
    const record = await readLedgerRecord(engine.context, found.workspaceId, {
      kind: 'specification',
      id: specId,
    });
    const { entries: ledger, expand } = foldRunRecords(record?.entries ?? [], directory);
    const files = scopeEntriesOf(record === undefined ? [] : [record]);
    const entries = scopeEntriesOf(record === undefined ? [] : [{ ...record, entries: ledger }]);
    const { closure, authored, shared, admitted, inseparable } = planOwnerCommit({
      entries: ledger,
      directory,
      // The agent notes ended attempts left (ADR 0031) and the finding decisions whose own commit did
      // not run (ADR 0040) travel with any owner's commit.
      operationIds: [
        ...new Set([
          ...change.operationIds,
          ...orphanNoteOperationsOf(ledger, directory, pending),
          ...leftDecisionOperationsOf(ledger, directory),
        ]),
      ],
      subject: change.subject,
      pending,
    });
    // What an agent attempt's commit still takes (D15) is the agent's work, never this owner's
    // commit's: it is left out with everything that travels with it, and the owner's change tied to
    // it waits for that commit (`attempt`).
    const agents = closure.filter((path) => authored.has(path));
    const flags = {
      ...(agents.length > 0 ? { attempt: true as const } : {}),
      ...(pending === undefined && agents.length > 0 ? { unattributable: true as const } : {}),
    };
    // An earlier operation that cannot be separated from this change: nothing of it is committed
    // under this change's name.
    if (inseparable.length > 0) {
      return {
        ledger,
        files,
        entries,
        expand,
        closure,
        shared,
        admitted,
        held: { edited: [], paths: closure, inseparable, ...flags } as HeldExecutionState,
      };
    }

    const edited = await heldOf(
      found.workspaceRoot,
      { files, entries, expand, directory },
      closure,
      shared,
    );
    const withAgents =
      agents.length > 0
        ? withAgentWork(edited, closedOver(entries, agents, shared), closure)
        : edited;

    return {
      ledger,
      files,
      entries,
      expand,
      closure,
      shared,
      admitted,
      // Execution state agents wrote while the journals cannot all be read: whose it is is unknown.
      held:
        pending === undefined && agents.length > 0
          ? {
              edited: withAgents?.edited ?? [],
              paths: [...new Set([...(withAgents?.paths ?? []), ...agents])].sort(),
              unattributable: true as const,
            }
          : withAgents,
    };
  };

  const commitPlanned = async (): Promise<ExecutionStateCommitOutcome> => {
    const planWhole = async () => {
      const planned = await plan();
      const { ledger, admitted, entries, closure, shared } = planned;

      return {
        ...planned,
        heldRecords: await withShared(
          planned.held,
          { ledger, admitted, entries, closure, index, directory, unlinked: shared },
          (paths) => commits.pathFacts(found.workspaceRoot, paths),
        ),
      };
    };

    let planned = await planWhole();
    if (planned.heldRecords) {
      // What a person already committed with Git holds nothing any more: the prune drops the entries
      // HEAD holds (the sweep would, later), and only what is still uncommitted is held.
      await pruneUncommitted(engine, { workspaceId: found.workspaceId });
      planned = await planWhole();
    }

    const { files, expand, closure, shared, heldRecords } = planned;
    const held = heldRecords && {
      ...heldRecords,
      paths: expand(heldRecords.paths),
      ...(heldRecords.inseparable ? { inseparable: expand(heldRecords.inseparable) } : {}),
    };
    const paths = expand(closure.filter((path) => !(heldRecords?.paths.includes(path) ?? false)));
    if (paths.length === 0) {
      return { kind: 'nothing-to-commit', ...(held ? { held } : {}) };
    }

    const result = await manualCommit(
      engine,
      {
        operationId: randomUUID(),
        scope: 'specification',
        specId,
        message: messageText(
          workflowCommitMessage(change.phrase, found.specification.slug, change.details),
        ),
        paths,
        unlinkedPaths: expand([...shared]),
        // The plan holds for exactly these operations: one that lands before the admission (on a
        // shared file, even with the same content) refuses it, and the commit is planned again.
        operationsRevision: operationsRevisionOf(files),
      },
      options,
    );
    if (result.paths.length === 0) {
      return { kind: 'nothing-to-commit', ...(held ? { held } : {}) };
    }

    return {
      kind: 'committed',
      ...(result.commit.sha !== undefined ? { sha: result.commit.sha } : {}),
      paths: result.paths,
      ...(held ? { held } : {}),
    };
  };

  for (let attempt = 1; ; attempt += 1) {
    try {
      // Planned again after each wait: the other commit may be the one that took a shared file.
      return await waitWhileRefused(commitPlanned, isAnotherCommitRunning);
    } catch (error) {
      if (attempt >= PLAN_ATTEMPTS || !isOperationsChanged(error)) {
        throw error;
      }
    }
  }
}

/**
 * Commits the owner's decisions recorded in the checkout `workspaceId` while an agent worked there
 * (ADR 0034), by itself and whatever the commit policy: after that Turn's own commit. One that is not
 * made here waits for the end of the next Turn in this checkout. With automatic commits off the owner's
 * next commit takes it too, the one before an agent's start included (`leftDecisionOperationsOf`); with
 * them on there is no such commit, and the queue never takes it. It holds nobody up meanwhile.
 */
export async function commitLeftDecisions(
  engine: SpecFlowEngine,
  workspaceId: string,
): Promise<void> {
  const { records } = await listLedgerRecords(engine.context, { workspaceId });
  for (const { owner, entries } of records) {
    if (owner.kind !== 'specification' || entries.length === 0) {
      continue;
    }

    const found = await resolveSpecification(engine, owner.id);
    if (found.status !== 'available' || found.workspaceId !== workspaceId) {
      continue;
    }

    const directory = containerDirectory(found.specification.slug, { kind: 'specification' });
    const operationIds = leftDecisionOperationsOf(
      foldRunRecords(entries, directory).entries,
      directory,
    );
    if (operationIds.length > 0) {
      await commitExecutionState(engine, owner.id, {
        phrase: 'record what the owner decided while an agent worked',
        operationIds,
        subject: {},
        leftUncommitted: true,
      });
    }
  }
}

/** The manual commit's refusal of a plan whose operations changed before its admission. */
function isOperationsChanged(error: unknown): boolean {
  return error instanceof DocumentError && error.details?.cause === 'operations-changed';
}

/** The files of `closure` edited since their post-image, and everything that travels with them. */
async function heldOf(
  root: string,
  {
    files,
    entries,
    expand,
    directory,
  }: {
    /** The ledger entries as they are. */
    readonly files: readonly ScopeEntry[];
    /** The same with one entry per run. */
    readonly entries: readonly ScopeEntry[];
    readonly expand: (paths: readonly string[]) => string[];
    readonly directory: string;
  },
  closure: readonly string[],
  unlinked: ReadonlySet<string>,
): Promise<HeldExecutionState | undefined> {
  if (closure.length === 0) {
    return undefined;
  }

  const working = await readWorkingContents(root, expand(closure));
  // The manual commit's own rule (admission step 8), judged here so the rest can still be committed.
  const edited = editedSince(
    files.filter((entry) => working.has(entry.path)),
    working,
  );
  if (edited.length === 0) {
    return undefined;
  }

  // A decision about a finding that stands alone is an entry of its own, not its run's.
  const planned = new Set(entries.map(({ path }) => path));
  const records = edited.map((path) =>
    planned.has(path) ? path : (runRecordOfEntry(directory, path) ?? path),
  );
  const travelling = new Set(closedOver(entries, records, unlinked));

  return { edited, paths: closure.filter((path) => travelling.has(path)) };
}
