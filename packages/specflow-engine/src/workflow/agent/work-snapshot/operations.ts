import { SpecificationBusyError, WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { loadSubject, ofSubject } from '../../operations/loaded-execution';
import type { OwnerActor, WorkflowSubject } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import { workSnapshotOf } from '../journal/model';
import { listRefs, planRestore, readRef, updateRefs } from './git';
import { workflowSubjectOf, type WorkSnapshotManifest } from './manifest';
import { readOwnSnapshot } from './runner';
import { parseWorkRef, workRefName, WORK_REF_ROOT, type WorkRefState } from './refs';

/**
 * The owner's operations on discarded work (ADR 0037), the only ones that touch its refs besides the
 * discard itself and a Specification's Close:
 *
 * - {@link listDiscardedWork}: the discarded work of a Specification, read from its refs (each
 *   snapshot commit describes itself), with whether Restore can apply now;
 * - {@link restoreDiscardedWork}: Restore: the work comes back at the next start of its step
 *   (`restore-requested`), which refuses rather than merge; nothing in the checkout changes now;
 * - {@link dropDiscardedWork}: Drop: the ref is deleted; the work cannot be restored any more.
 *
 * Every ref change is one `update-ref --stdin` transaction that names the value it expects, so a
 * repeated or concurrent request never moves or deletes another value.
 */

const LISTED_PATHS_MAX = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export type DiscardedWorkRestore =
  | { readonly kind: 'available'; readonly tier: 'A' | 'B' }
  | { readonly kind: 'requested' }
  | {
      readonly kind: 'unavailable';
      /**
       * Why: the step is not the next one to start (`not-next-step`), the run cannot be read
       * (`run-unreadable`), other discarded work of the subject is restored at the next start
       * already (`restore-waiting`), or the files cannot come back without a merge (`files`,
       * naming `paths`).
       */
      readonly reason: 'not-next-step' | 'run-unreadable' | 'restore-waiting' | 'files';
      readonly code: string;
      readonly message: string;
      readonly paths?: readonly string[];
    };

/**
 * Discarded work as a Specification's Close names it (ADR 0037): what it is and its ref, without
 * whether Restore could apply (Close deletes it either way). The owner confirms `ref` and `sha`.
 */
export type DiscardedWorkSummary = Omit<DiscardedWork, 'restore'> & { readonly ref: string };

export interface DiscardedWork {
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly stepTitle: string;
  readonly attempt: number;
  /** How the attempt ended when its work was discarded. */
  readonly ended: 'suspended' | 'interrupted';
  /** When the owner discarded it. */
  readonly at: string;
  /** The snapshot commit and the commit it was taken on. */
  readonly sha: string;
  readonly base: string;
  /** The first files of it (sorted) and how many there are. */
  readonly paths: readonly string[];
  readonly count: number;
  /** `requested`: it is restored at the next start of its step. */
  readonly restore: DiscardedWorkRestore;
}

export interface Located {
  readonly root: string;
  readonly ref: string;
  readonly state: WorkRefState;
  readonly sha: string;
  readonly manifest: WorkSnapshotManifest;
  readonly base: string;
}

async function rootOf(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  specId: string,
): Promise<string | undefined> {
  const workspaceId = await dependencies.work?.workspaceOf(specId);

  return workspaceId === undefined ? undefined : dependencies.work!.root(workspaceId);
}

/**
 * The refs of a Specification's discarded work whose discard finished: the discarding attempt's
 * `work-snapshot` post action is `done` and names this snapshot. A ref published by a discard that
 * has not cleaned its files yet (or whose clean failed and waits for a retry) is not discarded work
 * yet: its files are still in the checkout and held, so it is neither listed nor restored nor
 * dropped.
 */
export async function listLocated(
  dependencies: Pick<AgentAttemptDependencies, 'journal'>,
  root: string,
  specId: string,
): Promise<readonly Located[]> {
  const located: Located[] = [];
  for (const state of ['discarded', 'restore-requested'] as const) {
    for (const row of await listRefs(root, `${WORK_REF_ROOT}/${state}/${specId}/`)) {
      const parsed = parseWorkRef(row.ref);
      if (parsed === undefined) {
        continue;
      }

      const journal = await dependencies.journal.read(parsed.attemptId).catch(() => undefined);
      if (journal === undefined || workSnapshotOf(journal)?.sha !== row.sha) {
        continue;
      }

      const own = await readOwnSnapshot(root, row.sha, parsed.attemptId).catch(() => undefined);
      if (own?.manifest.specId === specId) {
        located.push({
          root,
          ref: row.ref,
          state,
          sha: row.sha,
          manifest: own.manifest,
          base: own.base,
        });
      }
    }
  }

  return located;
}

/**
 * Why Restore cannot apply now, judged on the run and the checkout as they are (the next start
 * judges it again): the step is not the one the run is ready to start, another restore of the
 * subject waits, or the files cannot come back without a merge (`planRestore`).
 */
async function restoreOptionOf(
  dependencies: Pick<AgentAttemptDependencies, 'workflow'>,
  entry: Located,
  all: readonly Located[],
): Promise<DiscardedWorkRestore> {
  if (entry.state === 'restore-requested') {
    return { kind: 'requested' };
  }

  const subject = workflowSubjectOf(entry.manifest);
  const waiting = all.find(
    (other) =>
      other.state === 'restore-requested' &&
      (other.manifest.subject.kind === 'task'
        ? subject.kind === 'task' && other.manifest.subject.taskId === subject.taskId
        : subject.kind === 'specification'),
  );
  if (waiting !== undefined) {
    return {
      kind: 'unavailable',
      reason: 'restore-waiting',
      code: 'WORKFLOW_WORK_RESTORE_REFUSED',
      message: `Other discarded work of${ofSubject(subject)} is restored at the next start already; drop it first.`,
    };
  }

  try {
    const snapshot = await dependencies.workflow.store.read(subject.specId);
    const position = loadSubject(dependencies.workflow.catalogue, snapshot, subject).run.position;
    if (position.state !== 'ready' || position.step !== entry.manifest.step) {
      return {
        kind: 'unavailable',
        reason: 'not-next-step',
        code: 'WORKFLOW_POSITION_INVALID',
        message: `The work comes back at a start of "${entry.manifest.stepTitle}", which is not the next step to start${ofSubject(subject)}.`,
      };
    }
  } catch {
    return {
      kind: 'unavailable',
      reason: 'run-unreadable',
      code: 'WORKFLOW_POSITION_INVALID',
      message: `The run${ofSubject(subject)} cannot be read; the work stays discarded.`,
    };
  }

  try {
    const plan = await planRestore(entry.root, entry.base, entry.manifest);

    return { kind: 'available', tier: plan.tier };
  } catch (error) {
    if (!(error instanceof WorkflowError)) {
      throw error;
    }

    const paths =
      'attribution' in error
        ? (error as WorkflowError & { attribution: { paths: readonly string[] } }).attribution.paths
        : undefined;

    return {
      kind: 'unavailable',
      reason: 'files',
      code: error.code,
      message: error.message,
      ...(paths !== undefined && paths.length > 0 ? { paths } : {}),
    };
  }
}

/** What a located ref holds, as a listing names it. */
export function summaryOf(entry: Located): DiscardedWorkSummary {
  const paths = entry.manifest.paths.map((path) => path.path).sort();

  return {
    ref: entry.ref,
    attemptId: entry.manifest.attemptId,
    subject: workflowSubjectOf(entry.manifest),
    step: entry.manifest.step,
    stepTitle: entry.manifest.stepTitle,
    attempt: entry.manifest.attempt,
    ended: entry.manifest.ended,
    at: entry.manifest.at,
    sha: entry.sha,
    base: entry.base,
    paths: paths.slice(0, LISTED_PATHS_MAX),
    count: paths.length,
  };
}

/** Newest first. */
function newestFirst<T extends { readonly at: string }>(items: T[]): T[] {
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/**
 * The discarded work a Close of the Specification deletes, named before it (ADR 0037): exactly the
 * refs {@link listLocated} finds in `root`, the same set the Close deletes, without judging Restore.
 * Throws when the refs cannot be read: a Close never deletes what was not named.
 */
export async function listClosingWork(
  dependencies: Pick<AgentAttemptDependencies, 'journal'>,
  root: string,
  specId: string,
): Promise<readonly DiscardedWorkSummary[]> {
  return newestFirst((await listLocated(dependencies, root, specId)).map(summaryOf));
}

/** The discarded work of a Specification, newest first; none with Git off. Lock-free. */
export async function listDiscardedWork(
  dependencies: Pick<AgentAttemptDependencies, 'work' | 'workflow' | 'journal'>,
  specId: string,
): Promise<readonly DiscardedWork[]> {
  const root = await rootOf(dependencies, specId);
  if (root === undefined) {
    return [];
  }

  const located = await listLocated(dependencies, root, specId);
  const listed: DiscardedWork[] = [];
  for (const entry of located) {
    const { ref: _ref, ...item } = summaryOf(entry);
    listed.push({ ...item, restore: await restoreOptionOf(dependencies, entry, located) });
  }

  return newestFirst(listed);
}

export interface DiscardedWorkInput {
  readonly specId: string;
  /** The attempt whose discarded work it is. */
  readonly attemptId: string;
  /** Only the owner restores or drops discarded work. */
  readonly actor: OwnerActor;
  /**
   * The subject the request is made on (a Task's page): work of another subject is not found there.
   * Absent: any subject of the Specification.
   */
  readonly subject?: WorkflowSubject;
}

async function locate(
  dependencies: Pick<AgentAttemptDependencies, 'work' | 'journal'>,
  input: DiscardedWorkInput,
): Promise<{ readonly entry: Located | undefined; readonly all: readonly Located[] }> {
  if (!UUID.test(input.attemptId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'An agent attempt id is a UUID.');
  }

  const root = await rootOf(dependencies, input.specId);
  if (root === undefined) {
    throw new WorkflowError(
      'WORKFLOW_WORK_NOT_FOUND',
      'Discarded work lives in Git; with Git off, or the Specification unavailable, there is none.',
    );
  }

  const all = await listLocated(dependencies, root, input.specId);

  const entry = all.find((candidate) => candidate.manifest.attemptId === input.attemptId);
  const subject = entry === undefined ? undefined : workflowSubjectOf(entry.manifest);
  const elsewhere =
    input.subject !== undefined &&
    subject !== undefined &&
    (input.subject.kind !== subject.kind ||
      (input.subject.kind === 'task' &&
        subject.kind === 'task' &&
        input.subject.taskId !== subject.taskId));

  return { entry: elsewhere ? undefined : entry, all };
}

/**
 * Inside the serialized section: refuses while a Close of the Specification is in progress. That
 * Close recorded the discarded work it deletes (ADR 0037); a Drop or Restore now would make it
 * delete less than the owner confirmed.
 */
async function assertNoClose(
  dependencies: AgentAttemptDependencies,
  input: DiscardedWorkInput,
  action: string,
): Promise<void> {
  if (await dependencies.workflow.holds.closeInProgress(input.specId)) {
    throw new SpecificationBusyError(
      `A Close of the Specification "${input.specId}" is in progress; its discarded work cannot be ` +
        `${action} now.`,
      { cause: 'close' },
    );
  }
}

function notFound(input: DiscardedWorkInput): never {
  throw new WorkflowError(
    'WORKFLOW_WORK_NOT_FOUND',
    `No discarded work of the attempt ${input.attemptId} is kept; it was restored or dropped.`,
  );
}

export interface RestoreDiscardedWorkResult {
  readonly attemptId: string;
  readonly step: string;
  /** `A`: on the base it was secured on; `B`: HEAD moved without touching its files. */
  readonly tier: 'A' | 'B';
  readonly replayed?: true;
}

/**
 * The owner's **Restore** of discarded work: refused unless it can apply now (the run is ready to
 * start its step, no other restore of the subject waits, and its files can come back without a
 * merge, `WORKFLOW_WORK_RESTORE_REFUSED` naming the paths); then marked to restore at the next start
 * of its step, which applies it before the agent runs. Nothing in the checkout changes now. Again on
 * work already marked: a replay.
 */
export async function restoreDiscardedWork(
  dependencies: AgentAttemptDependencies,
  input: DiscardedWorkInput,
): Promise<RestoreDiscardedWorkResult> {
  assertOwner(input.actor, 'restores discarded work');

  return dependencies.workflow.serialize(async () => {
    await assertNoClose(dependencies, input, 'restored');
    const { entry, all } = await locate(dependencies, input);
    if (entry === undefined) {
      notFound(input);
    }

    const option = await restoreOptionOf(dependencies, entry, all);
    if (option.kind === 'requested') {
      const plan = await planRestore(entry.root, entry.base, entry.manifest, true).catch(
        () => undefined,
      );

      return {
        attemptId: input.attemptId,
        step: entry.manifest.step,
        tier: plan?.tier ?? 'B',
        replayed: true as const,
      };
    }

    if (option.kind === 'unavailable') {
      // The same refusal again, with its paths.
      if (option.paths !== undefined) {
        await planRestore(entry.root, entry.base, entry.manifest);
      }

      throw new WorkflowError(
        option.code === 'WORKFLOW_POSITION_INVALID'
          ? 'WORKFLOW_POSITION_INVALID'
          : 'WORKFLOW_WORK_RESTORE_REFUSED',
        option.message,
      );
    }

    await updateRefs(
      entry.root,
      [
        {
          kind: 'create',
          ref: workRefName('restore-requested', {
            specId: input.specId,
            subject: workflowSubjectOf(entry.manifest),
            attemptId: input.attemptId,
          }),
          sha: entry.sha,
        },
        { kind: 'delete', ref: entry.ref, sha: entry.sha },
      ],
      'nevo: restore discarded work at the next start',
    );

    return { attemptId: input.attemptId, step: entry.manifest.step, tier: option.tier };
  });
}

export interface DropDiscardedWorkInput extends DiscardedWorkInput {
  /** Required: dropped work cannot be restored any more. */
  readonly confirmDestructive?: boolean;
}

/**
 * The owner's **Drop** of discarded work (also work marked for Restore): its ref is deleted, so it
 * cannot be restored any more. Refused without `confirmDestructive`; `WORKFLOW_WORK_NOT_FOUND` when
 * it is gone already.
 */
export async function dropDiscardedWork(
  dependencies: AgentAttemptDependencies,
  input: DropDiscardedWorkInput,
): Promise<{ readonly attemptId: string; readonly sha: string }> {
  assertOwner(input.actor, 'drops discarded work');
  if (input.confirmDestructive !== true) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Dropped work cannot be restored any more; confirm it (`--yes`).',
    );
  }

  return dependencies.workflow.serialize(async () => {
    await assertNoClose(dependencies, input, 'dropped');
    const { entry } = await locate(dependencies, input);
    if (entry === undefined || (await readRef(entry.root, entry.ref)) !== entry.sha) {
      notFound(input);
    }

    await updateRefs(
      entry.root,
      [{ kind: 'delete', ref: entry.ref, sha: entry.sha }],
      'nevo: drop discarded work',
    );

    return { attemptId: input.attemptId, sha: entry.sha };
  });
}
