/**
 * What an automatic owner commit of workflow state may take (#259), decided from the ledger alone:
 * the paths of its own operations, closed under shared operation ids, and the shared files only
 * when they hold nothing of another uncommitted operation, and what is held back with them. Pure:
 * the Task index's HEAD consistency reads Git through the `pathFacts` it is given; the edited paths
 * (the working tree) are `commitExecutionState`'s. The functions that plan a commit work with one
 * entry per run (`foldRunRecords`): a run's history entries go wherever its state file goes.
 */
import { TASK_INDEX_FILE, TASK_MANIFEST_FILE, TASKS_FOLDER } from '../../tasks/resource/model';
import type { DocumentPathFacts } from '../../version-control/commits/document-change';
import { DocumentError } from '../document-rules/errors';
import { ledgerAuthorsOf, type LedgerEntry } from '../durable/ledger/model';
import {
  EXECUTION_DIRECTORY,
  EXECUTION_SPECIFICATION_FILE,
  isAgentNotePathOf,
  isFindingDecisionPath,
  runRecordPath,
} from '../execution-paths';
import { closureOf, closureUnprovableError, type ClosureEntry } from '../manual-commit';
import { foldRunRecords } from './execution-state-run-records';

/**
 * The files every operation of a kind rewrites whole, which would tie the operations of all Tasks
 * into one: the Task index and the Specification run record. They join no operations
 * ({@link closureOf} `unlinked`) and go only by {@link foreignSharedOf}.
 */
export function sharedStateFiles(directory: string): readonly string[] {
  return [
    `${directory}/${TASKS_FOLDER}/${TASK_INDEX_FILE}`,
    `${directory}/${EXECUTION_DIRECTORY}/${EXECUTION_SPECIFICATION_FILE}`,
  ];
}

export interface OwnerCommitPlanInput {
  /** The Specification's ledger entries, documents included, one per run (`foldRunRecords`). */
  readonly entries: readonly LedgerEntry[];
  /** The Specification directory, checkout-relative. */
  readonly directory: string;
  /** The operations the commit is for (the seed): the triggering change's store operations. */
  readonly operationIds: readonly string[];
  /**
   * The workflow subject the commit is for: its run record (`.execution/specification.yaml` for the
   * Specification run, `.execution/tasks/<id>.yaml` for a Task) is one of its own paths even when it
   * is a shared file.
   */
  readonly subject: { readonly taskId?: string | undefined };
  /**
   * The agent executions an attempt commit still takes (D15); `undefined` when the attempt journals
   * cannot all be read.
   */
  readonly pending: ReadonlySet<string> | undefined;
}

export interface OwnerCommitPlan {
  /**
   * The seed's paths closed under shared operation ids (shared files joining none), plus the shared
   * files a seed operation wrote. Sorted. Before any hold.
   */
  readonly closure: readonly string[];
  /** Entries an agent attempt whose commit still takes them wrote (all agents' when `pending` is unknown). */
  readonly authored: ReadonlySet<string>;
  /** {@link sharedStateFiles}. */
  readonly shared: ReadonlySet<string>;
  /**
   * The operations whose change the commit may carry: the trigger's, and an earlier uncommitted
   * operation that wrote only paths of the trigger's own (it adds no path). `foreignSharedOf` holds a
   * shared file with any other operation on it.
   */
  readonly admitted: ReadonlySet<string>;
  /**
   * The paths of earlier uncommitted operations the closure reaches that wrote more than the
   * trigger's own paths (another document, another Task's state): their change cannot be separated
   * from this one, so the commit takes nothing of the closure (it holds it all). Empty when none.
   */
  readonly inseparable: readonly string[];
}

/**
 * The closure of the operations `operationIds` wrote. An operation is never split: every path that
 * shares an operation id with a selected one goes too, documents included (the analysis covers every
 * entry of the Specification). A shared file goes only when a seed operation wrote it. Refuses
 * `closure-unprovable` when an entry forgot older operation ids (nothing is then provably apart).
 * No operation ids: nothing.
 *
 * An earlier uncommitted operation the closure reaches travels with the commit only when every path
 * it wrote is one of the trigger's own paths (its non-shared paths, and the subject's run record):
 * an owner's Take over of Task T before the owner's Finish of T, for example. One that wrote any
 * other path (a document, another Task's state) is not the trigger's change and cannot be separated
 * from it: `inseparable` names those paths, and the commit holds the whole closure instead of
 * committing that operation under the trigger's name.
 */
