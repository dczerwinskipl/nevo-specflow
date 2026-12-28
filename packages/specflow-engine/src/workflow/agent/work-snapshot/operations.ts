import { SpecificationBusyError, WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { loadSubject, ofSubject } from '../../operations/loaded-execution';
import type { OwnerActor, WorkflowSubject } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import { planRestore, readRef, updateRefs } from './git';
import { workflowSubjectOf } from './manifest';
import {
  listLocated,
  newestFirst,
  readSecuredRefs,
  summaryOf,
  type SecuredWorkSummary,
  type Located,
} from './located';
import { workRefName } from './refs';

/**
 * The owner's operations on secured work (ADR 0037), the only ones that touch its refs besides the
 * set-aside or discard itself and a Specification's Close:
 *
 * - {@link listSecuredWork}: the secured work of a Specification, read from its refs (each
 *   snapshot commit describes itself), with whether Restore can apply now;
 * - {@link restoreSecuredWork}: Restore: the work comes back at the next start of its step
 *   (`restore-requested`), which refuses rather than merge; nothing in the checkout changes now;
 * - {@link dropSecuredWork}: Drop: the ref is deleted; the work cannot be restored any more.
 *
 * Every ref change is one `update-ref --stdin` transaction that names the value it expects, so a
 * repeated or concurrent request never moves or deletes another value.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export type SecuredWorkRestore =
  | { readonly kind: 'available'; readonly tier: 'A' | 'B' }
  | { readonly kind: 'requested' }
  | {
      readonly kind: 'unavailable';
      /**
       * Why: the step is not the next one to start (`not-next-step`), the run cannot be read
       * (`run-unreadable`), other secured work of the subject is restored at the next start
       * already (`restore-waiting`), or the files cannot come back without a merge (`files`,
       * naming `paths`).
       */
      readonly reason: 'not-next-step' | 'run-unreadable' | 'restore-waiting' | 'files';
      readonly code: string;
      readonly message: string;
      readonly paths?: readonly string[];
    };

