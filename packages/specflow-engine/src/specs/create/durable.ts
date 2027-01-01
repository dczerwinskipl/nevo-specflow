import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../../application';
import { normalizeCreateClientIntent, type CreateClientIntent } from './intent';
import { verifyScaffold, writeScaffoldWithEvidence } from './scaffold-writer';
import type { WindowsPathBoundOptions } from './path-bound';
import { reserveCreateOperation, writingSlugsByWorkspace } from './reservation/reservation';
import { followExistingCreateOperation } from './reservation/observation';
import { waitForOrphanCommit } from './git/orphan-git';
import {
  nodeProcessTable,
  ownExecutorIdentity,
  proveExecutorState,
  type ExecutorIdentity,
} from '../../project/process/executor-identity';
import type { CreateSpecificationInput } from './input';
export type { CreateSpecificationInput, CreateSpecificationTarget } from './input';
import { commitBinding } from './binding/binding';
import { fetchCreateBase } from './git/base-fetch';
import { ensureScaffoldCommitted } from './git/commit';
import { openVersionControl } from '../../version-control';
import {
  createPlannedGitWorktree,
  ensureLinkedIdentity,
  inspectPlannedGitEffect,
  requireRegisteredTarget,
  requireTargetIdentity,
  validateNewGitReservation,
} from './git/worktree';

import {
  runGitFreeMutation,
  runVerifiedCreate,
  runVerifiedMutation,
} from '../../project/request-verification-memo';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { readWorkspaceSpecification } from '../repository';
import {
  CreateOperationError,
  listCreateJournals,
  publishCreateJournal,
  readCreateJournal,
  validateOperationId,
  withCreateJournalLock,
  type CreateJournal,
  type CreateStage,
} from './journal';

export interface CreatedSpecification {
  readonly operationId: string;
  readonly specId: string;
  readonly slug: string;
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly relativeManifestPath: string;
  /** Ids of the registered documents of the new Specification, in registry order. */
  readonly documentIds: readonly string[];
  /**
   * Present when Create wrote the files without committing them (Git is disabled in the project):
   * they stay untracked or modified until the owner commits them.
   */
  readonly uncommitted?: true;
}

export interface CreateSpecificationOptions {
  /**
   * Explicit operator assertion that an interrupted mutating Git process is
   * no longer running. Without this, git-initiated is never replayed.
   * The Engine still verifies exact ref/path/HEAD and fails closed on mismatch.
   */
  readonly confirmInterruptedGitSettled?: boolean;
  /**
   * Explicit operator assertion that the original create executor is no
   * longer active. Required to resume a nonterminal journal, including
   * reserved, manifest-writing and registry-writing. This is NOT inferred
   * from elapsed time or from a stale journal stage.
   *
   * The git-initiated stage additionally requires confirmInterruptedGitSettled.
   * Neither recovery assertion is available to CLI/HTTP requests.
   */
  readonly resumeInterruptedOperation?: boolean;
  /**
   * Observes durable stage transitions (including the stage found at reservation). A pure read-only
   * notification seam for progress reporting: it receives no paths or journal data and a failing
   * observer can never affect the operation.
   */
  readonly onStage?: CreateStageObserver;
}

export interface CreateStageObservation {
  readonly stage: CreateStage;
  readonly target: 'existing' | 'new-worktree';
  /**
   * Present (true) only on the reservation observation of a retry that found an already reserved
   * operation: the stage is then the one found, and this call is at most a reader of that work.
   */
  readonly replayed?: true;
}
export type CreateStageObserver = (observation: CreateStageObservation) => void;

function notifyStage(
  observer: CreateStageObserver | undefined,
  record: CreateJournal,
  replayed = false,
): void {
  if (!observer) {
    return;
  }

  try {
    observer({
      stage: record.stage,
      target: record.target.kind,
      ...(replayed ? { replayed: true as const } : {}),
    });
  } catch {
    // Progress is best effort and must never change the outcome of the operation.
  }
}

/** Internal fault-injection seam, deliberately absent from CreateSpecificationOptions. */
export type CreateEffectHook = (
  effect: 'reservation' | 'git' | 'manifest-opened' | 'file' | 'manifest' | 'commit' | 'registry',
) => Promise<void>;