export function planOwnerCommit(input: OwnerCommitPlanInput): OwnerCommitPlan {
  const { entries, directory, pending } = input;
  const shared = new Set(sharedStateFiles(directory));
  const operations = new Set(input.operationIds);
  const authoredEntries = entries.filter((entry) => {
    const { executions } = ledgerAuthorsOf(entry);

    return pending === undefined ? executions.length > 0 : executions.some((id) => pending.has(id));
  });
  const authored = new Set(authoredEntries.map((entry) => entry.path));
  const written = entries.filter((entry) => entry.operationIds.some((id) => operations.has(id)));
  const seed = written.map((entry) => entry.path).filter((path) => !shared.has(path));
  const closure = seed.length === 0 ? [] : closedOver(entries, seed, shared);
  const sharedWritten = written.map((entry) => entry.path).filter((path) => shared.has(path));
  const record = `${directory}/${runRecordPath(input.subject)}`;
  const own = new Set([...seed, ...sharedWritten.filter((path) => path === record)]);
  const pathsOf = new Map<string, string[]>();
  for (const entry of entries) {
    for (const id of entry.operationIds) {
      pathsOf.set(id, [...(pathsOf.get(id) ?? []), entry.path]);
    }
  }

  const admitted = new Set(
    [...pathsOf].flatMap(([id, paths]) =>
      operations.has(id) || paths.every((path) => own.has(path)) ? [id] : [],
    ),
  );
  const reached = new Set(
    entries.filter((entry) => closure.includes(entry.path)).flatMap((entry) => entry.operationIds),
  );
  const inseparable = [
    ...new Set(
      [...reached]
        .filter((id) => !admitted.has(id))
        .flatMap((id) => pathsOf.get(id) ?? [])
        .filter((path) => !own.has(path)),
    ),
  ].sort();

  return {
    closure: [...new Set([...closure, ...sharedWritten])].sort(),
    authored,
    shared,
    admitted,
    inseparable,
  };
}

/**
 * The shared files of `committing` that must stay uncommitted: one that forgot older operation ids
 * (what they wrote is unknown); one that holds a change of an operation that is not `admitted` (not
 * the commit's own: another Task's registration, another subject's run, an earlier operation that
 * wrote only that file for another subject); or one that holds a change of an operation that also
 * wrote a path this commit does not take (this commit's own operation whose other paths are held:
 * its created Tasks waiting with a held index, an edited file), so a shared file never shows a
 * change HEAD lacks the rest of. Sorted.
 */
export function foreignSharedOf(
  entries: readonly LedgerEntry[],
  shared: ReadonlySet<string>,
  committing: ReadonlySet<string>,
  admitted: ReadonlySet<string>,
): string[] {
  const pathsOf = new Map<string, string[]>();
  for (const entry of entries) {
    if (shared.has(entry.path)) {
      continue;
    }

    for (const id of entry.operationIds) {
      pathsOf.set(id, [...(pathsOf.get(id) ?? []), entry.path]);
    }
  }

  return entries
    .filter((entry) => shared.has(entry.path) && committing.has(entry.path))
    .filter(
      (entry) =>
        entry.operationCount > entry.operationIds.length ||
        entry.operationIds.some(
          (id) =>
            !admitted.has(id) || (pathsOf.get(id) ?? []).some((path) => !committing.has(path)),
        ),
    )
    .map((entry) => entry.path)
    .sort();
}

/**
 * The operations a new agent attempt's start commits before it runs (Run with agent, Hand to agent,
 * owner decision #259 option B): the owner's operations on the subject's own run record, not an
 * agent's (an open attempt's work is its own commit's, an ended one's is the owner's to commit from
 * Repository). Oldest first.
 */
export function startOperationsOf(
  entries: readonly LedgerEntry[],
  directory: string,
  subject: { readonly taskId?: string | undefined },
): string[] {
  const record = entries.find((entry) => entry.path === `${directory}/${runRecordPath(subject)}`);
  if (record === undefined) {
    return [];
  }

  const byAgent = new Set((record.executions ?? []).map((execution) => execution.operationId));

  return record.operationIds.filter((id) => !byAgent.has(id));
}

/**
 * The operations of the agent notes (ADR 0031) whose attempts all ended without their own commit
 * taking them (a Return, a Take over): an owner's commit takes them along, a narrow amendment of the
 * #259 rule that an owner's commit takes only the owner's own operations (the note's `source` keeps
 * its author). A note entry qualifies only when every operation on it was an agent Turn's, none of
 * those Turns is `pending` (an attempt in progress, or one whose commit still takes it, D15), and
 * each of its operations wrote nothing but notes, so taking it never takes anything else. Nothing
 * when `pending` is unknown. Oldest entry first.
 */