async function rootOf(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  specId: string,
): Promise<string | undefined> {
  const workspaceId = await dependencies.work?.workspaceOf(specId);

  return workspaceId === undefined ? undefined : dependencies.work!.root(workspaceId);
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
): Promise<SecuredWorkRestore> {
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
      message: `Other secured work of${ofSubject(subject)} is restored at the next start already; drop it first.`,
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
      message: `The run${ofSubject(subject)} cannot be read; the work stays secured.`,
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

/** Secured work as the owner's listing names it: with whether Restore can apply now. */
export type SecuredWork = Omit<SecuredWorkSummary, 'ref'> & {
  /** `requested`: it is restored at the next start of its step. */
  readonly restore: SecuredWorkRestore;
};

export interface SecuredWorkListing {
  /** Newest first. */
  readonly items: readonly SecuredWork[];
  /** `items` is not all: some work cannot be read, or its Specification's checkout is not available. */
  readonly unreadable?: true;
}

/**
 * The secured work of a Specification, or of one `subject` of it; none with Git off. Work that
 * cannot be read never looks like none: the listing says so beside what it can name. Lock-free.
 */
export async function listSecuredWork(
  dependencies: Pick<AgentAttemptDependencies, 'work' | 'workflow' | 'journal'>,
  specId: string,
  subject?: WorkflowSubject,
): Promise<SecuredWorkListing> {
  const workspaceId = await dependencies.work?.workspaceOf(specId);
  if (dependencies.work !== undefined && workspaceId === undefined) {
    return { items: [], unreadable: true };
  }

  const root = workspaceId && (await dependencies.work?.root(workspaceId));
  if (!root) {
    return { items: [] };
  }

  const wanted = (entry: WorkflowSubject) => subject === undefined || isSame(entry, subject);
  const { located, unreadable } = await readSecuredRefs(dependencies, root, specId);
  const items: SecuredWork[] = [];
  for (const entry of located) {
    const { ref: _ref, ...item } = summaryOf(entry);
    if (wanted(item.subject)) {
      items.push({ ...item, restore: await restoreOptionOf(dependencies, entry, located) });
    }
  }

  return {
    items: newestFirst(items),
    ...(unreadable.some((entry) => wanted(entry.subject)) ? { unreadable: true as const } : {}),
  };
}

/** Whether two subjects of one Specification are the same. */
function isSame(a: WorkflowSubject, b: WorkflowSubject): boolean {
  return a.kind === 'task'
    ? b.kind === 'task' && a.taskId === b.taskId
    : b.kind === 'specification';
}

export interface SecuredWorkInput {
  readonly specId: string;
  /** The attempt whose secured work it is. */
  readonly attemptId: string;
  /** Only the owner restores or drops secured work. */
  readonly actor: OwnerActor;
  /**
   * The subject the request is made on (a Task's page): work of another subject is not found there.
   * Absent: any subject of the Specification.
   */
  readonly subject?: WorkflowSubject;
}

async function locate(
  dependencies: Pick<AgentAttemptDependencies, 'work' | 'journal'>,
  input: SecuredWorkInput,
): Promise<{ readonly entry: Located | undefined; readonly all: readonly Located[] }> {
  if (!UUID.test(input.attemptId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'An agent attempt id is a UUID.');
  }

  const root = await rootOf(dependencies, input.specId);
  if (root === undefined) {
    throw new WorkflowError(
      'WORKFLOW_WORK_NOT_FOUND',
      'Secured work lives in Git; with Git off, or the Specification unavailable, there is none.',
    );
  }

  const all = await listLocated(dependencies, root, input.specId);

  const entry = all.find((candidate) => candidate.manifest.attemptId === input.attemptId);
  const elsewhere =
    input.subject !== undefined &&
    entry !== undefined &&
    !isSame(workflowSubjectOf(entry.manifest), input.subject);

  return { entry: elsewhere ? undefined : entry, all };
}

/**
 * Inside the serialized section: refuses while a Close of the Specification is in progress. That
 * Close recorded the secured work it deletes (ADR 0037); a Drop or Restore now would make it
 * delete less than the owner confirmed.
 */
async function assertNoClose(
  dependencies: AgentAttemptDependencies,
  input: SecuredWorkInput,
  action: string,
): Promise<void> {
  if (await dependencies.workflow.holds.closeInProgress(input.specId)) {
    throw new SpecificationBusyError(
      `A Close of the Specification "${input.specId}" is in progress; its secured work cannot be ` +
        `${action} now.`,
      { cause: 'close' },
    );
  }
}

function notFound(input: SecuredWorkInput): never {
  throw new WorkflowError(
    'WORKFLOW_WORK_NOT_FOUND',
    `No secured work of the attempt ${input.attemptId} is kept; it was restored or dropped.`,
  );
}

export interface RestoreSecuredWorkResult {
  readonly attemptId: string;
  readonly step: string;
  /** `A`: on the base it was secured on; `B`: HEAD moved without touching its files. */
  readonly tier: 'A' | 'B';
  readonly replayed?: true;
}

/**
 * The owner's **Restore** of secured work: refused unless it can apply now (the run is ready to
 * start its step, no other restore of the subject waits, and its files can come back without a
 * merge, `WORKFLOW_WORK_RESTORE_REFUSED` naming the paths); then marked to restore at the next start
 * of its step, which applies it before the agent runs. Nothing in the checkout changes now. Again on
 * work already marked: a replay.
 */
export async function restoreSecuredWork(
  dependencies: AgentAttemptDependencies,
  input: SecuredWorkInput,
): Promise<RestoreSecuredWorkResult> {
  assertOwner(input.actor, 'restores secured work');

  return dependencies.workflow.serialize(async () => {
    await assertNoClose(dependencies, input, 'restored');
    const { entry, all } = await locate(dependencies, input);
    if (entry === undefined) {
      notFound(input);
    }

    const option = await restoreOptionOf(dependencies, entry, all);
    if (option.kind === 'requested') {
      const plan = await planRestore(entry.root, entry.base, entry.manifest, {
        index: entry.index,
      }).catch(() => undefined);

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
      'nevo: restore secured work at the next start',
    );

    return { attemptId: input.attemptId, step: entry.manifest.step, tier: option.tier };
  });
}

export interface DropSecuredWorkInput extends SecuredWorkInput {
  /** Required: dropped work cannot be restored any more. */
  readonly confirmDestructive?: boolean;
}

/**
 * The owner's **Drop** of secured work (also work marked for Restore): its ref is deleted, so it
 * cannot be restored any more. Refused without `confirmDestructive`; `WORKFLOW_WORK_NOT_FOUND` when
 * it is gone already.
 */
export async function dropSecuredWork(
  dependencies: AgentAttemptDependencies,
  input: DropSecuredWorkInput,
): Promise<{ readonly attemptId: string; readonly sha: string }> {
  assertOwner(input.actor, 'drops secured work');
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
      'nevo: drop secured work',
    );

    return { attemptId: input.attemptId, sha: entry.sha };
  });
}