export async function inspectCreateSpecification(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<CreateJournal | undefined> {
  await engine.readRegistry();

  return readCreateJournal(engine.context, operationId);
}

/**
 * Idempotent create use case; its only network access is a best-effort fetch (`fetchCreateBase`). The Engine alone owns Git/FS/registry
 * mutations: HTTP/CLI will only adapt and authorize this operation in E2.T05.
 */
/**
 * Trusted low-level Engine API. Its explicit 'created' is a clock/test input;
 * chosen only while holding the first reservation lock.
 */
export async function createSpecification(
  engine: SpecFlowEngine,
  input: CreateSpecificationInput,
  options: CreateSpecificationOptions = {},
): Promise<CreatedSpecification> {
  return createSpecificationWithIntent(
    engine,
    input.operationId,
    normalizeCreateClientIntent(input),
    () => input.created,
    options,
    undefined,
    input.addedDocuments?.map((document) => document.content) ?? [],
  );
}

/**
 * One canonical journal reservation path for both transports and direct Engine.
 */
export async function createSpecificationWithIntent(
  engine: SpecFlowEngine,
  operationId: string,
  intent: CreateClientIntent,
  creationDate: () => string,
  options: CreateSpecificationOptions = {},
  afterEffect?: CreateEffectHook,
  /** Contents of `intent.addedDocuments` in order; only a first reservation needs them. */
  addedContents: readonly string[] = [],
  /** Internal test seam: the platform the Windows path bound is judged for. */
  windowsPathBound?: WindowsPathBoundOptions,
): Promise<CreatedSpecification> {
  // Before the reservation, which holds the control lock: a fetch can take a minute.
  await fetchCreateBase(engine, operationId, intent);
  const run = () =>
    createWithVerifiedIntent(
      engine,
      operationId,
      intent,
      creationDate,
      options,
      afterEffect,
      addedContents,
      windowsPathBound,
    );

  // Not a Git operation: an existing-workspace create in a project with Git disabled
  // verifies Project Home/workspace on disk and spawns no Git process. Anything that
  // can involve Git (new worktree, Git enabled, unreadable policy) keeps full verification.
  return intent.target.kind === 'existing' && (await isGitDisabled(engine))
    ? runGitFreeMutation(run)
    : runVerifiedCreate(run);
}

async function isGitDisabled(engine: SpecFlowEngine): Promise<boolean> {
  try {
    return !(await readProjectGitPolicy(engine.context)).policy.enabled;
  } catch {
    return false;
  }
}

/**
 * Whether a retry takes an unfinished journal over: only on positive evidence that its executor is
 * gone (ADR 0027): the recorded process is provably dead (its PID absent, or reused by a process
 * with another start time, or another boot). A live, unknown or same-process executor is followed
 * as before (a retry is only a reader). The journal then names this process as its executor (a
 * compare-and-set: a concurrent taker wins or loses cleanly). `git-initiated` is never taken over
 * this way, and `commit-writing` only once no commit lock of the checkout is held: a Git child of the
 * dead executor may still run, which only an operator can confirm settled.
 */
async function takeOverStoppedExecutor(
  engine: SpecFlowEngine,
  record: CreateJournal,
): Promise<CreateJournal | 'stopped-in-git' | undefined> {
  if (!record.executor || record.stage === 'completed' || record.stage === 'recovery-required') {
    return undefined;
  }

  const own = await ownExecutorIdentity();
  if ((await proveExecutorState(record.executor, own, nodeProcessTable)) !== 'dead') {
    return undefined;
  }

  if (record.stage === 'git-initiated') {
    return 'stopped-in-git';
  }

  // A `git commit` the dead executor started may outlive it (Windows does not kill child processes
  // with their parent): its locks are waited for, and a lock that stays fences the takeover.
  if (
    record.stage === 'commit-writing' &&
    record.commit &&
    !(await waitForOrphanCommit(record.target.workspaceRoot, record.commit.branch))
  ) {
    return 'stopped-in-git';
  }

  try {
    return await transition(engine, record, record.stage, undefined, undefined, own);
  } catch (error) {
    if (error instanceof CreateOperationError && error.code === 'CREATE_CONFLICT') {
      return undefined;
    }

    throw error;
  }
}

async function createWithVerifiedIntent(
  engine: SpecFlowEngine,
  operationId: string,
  intent: CreateClientIntent,
  creationDate: () => string,
  options: CreateSpecificationOptions,
  afterEffect: CreateEffectHook | undefined,
  addedContents: readonly string[],
  windowsPathBound: WindowsPathBoundOptions | undefined,
): Promise<CreatedSpecification> {
  validateOperationId(operationId);
  const reservation = await reserveCreateOperation(
    engine,
    intent,
    operationId,
    creationDate,
    addedContents,
    windowsPathBound,
  );
  let record = reservation.record;
  // A journal whose executor is provably gone is resumed by this retry, as if an operator had
  // confirmed the original stopped.
  const takeover =
    reservation.existing && !options.resumeInterruptedOperation
      ? await takeOverStoppedExecutor(engine, record)
      : undefined;
  if (takeover === 'stopped-in-git') {
    // Nothing will advance this journal: answer at once instead of following it.
    const command = `nevo-specflow specs recover ${operationId} --confirmed-stopped --confirmed-git-stopped`;

    throw new CreateOperationError(
      'CREATE_GIT_UNSETTLED',
      record.stage === 'git-initiated'
        ? `Create stopped while Git was creating its worktree. Check that no Git process of it runs, then run \`${command}\`.`
        : `Create stopped while Git was committing its files and a Git lock is still held. Check that no Git process runs, remove a stale .git/index.lock, then run \`${command}\`.`,
    );
  }

  const takenOver = takeover;
  if (takenOver) {
    record = takenOver;
  }

  const writer = options.resumeInterruptedOperation === true || takenOver !== undefined;
  // A retry that finds the operation still reserved is announced only after the reserved plan
  // validated again, so a transport never accepts it ahead of the original run's rejection.
  const replayAwaitsValidation =
    reservation.existing &&
    record.stage === 'reserved' &&
    record.target.kind === 'new-worktree' &&
    !writer;
  if (!replayAwaitsValidation) {
    notifyStage(options.onStage, record, reservation.existing);
  }

  // The journal intent is durable at this point. A test process can now be
  // terminated without any later mutation having started.
  await afterEffect?.('reservation');

  // A normal retry of an already-reserved operation is *only* a reader.
  // Its original writer may still be active inside an uncertain Git/FS stage,
  // even if the journal has not changed for a long time. Do not infer a lease
  // or quiescence from the persisted stage, and do not execute any side effect.
  // Only resumeInterruptedOperation, or positive evidence that the executor is gone (above),
  // permits takeover of Create. The separate
  // confirmInterruptedGitSettled flag cannot bypass this writer boundary.
  if (reservation.existing && record.stage !== 'completed' && !writer) {
    if (replayAwaitsValidation) {
      await rejectInvalidReservedReplay(engine, record);
      notifyStage(options.onStage, record, true);
    }

    const observed = await followExistingCreateOperation(engine, operationId);
    if (observed.stage !== 'completed') {
      throw recovery(
        'Create is still active or interrupted; operator-confirmed recovery is required.',
      );
    }

    await verifyResult(engine, observed);

    return resultOf(observed);
  }

  // All subsequent transitions are CAS under the short Project Home lock.
  // No Git or filesystem effects run while holding that lock. The original
  // git-initiated quiescence gate applies unchanged to manual recovery.
  try {
    for (let count = 0; count < 12; count++) {
      switch (record.stage) {
        case 'completed': {
          // Retrying a completed create must remain idempotent after legitimate
          // human edits: verify canonical identity, not the original scaffold bytes.
          await stepChecks(() => verifyResult(engine, record));

          return resultOf(record);
        }

        case 'recovery-required': {
          throw recovery('Operation needs explicit repair; inspect the durable journal.');
        }

        case 'git-initiated': {
          if (!options.confirmInterruptedGitSettled) {
            throw recovery(
              'Git effect may still be running; confirm process quiescence before retry.',
            );
          }

          const state = await stepChecks(() => inspectPlannedGitEffect(engine, record));
          if (state === 'present') {
            record = await transition(engine, record, 'git-provisioned', options.onStage);
          } else if (state === 'absent') {
            record = await transition(engine, record, 'reserved', options.onStage);
          } else {
            throw recovery(
              'Git branch/worktree does not match the intent; manual recovery required.',
            );
          }

          continue;
        }

        case 'reserved': {
          if (record.target.kind === 'new-worktree') {
            await stepChecks(() => validateNewGitReservation(engine, record));
            record = await transition(engine, record, 'git-initiated', options.onStage);
            // WorktreePort owns every filesystem/Git side effect. The durable
            // git-initiated transition was committed above, before this call.
            await createPlannedGitWorktree(engine, record);
            await afterEffect?.('git');
            if ((await stepChecks(() => inspectPlannedGitEffect(engine, record))) !== 'present') {
              throw recovery('Created Git worktree does not match the recorded intent.');
            }

            record = await transition(engine, record, 'git-provisioned', options.onStage);
          } else {
            record = await transition(engine, record, 'git-provisioned', options.onStage);
          }

          continue;
        }

        case 'git-provisioned': {
          if (record.target.kind === 'new-worktree') {
            if ((await stepChecks(() => inspectPlannedGitEffect(engine, record))) !== 'present') {
              throw recovery('Managed Git worktree changed before identity provisioning.');
            }

            record = await ensureLinkedIdentity(engine, record);
          } else {
            await stepChecks(() => requireRegisteredTarget(engine, record));
          }

          record = await transition(engine, record, 'manifest-writing', options.onStage);
          continue;
        }

        case 'manifest-writing': {
          await stepChecks(() => requireTargetIdentity(engine, record));
          await writeScaffoldWithEvidence(
            engine,
            record,
            afterEffect ? () => afterEffect('manifest-opened') : undefined,
            afterEffect ? () => afterEffect('file') : undefined,
          );
          await afterEffect?.('manifest');
          record = await transition(engine, record, 'manifest-written', options.onStage);
          continue;
        }

        case 'manifest-written': {
          await stepChecks(() => verifyScaffold(engine, record));
          if (record.commit) {
            // The commit intent (parent HEAD) is durable BEFORE the Git effect.
            const parentHead = await openVersionControl(engine).commits.head(
              record.target.workspaceRoot,
            );
            if (!parentHead) {
              throw recovery('Target checkout has no commit to build on.');
            }

            record = await transition(engine, record, 'commit-writing', options.onStage, {
              parentHead,
            });
          } else {
            record = await transition(engine, record, 'registry-writing', options.onStage);
          }

          continue;
        }

        case 'commit-writing': {
          await stepChecks(() => requireTargetIdentity(engine, record));
          const commitSha = await ensureScaffoldCommitted(engine, record, {
            verifyFiles: () => stepChecks(() => verifyScaffold(engine, record)),
            onPrepared: async (preparedCommit) => {
              record = await transition(engine, record, 'commit-writing', undefined, {
                preparedCommit,
              });
            },
          });
          await afterEffect?.('commit');
          record = await transition(engine, record, 'commit-written', options.onStage, {
            commitSha,
          });
          continue;
        }

        case 'commit-written': {
          await stepChecks(() => requireTargetIdentity(engine, record));
          record = await transition(engine, record, 'registry-writing', options.onStage);
          continue;
        }

        case 'registry-writing': {
          await stepChecks(async () => {
            await requireTargetIdentity(engine, record);
            await verifyUncommittedScaffold(engine, record);
          });
          await commitBinding(engine, record);
          await afterEffect?.('registry');
          record = await transition(engine, record, 'registry-linked', options.onStage);
          continue;
        }

        case 'registry-linked': {
          await stepChecks(() => verifyResult(engine, record));
          record = await transition(engine, record, 'completed', options.onStage);
          continue;
        }

        default: {
          const exhaustive: never = record.stage;

          return exhaustive;
        }
      }
    }

    throw recovery('Create operation exceeded its bounded state transition count.');
  } catch (error) {
    if (error instanceof CreateOperationError && error.code === 'CREATE_CONFLICT') {
      // An advanced CAS means another writer won. Do not retry the same
      // effect; observe completion and verify the persisted identity.
      const observed = await followExistingCreateOperation(engine, record.operationId);
      if (observed.stage === 'completed') {
        await verifyResult(engine, observed);

        return resultOf(observed);
      }

      throw recovery('Concurrent create did not reach completion; inspect the journal.');
    }

    throw error;
  }
}

/**
 * The original run answers an invalid reserved plan (missing base ref, disabled Git, a taken
 * branch) with its own rejection; its retry must not be told the work is under way. A failure that
 * only appears because the original run advanced meanwhile is not a rejection: the journal moved on.
 */
async function rejectInvalidReservedReplay(
  engine: SpecFlowEngine,
  record: CreateJournal,
): Promise<void> {
  try {
    await validateNewGitReservation(engine, record);
  } catch (error) {
    const current = await readCreateJournal(engine.context, record.operationId);
    if (current?.stage === 'reserved') {
      throw error;
    }
  }
}

/**
 * The checks of one journal step, which only read, as one verification scope: together they prove
 * the repository once instead of once per check. A step's effect (the worktree, the identity marker,
 * the scaffold, the commit, the registry binding) and its transition stay outside, so every step
 * verifies afresh after the previous step's effect.
 */
function stepChecks<T>(check: () => Promise<T>): Promise<T> {
  return runVerifiedMutation(check);
}

async function transition(
  engine: SpecFlowEngine,
  record: CreateJournal,
  stage: CreateStage,
  observer?: CreateStageObserver,
  commit?: Partial<
    Pick<NonNullable<CreateJournal['commit']>, 'parentHead' | 'preparedCommit' | 'commitSha'>
  >,
  executor?: ExecutorIdentity,
): Promise<CreateJournal> {
  const next = await withCreateJournalLock(engine.context, async () => {
    const current = await readCreateJournal(engine.context, record.operationId);
    if (!current || !isDeepStrictEqual(current, record)) {
      throw new CreateOperationError(
        'CREATE_CONFLICT',
        'Create journal changed concurrently; restart from the latest durable state.',
      );
    }

    const next: CreateJournal = {
      ...current,
      stage,
      ...(commit && current.commit ? { commit: { ...current.commit, ...commit } } : {}),
      ...(executor ? { executor } : {}),
    };
    await publishCreateJournal(engine.context, next);

    return next;
  });
  notifyStage(observer, next);

  return next;
}

/** A committed scaffold is safe in the history: the user may edit the files from then on. */
async function verifyUncommittedScaffold(
  engine: SpecFlowEngine,
  record: CreateJournal,
): Promise<void> {
  if (record.commit?.commitSha === undefined) {
    await verifyScaffold(engine, record);
  }
}

async function verifyResult(engine: SpecFlowEngine, record: CreateJournal): Promise<void> {
  await requireTargetIdentity(engine, record);
  if (record.stage === 'completed') {
    // Once creation is terminal, subsequent Spec Writer changes are legitimate.
    // The immutable scaffold hash only fences unfinished creation stages.
    // Other compatible Creates may still be publishing an incomplete manifest.
    // Use the same durable journal scope as reservation while holding the
    // control lock. Ordinary readers and unknown corrupt sources still fail closed.
    const current = await withCreateJournalLock(engine.context, async () => {
      const operations = await listCreateJournals(engine.context);
      const writingSlugs = writingSlugsByWorkspace(operations);

      return readWorkspaceSpecification(
        record.target.workspaceRoot,
        record.specId,
        writingSlugs.get(record.target.workspaceRoot),
      );
    });
    if (current.slug !== record.slug) {
      throw recovery('Completed Spec identity changed.');
    }
  } else {
    await verifyUncommittedScaffold(engine, record);
  }

  const registry = await engine.readRegistry();
  if (
    !registry.specBindings.some(
      (item) => item.specId === record.specId && item.workspaceId === record.target.workspaceId,
    )
  ) {
    throw recovery('Registry does not contain the expected canonical specification binding.');
  }
}

function resultOf(record: CreateJournal): CreatedSpecification {
  return {
    operationId: record.operationId,
    specId: record.specId,
    slug: record.slug,
    workspaceId: record.target.workspaceId,
    workspaceRoot: record.target.workspaceRoot,
    relativeManifestPath: record.files[0]!.relativePath,
    documentIds: record.documentIds,
    ...(record.commit ? {} : { uncommitted: true as const }),
  };
}

function recovery(message: string): CreateOperationError {
  return new CreateOperationError('CREATE_RECOVERY_REQUIRED', message);
}