export function orphanNoteOperationsOf(
  entries: readonly LedgerEntry[],
  directory: string,
  pending: ReadonlySet<string> | undefined,
): string[] {
  if (pending === undefined) {
    return [];
  }

  const notesOnly = new Map<string, boolean>();
  for (const entry of entries) {
    const note = isAgentNotePathOf(directory, entry.path);
    for (const id of entry.operationIds) {
      notesOnly.set(id, (notesOnly.get(id) ?? true) && note);
    }
  }

  return entries.flatMap((entry) => {
    if (!isAgentNotePathOf(directory, entry.path)) {
      return [];
    }

    const authors = ledgerAuthorsOf(entry);
    const orphan =
      authors.unattributed !== true &&
      authors.executions.length > 0 &&
      authors.executions.every((id) => !pending.has(id)) &&
      entry.operationIds.every((id) => notesOnly.get(id) === true);

    return orphan ? entry.operationIds : [];
  });
}

/**
 * The operations of the owner's finding decisions (ADR 0040) and changes of agent notes whose own
 * commit did not run (a decision made while an agent worked, Git refused it, a stop): every later
 * owner's commit takes them along, so the record of an accepted risk never depends on one commit. `entries` are folded (`foldRunRecords`): a decision that waits with its run is
 * not among them. One an agent's Turn wrote, or whose operation wrote anything else, never qualifies.
 */
export function leftDecisionOperationsOf(
  entries: readonly LedgerEntry[],
  directory: string,
): string[] {
  const paths = new Map<string, number>();
  for (const id of entries.flatMap((entry) => entry.operationIds)) {
    paths.set(id, (paths.get(id) ?? 0) + 1);
  }

  return entries.flatMap((entry) =>
    (isFindingDecisionPath(entry.path) || isAgentNotePathOf(directory, entry.path)) &&
    ledgerAuthorsOf(entry).executions.length === 0 &&
    entry.operationIds.every((id) => paths.get(id) === 1)
      ? entry.operationIds
      : [],
  );
}

/**
 * What the start's own commit takes, as far as the ledger tells (no working tree, no Git):
 * {@link planOwnerCommit} of {@link startOperationsOf}, without what an attempt's work holds. It
 * takes nothing (no `operationIds` either) when a shared file of it would be held, when an earlier
 * operation cannot be separated from its own (`inseparable`), when
 * that would reach another Task's records or documents (an operation is never split, so the
 * start cannot take its own without them), when closure cannot be proven, or when agents' entries
 * cannot be attributed: the owner commits those from Repository. The start's commit itself also
 * holds edited paths and the index's HEAD consistency; a path held that way stays uncommitted and
 * refuses the start after the commit. The agent notes ended attempts left go along
 * (`orphanNoteOperationsOf`), and the finding decisions left uncommitted (`leftDecisionOperationsOf`),
 * also when the start has no operation of its own to commit.
 * `ledger` are the Specification's ledger entries as they are, and `paths` are paths of it.
 */
export function startCommitPathsOf({
  ledger,
  ...rest
}: Omit<OwnerCommitPlanInput, 'operationIds' | 'entries'> & {
  readonly ledger: readonly LedgerEntry[];
}): {
  readonly operationIds: readonly string[];
  readonly paths: readonly string[];
} {
  const { entries, expand } = foldRunRecords(ledger, rest.directory);
  const input = { ...rest, entries };
  const none = { operationIds: [], paths: [] };
  const operationIds = [
    ...new Set([
      ...startOperationsOf(input.entries, input.directory, input.subject),
      ...orphanNoteOperationsOf(input.entries, input.directory, input.pending),
      ...leftDecisionOperationsOf(input.entries, input.directory),
    ]),
  ];
  if (operationIds.length === 0) {
    return none;
  }

  const plan = closureProvable(() => planOwnerCommit({ ...input, operationIds }));
  const foreignSubject = (path: string) => {
    const taskId = taskOf(input.directory, path);

    return taskId !== undefined && taskId !== input.subject.taskId;
  };

  if (plan === undefined || plan.inseparable.length > 0 || plan.closure.some(foreignSubject)) {
    return none;
  }

  const agents = plan.closure.filter((path) => plan.authored.has(path));
  if (agents.length > 0 && input.pending === undefined) {
    // Whose the agents' entries are is unknown: the start's commit would hold them all.
    return none;
  }

  // What travels with an agent attempt's work is that attempt's commit's, never the start's (its
  // closure is provable: the plan's was, over the same entries).
  const travelling = new Set(
    agents.length > 0 ? closedOver(input.entries, agents, plan.shared) : [],
  );
  const kept = plan.closure.filter((path) => !travelling.has(path));
  // A held shared file would hold back what its operations wrote too (the index the Tasks it
  // registers, the run record its operation's other files): the start then takes nothing rather than
  // a part that leaves HEAD inconsistent.
  if (
    foreignSharedOf(input.entries, plan.shared, new Set(kept), plan.admitted).length > 0 ||
    kept.length === 0
  ) {
    return none;
  }

  return { operationIds, paths: expand(kept) };
}

/** `plan()`, or `undefined` when it refuses `closure-unprovable` (any other error is thrown). */
function closureProvable<T>(plan: () => T): T | undefined {
  try {
    return plan();
  } catch (error) {
    if (error instanceof DocumentError && error.details?.cause === 'closure-unprovable') {
      return undefined;
    }

    throw error;
  }
}

/**
 * Workflow state the commit left out: someone edited part of it since the Engine wrote it, an agent
 * attempt's Turn wrote it and that attempt's own commit still takes it (D15), or it is a shared file
 * that also holds another uncommitted operation's change. `edited` are the edited paths, `paths`
 * everything held, with everything that travels with them (closed under shared operation ids, the
 * shared files joining none, `edited` included; the index itself when it waits for a held Task).
 * They stay uncommitted until the person commits them (from Repository or with Git; the ledger then
 * forgets them) or a Close takes them into its archive commit.
 */
export interface HeldExecutionState {
  readonly edited: readonly string[];
  readonly paths: readonly string[];
  /**
   * Some of `paths` are an owner's changes made into the uncommitted work of an agent attempt whose
   * own commit has not run (D15): they wait for it. The caller never reports such a commit as done.
   */
  readonly attempt?: true;
  /**
   * Some of `paths` were written by agent executions and the attempt journals cannot all be read, so
   * SpecFlow cannot tell whether an attempt commit still takes them or they are the owner's to
   * commit. The caller never reports such a commit as done.
   */
  readonly unattributable?: true;
  /**
   * The shared files (`tasks/index.yaml`, `.execution/specification.yaml`) of `paths` this commit's
   * operations wrote, held because they also hold a change whose other files this commit does not
   * take (another Task's registration, another subject's run, or this commit's own held files) or
   * forgot older operations: they stay uncommitted
   * for the owner to commit from Repository.
   */
  readonly shared?: readonly string[];
  /**
   * The paths of earlier uncommitted operations whose change cannot be separated from this commit's
   * (`OwnerCommitPlan` `inseparable`): the whole closure is held, nothing of it committed.
   */
  readonly inseparable?: readonly string[];
}

/**
 * {@link closureOf}, refusing when closure cannot be proven: the post action fails with the reason
 * and commits nothing, rather than taking more than its operation.
 */
export function closedOver(
  entries: readonly ClosureEntry[],
  seed: readonly string[],
  unlinked: ReadonlySet<string>,
): string[] {
  const closure = closureOf(entries, seed, unlinked);
  if (!closure.ok) {
    throw closureUnprovableError(closure.truncated, 'specification');
  }

  return closure.paths;
}

/**
 * `held` widened by the agents' entries of `closure` and what travels with them (`travelling`): never
 * committed here; `edited` stays what someone edited, and `attempt` says an owner's change waits for
 * an attempt commit.
 */
export function withAgentWork(
  held: HeldExecutionState | undefined,
  travelling: readonly string[],
  closure: readonly string[],
): HeldExecutionState {
  const paths = new Set([...(held?.paths ?? []), ...travelling]);

  return {
    edited: held?.edited ?? [],
    paths: closure.filter((path) => paths.has(path)),
    attempt: true,
  };
}

/** The Task a path of the execution state belongs to: its folder below `tasks/`, or its run record. */
function taskOf(directory: string, path: string): string | undefined {
  const inside = path.startsWith(directory + '/') ? path.slice(directory.length + 1) : undefined;
  const match =
    inside === undefined
      ? null
      : (new RegExp(`^${TASKS_FOLDER}/([^/]+)/.+$`, 'u').exec(inside) ??
        new RegExp(`^${EXECUTION_DIRECTORY}/${TASKS_FOLDER}/([^/]+)\\.yaml$`, 'u').exec(inside));

  return match?.[1];
}

export interface IndexScope {
  readonly ledger: readonly LedgerEntry[];
  /** {@link OwnerCommitPlan} `admitted`. */
  readonly admitted: ReadonlySet<string>;
  readonly entries: readonly ClosureEntry[];
  readonly closure: readonly string[];
  readonly index: string;
  readonly directory: string;
  readonly unlinked: ReadonlySet<string>;
}

/**
 * `held`, widened by the shared files (`unlinked`, {@link sharedStateFiles}) the commit would take
 * although they hold a change whose other files it does not take ({@link foreignSharedOf}:
 * `shared`), and by what the Task index's HEAD consistency needs ({@link withIndex}), until neither
 * adds a path (a held Task, the commit's own included, makes a shared file that holds its operation
 * foreign; a held index holds the Tasks it registers).
 * `undefined` when nothing is held.
 */
export async function withShared(
  initial: HeldExecutionState | undefined,
  scope: IndexScope,
  pathFacts: (paths: readonly string[]) => Promise<readonly DocumentPathFacts[]>,
): Promise<HeldExecutionState | undefined> {
  let held = initial;
  for (;;) {
    const kept = new Set(scope.closure.filter((path) => !(held?.paths.includes(path) ?? false)));
    const foreign = foreignSharedOf(scope.ledger, scope.unlinked, kept, scope.admitted);
    const widened: HeldExecutionState | undefined =
      foreign.length === 0
        ? held
        : {
            edited: held?.edited ?? [],
            paths: [...new Set([...(held?.paths ?? []), ...foreign])].sort(),
            shared: [...new Set([...(held?.shared ?? []), ...foreign])].sort(),
            ...(held?.inseparable ? { inseparable: held.inseparable } : {}),
            ...(held?.attempt ? { attempt: true as const } : {}),
            ...(held?.unattributable ? { unattributable: true as const } : {}),
          };
    const next = widened ? await withIndex(widened, scope, pathFacts) : undefined;
    if (next === undefined || (foreign.length === 0 && next.paths.length === held?.paths.length)) {
      return next;
    }

    held = next;
  }
}

/**
 * `held`, widened so that HEAD stays consistent with its Task index (`validateTaskResources`: no
 * `unregistered` folder, no `broken` run, no `dangling` entry read from HEAD).
 *
 * The index waits when committing it would register a held Task that HEAD does not have (its creation
 * is held) or drop one HEAD still has (its removal is held), or when it is held itself (edited by
 * hand). While it waits, every Task of the commit whose manifest exists in only one of the working
 * tree and HEAD (a creation or a removal) waits too, with every path of its operations: HEAD keeps the
 * old index and exactly the Tasks it lists. Edits of Tasks that HEAD already registers still commit.
 */
async function withIndex(
  held: HeldExecutionState,
  scope: IndexScope,
  pathFacts: (paths: readonly string[]) => Promise<readonly DocumentPathFacts[]>,
): Promise<HeldExecutionState> {
  const { entries, closure, index, directory, unlinked } = scope;
  if (!closure.includes(index)) {
    return held;
  }

  const taskIds = [...new Set(closure.flatMap((path) => taskOf(directory, path) ?? []))].sort();
  const manifestOf = (taskId: string) =>
    `${directory}/${TASKS_FOLDER}/${taskId}/${TASK_MANIFEST_FILE}`;
  const facts = taskIds.length === 0 ? [] : await pathFacts(taskIds.map(manifestOf));
  const moved = new Set(
    taskIds.filter((taskId) => {
      const fact = facts.find((candidate) => candidate.path === manifestOf(taskId));

      // A manifest Git cannot tell about is treated as moved: it waits rather than risk HEAD.
      return fact === undefined || (fact.working === null) !== (fact.head === null);
    }),
  );
  const heldTask = (path: string) => {
    const taskId = taskOf(directory, path);

    return taskId !== undefined && moved.has(taskId);
  };

  if (!held.paths.includes(index) && !held.paths.some(heldTask)) {
    return held;
  }

  const travelling = new Set(
    closedOver(entries, [...held.paths, ...closure.filter(heldTask)], unlinked),
  );

  return {
    edited: held.edited,
    paths: [...new Set([...closure.filter((path) => travelling.has(path)), index])].sort(),
    ...(held.shared ? { shared: held.shared } : {}),
    ...(held.inseparable ? { inseparable: held.inseparable } : {}),
    ...(held.attempt ? { attempt: true as const } : {}),
    ...(held.unattributable ? { unattributable: true as const } : {}),
  };
}
