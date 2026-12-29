import {
  admitWorkspaceExecution,
  markWorkspaceExecutionDispatched,
  markWorkspaceExecutionUnknown,
  abandonWorkspaceExecutionAdmission,
  commitLeftDecisions,
  flushDocumentCommits,
  settleWorkspaceExecution,
  inspectWorkspaceExecution,
  listUnsettledWorkspaceExecutions,
  recordBranchUpdateResolverAgentInLock,
  BranchUpdateError,
  GIT_OPERATION_IN_PROGRESS,
  ProjectControlLockError,
  unfinishedGitOperationOf,
  withPatientProjectControlLock,
  WorkspaceExecutionError,
  type SpecFlowEngine,
  type WorkspaceExecutionIntent,
  type WorkspaceExecutionReceipt,
} from '@nevo/specflow-engine';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  engineCode,
  isProjectBusy,
  WORKFLOW_RECORD_UNREADABLE,
  type SessionEffects,
  type SessionEffectIdentity,
} from '../lifecycle/effects';
import { failureDetails, type SessionLog } from '../lifecycle/log';
import type { SessionInfo, StartTurn, StartTurnResult } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../errors';

/** The `code` of whatever was thrown or rejected, which may be `null` or `undefined`. */
const codeOf = (error: unknown) => (error as { code?: unknown } | null | undefined)?.code;

export function workspaceExecutionIdentity(engine: SpecFlowEngine) {
  return recordedIdentity(engine, engine.workspace);
}

/** The identity a claim records for a registered workspace (the Engine's own or a worktree). */
export function recordedIdentity(
  engine: SpecFlowEngine,
  workspace: { workspaceId: string; root: string; instanceId?: string },
) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        projectId: engine.context.project.projectId,
        gitInstanceId: engine.context.project.gitInstanceId,
        workspaceId: workspace.workspaceId,
        instanceId: workspace.instanceId ?? null,
        root: workspace.root,
      }),
    )
    .digest('hex');
}

/**
 * Settles the claim of a Turn of an agent attempt instead of the bare settlement: the attempt's
 * finalize (the agent-execution feature), which publishes the step state and settles the claim in
 * one section (D12). Called with the claim's recorded intent and the native-stop receipt.
 */
export type AgentAttemptSettlement = (
  intent: WorkspaceExecutionIntent & { readonly attempt: { readonly attemptId: string } },
  receipt: WorkspaceExecutionReceipt,
) => Promise<void>;

/**
 * Finishes a Turn without an agent attempt whose claim settled, before the Turn ends for everybody else.
 * It throws only while the project is busy: the settlement is then made again.
 */
export type SettledTurn = (turn: {
  readonly sessionId: string;
  readonly invocationId: string;
}) => Promise<void>;

/**
 * The agent-execution feature's judgement of an agent attempt Turn's claim (D19): `admissible`
 * prepares (outside the lock) the check that runs inside the claim admission's control-lock section
 * and refuses a Turn whose attempt the owner took over or returned after it was bound (the check
 * must not take the lock); `abandoned` applies what such an owner action left waiting once the claim
 * was abandoned as never dispatched (no finalize runs then).
 */
export interface AgentTurnAdmission {
  admissible(attemptId: string, invocationId: string): Promise<() => Promise<void>>;
  abandoned(attemptId: string): Promise<void>;
  /**
   * The Session's open agent attempt as its Composer reaches it (`SessionInfo.agentAttempt`);
   * `undefined` when no open attempt works in the Session.
   */
  attemptMessaging?(specId: string, sessionId: string): Promise<SessionInfo['agentAttempt']>;
  /**
   * An owner message (Start a Turn) in a Session of the Specification `specId`. In the Session of
   * an open agent attempt it belongs to that attempt, never to a separate chat (with a narrower
   * scope, outside the attempt's journal and baseline): delivered into its running Turn, queued
   * until its current step ends, or the attempt's continuation. `undefined`: no open attempt works
   * in the Session (and `expectedAttempt` is absent), so the message starts an ordinary Turn.
   */
  ownerMessage?(
    specId: string,
    input: {
      readonly sessionId: string;
      readonly principal: string;
      readonly requestId: string;
      readonly message: string;
      readonly mode?: StartTurn['mode'];
      readonly providerModeId?: StartTurn['providerModeId'];
      readonly expectedAttempt?: string;
    },
  ): Promise<Required<StartTurnResult> | undefined>;
}

/** Whether changes SpecFlow saved and has not committed yet hold the checkout. */
const waitsForCommits = (error: unknown): boolean =>
  codeOf(error) === 'RESOURCE_CONFLICT' &&
  (error as { readonly holder?: { readonly kind: string } }).holder?.kind === 'document-change';

/** Whether an answer the owner saved has to be applied before an agent starts (ADR 0049). */
const waitsForAnswers = (error: unknown): boolean => codeOf(error) === 'WORKFLOW_ANSWER_SAVED';

/** Whether another operation held the control lock: thrown before the refused section ran. */
const lockWasHeld = (error: unknown): boolean =>
  codeOf(error) === 'CONTROL_LOCK_BUSY' || codeOf(error) === 'CONTROL_LOCK_RECOVERY_REQUIRED';

/** How long an admission is asked for again while it waits for those commits or for the control lock. */
const ADMISSION_WAIT_MS = 15_000;

/** The pause before a busy control lock is asked for again; each ask waits for it as well. */
const LOCK_PAUSE_MS = 250;

/**
 * Asks for the claim again while something that passes by itself refuses it: the control lock is held,
 * commits wait, which `commit` makes once, or saved answers do, which `applyAnswers` applies once. One
 * limit for all of it. Nothing of the provider runs yet, so the stopped Turn (`signal`) just ends with
 * the last refusal.
 */
async function admittedInTime<T>(
  claim: () => Promise<T>,
  commit: (within: {
    readonly waitCapMs: number;
    sleep(ms: number): Promise<void>;
  }) => Promise<unknown>,
  applyAnswers: () => Promise<void>,
  { waitMs, signal }: { readonly waitMs: number; readonly signal: AbortSignal | undefined },
): Promise<T> {
  const until = performance.now() + waitMs;
  const left = () => (signal?.aborted ? 0 : until - performance.now());
  const pause = async (ms: number) => {
    await delay(ms, undefined, signal ? { signal } : {});
  };

  let committed = false;
  let answered = false;
  for (;;) {
    try {
      return await claim();
    } catch (error) {
      const commits = waitsForCommits(error) && !committed;
      const answers = waitsForAnswers(error) && !answered;
      if ((!commits && !answers && !lockWasHeld(error)) || left() <= 0) {
        throw error;
      }

      try {
        if (commits) {
          committed = true;
          await commit({ waitCapMs: left(), sleep: pause });
        } else if (answers) {
          answered = true;
          // It never rejects, and goes on by itself when the Turn was stopped or ran out of its time.
          const waited = new AbortController();
          await Promise.race([
            applyAnswers(),
            delay(left(), undefined, {
              signal: signal ? AbortSignal.any([signal, waited.signal]) : waited.signal,
            }),
          ]).finally(() => waited.abort());
        } else {
          await pause(Math.min(LOCK_PAUSE_MS, left()));
        }
      } catch (interrupted) {
        if (signal?.aborted) {
          throw error;
        }

        throw interrupted;
      }
    }
  }
}

/**
 * An admission failure that proves no claim was recorded, as a refusal with its reason: the project
 * control lock stayed busy (thrown before the admission's section runs), or a check made before the
 * claim is published refused: a saved answer comes first, a record of the workflow does not read, or the
 * claimed workspace or the Specification's binding to it is not what the Turn was started for. The Turn then ends as never started instead of with an unknown outcome.
 */
function notAdmitted(error: unknown): SessionError | undefined {
  if (error instanceof BranchUpdateError) {
    // Refused while recording the resolver's agent, before the claim was published.
    return new SessionError(
      'TURN_CONFLICT',
      'The branch update no longer waits for this Session to resolve its conflicts.',
      { reason: 'branch-update-not-resolvable' },
      { cause: error },
    );
  }

  if (waitsForAnswers(error)) {
    return new SessionError(
      'TURN_CONFLICT',
      (error as Error).message,
      { reason: 'saved-answer' },
      { cause: error },
    );
  }

  if (codeOf(error) === 'WORKFLOW_STATE_CORRUPT') {
    // The workflow's checks of an admission all come before the claim is published.
    return new SessionError(
      'TURN_CONFLICT',
      (error as Error).message,
      { reason: WORKFLOW_RECORD_UNREADABLE },
      { cause: error },
    );
  }

  if (error instanceof ProjectControlLockError && error.code === 'CONTROL_LOCK_BUSY') {
    return new SessionError(
      'TURN_CONFLICT',
      'Another SpecFlow operation held the project while the agent was starting.',
      { reason: 'project-busy' },
      { cause: error },
    );
  }

  if (
    error instanceof WorkspaceExecutionError &&
    error.code === 'EXECUTION_GIT_OPERATION_IN_PROGRESS'
  ) {
    return new SessionError(
      'TURN_CONFLICT',
      error.message,
      { reason: GIT_OPERATION_IN_PROGRESS },
      { cause: error },
    );
  }

  if (error instanceof WorkspaceExecutionError && error.code === 'EXECUTION_CONFLICT') {
    return new SessionError(
      'TURN_CONFLICT',
      'The workspace the agent was started for was not available.',
      { reason: 'execution-workspace-unavailable' },
      { cause: error },
    );
  }

  return undefined;
}

export function createEngineSessionEffects(
  engine: SpecFlowEngine,
  options: {
    readonly settleAgentAttempt?: AgentAttemptSettlement;
    readonly agentTurns?: AgentTurnAdmission;
    /** Applies the owner's saved answers in a checkout (ADR 0049); it never rejects. */
    readonly applySavedAnswers?: (workspaceId: string) => Promise<void>;
    /** What follows the settled claim of a Turn without an attempt; called again at its recovery. */
    readonly turnSettled?: SettledTurn;
    /** The project's limit of agents writing at once (`sessions.maxConcurrentAgents`). */
    readonly maxConcurrentAgents?: number;
    /** How long an admission waits for what passes by itself; tests shorten it. */
    readonly admissionWaitMs?: number;
    readonly log?: SessionLog;
  } = {},
): SessionEffects {
  function intent(identity: SessionEffectIdentity): WorkspaceExecutionIntent {
    return {
      operationId: identity.invocationId,
      ownerId: identity.sessionId,
      binding: identity.binding,
      ...(identity.attemptId !== undefined ? { attempt: { attemptId: identity.attemptId } } : {}),
      ...(identity.branchUpdate !== undefined
        ? { branchUpdateOperationId: identity.branchUpdate.operationId }
        : {}),
    };
  }

  /**
   * The intent as the claim recorded it, when it is this identity's: a recovery identity (from the
   * Session store) does not carry the agent attempt, which the recorded intent does.
   */
  async function recordedIntent(
    identity: SessionEffectIdentity,
  ): Promise<WorkspaceExecutionIntent> {
    const expected = intent(identity);
    const record = await inspectWorkspaceExecution(engine, identity.invocationId);
    const recorded = record?.intent;

    return recorded?.operationId === expected.operationId &&
      recorded.ownerId === expected.ownerId &&
      recorded.binding === expected.binding &&
      (expected.attempt === undefined || recorded.attempt?.attemptId === expected.attempt.attemptId)
      ? recorded
      : expected;
  }

  type Target = Parameters<typeof settleWorkspaceExecution>[3];

  const workspaceOf = (target: Target): string =>
    target?.workspaceId ?? engine.workspace.workspaceId;

  /**
   * Settles a claim, then commits what the owner decided in that checkout while the agent worked and
   * applies the answers they saved there, before the Turn ends for everybody else.
   */
  async function settleWith(
    request: WorkspaceExecutionIntent,
    receipt: WorkspaceExecutionReceipt,
    target: Target,
  ): Promise<void> {
    await settled(request, receipt, target);
    try {
      await commitLeftDecisions(engine, workspaceOf(target));
    } catch (error) {
      // The decisions are recorded and hold nobody: they go with the owner's next commit.
      options.log?.warn(
        { invocationId: request.operationId, ...failureDetails(error) },
        'What the owner decided while an agent worked was not committed yet',
      );
    }

    await options.applySavedAnswers?.(workspaceOf(target));
  }

  /** The settlement of a claim with a native-stop receipt: the attempt's finalize, or the bare one. */
  async function settled(
    request: WorkspaceExecutionIntent,
    receipt: WorkspaceExecutionReceipt,
    target: Target,
  ): Promise<void> {
    if (request.attempt !== undefined) {
      if (!options.settleAgentAttempt) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'An agent attempt Turn settles only through its finalize.',
        );
      }

      await options.settleAgentAttempt({ ...request, attempt: request.attempt }, receipt);

      return;
    }

    await settleWorkspaceExecution(engine, request, receipt, target);
    await afterSettled(request);
  }

  const afterSettled = async ({ ownerId, operationId }: WorkspaceExecutionIntent) =>
    options.turnSettled?.({ sessionId: ownerId, invocationId: operationId });

  /**
   * The registered workspace an execution runs in, by its root, when its recorded identity is the
   * one the Session was admitted with: the Engine's own checkout or a Specification's worktree.
   */
  async function claimTarget(identity: SessionEffectIdentity) {
    const binding = identity.specId !== undefined ? { specId: identity.specId } : {};
    if (
      identity.workspace === engine.workspace.root &&
      identity.workspaceIdentity === workspaceExecutionIdentity(engine)
    ) {
      return binding;
    }

    const registry = await guarded(() => engine.readRegistry());
    const registered = registry.workspaces.find((item) => item.root === identity.workspace);
    if (!registered || recordedIdentity(engine, registered) !== identity.workspaceIdentity) {
      return undefined;
    }

    return { workspaceId: registered.workspaceId, ...binding };
  }

  async function guarded<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof SessionError) {
        throw error;
      }

      if (codeOf(error) === 'RESOURCE_CONFLICT') {
        throw new SessionError(
          'TURN_CONFLICT',
          'An unfinished writer of this checkout prevents agent execution.',
        );
      }

      if (codeOf(error) === 'EXECUTION_LIMIT') {
        throw new SessionError('TURN_CONFLICT', (error as Error).message, {
          reason: 'agent-limit',
        });
      }

      // The Engine's own code and message stay with the error for the Runtime's log.
      throw new SessionError(
        'SESSION_RECOVERY_REQUIRED',
        'Engine execution evidence could not be confirmed.',
        undefined,
        { cause: error },
      );
    }
  }

  /** `guarded`, waiting long for a busy project when nobody waits for the answer (`closing`). */
  const patiently = <T>(closing: AbortSignal | undefined, run: () => Promise<T>): Promise<T> =>
    guarded(() => (closing ? withPatientProjectControlLock(closing, run) : run()));

  return {
    async checkoutWriteLock(workspace, query) {
      const targetRoot = resolve(workspace);
      const registered = (await engine.readRegistry()).workspaces.find(
        (item) => resolve(item.root) === targetRoot,
      );
      const operation = registered && (await unfinishedGitOperationOf(engine.context, registered));
      if (operation) {
        return { gitOperation: { kind: operation.kind, startedBy: operation.startedBy } };
      }

      let after: string | undefined;
      for (;;) {
        const page = await listUnsettledWorkspaceExecutions(engine, {
          limit: 100,
          ...(after ? { after } : {}),
        });
        for (const record of page.items) {
          if (
            record.phase !== 'settled' &&
            resolve(record.workspace.root) === targetRoot &&
            record.intent.ownerId !== query?.excludeSessionId
          ) {
            return {};
          }
        }

        if (!page.nextAfter) {
          return undefined;
        }

        after = page.nextAfter;
      }
    },
    async admit(identity, { admissible: stillHolds, signal } = {}) {
      const target = await claimTarget(identity);
      if (!target) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'Execution workspace identity is not verified.',
        );
      }

      const request = intent(identity);
      const { attemptId } = identity;
      const turns = options.agentTurns;
      const checks = [
        attemptId !== undefined && turns
          ? await guarded(() => turns.admissible(attemptId, identity.invocationId))
          : undefined,
        stillHolds,
      ].filter((check) => check !== undefined);
      const admissible = checks.length
        ? async () => {
            try {
              for (const check of checks) {
                await check();
              }
            } catch (error) {
              // The owner ended the attempt, replaced the Turn or decided otherwise: refused before any
              // claim, so the Turn ends as never started.
              throw new SessionError(
                'TURN_CONFLICT',
                error instanceof Error ? error.message : 'The agent cannot run any more.',
              );
            }
          }
        : undefined;
      const resolver = identity.branchUpdate;
      // The resolver's agent is recorded on the update in the section that publishes the claim:
      // an admitted resolver Turn always has its agent in the update's attribution (#264).
      const beforePublish = resolver
        ? () =>
            recordBranchUpdateResolverAgentInLock(engine, {
              operationId: resolver.operationId,
              sessionId: identity.sessionId,
              turnId: resolver.turnId,
              ...resolver.agent,
            })
        : undefined;
      const claim = () =>
        admitWorkspaceExecution(engine, request, target, {
          ...(admissible ? { admissible } : {}),
          ...(beforePublish ? { beforePublish } : {}),
          ...(options.maxConcurrentAgents !== undefined
            ? { maxConcurrent: options.maxConcurrentAgents }
            : {}),
        });
      const record = await guarded(() =>
        admittedInTime(
          claim,
          // What the owner or the agent before this one saved a moment ago is still in the queue.
          (within) =>
            flushDocumentCommits(
              engine,
              {
                workspaceId: workspaceOf(target),
                root: identity.workspace,
              },
              within,
            ),
          async () => options.applySavedAnswers?.(workspaceOf(target)),
          { waitMs: options.admissionWaitMs ?? ADMISSION_WAIT_MS, signal },
        ).catch((error: unknown) => {
          throw notAdmitted(error) ?? error;
        }),
      );
      if (record.phase !== 'admitted') {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'An execution claim cannot be dispatched again.',
        );
      }

      return {
        workspace: record.workspace.root,
        dispatch: () =>
          guarded(async () => {
            await markWorkspaceExecutionDispatched(engine, request, target);
          }),
        abandon: () =>
          guarded(async () => {
            await abandonWorkspaceExecutionAdmission(engine, request, target);
            if (attemptId !== undefined) {
              // A return recorded while the claim was only admitted applies now (no finalize runs
              // for a Turn that never started); a failure here is repaired at the next owner read.
              await turns?.abandoned(attemptId).catch(() => undefined);
            }
          }),
        unknown: () =>
          guarded(async () => {
            await markWorkspaceExecutionUnknown(engine, request, target);
          }),
        settle: (evidence, closing) =>
          patiently(closing, () =>
            settleWith(request, { ...evidence, invocationId: identity.invocationId }, target),
          ),
      };
    },
    async reconcile(identity, closing) {
      let record = await guarded(() => inspectWorkspaceExecution(engine, identity.invocationId));
      const target = await claimTarget(identity);
      if (!record && !identity.nativeDispatched && target) {
        // SQLite may commit before Engine admission. Establish the SAME intent
        // durably under Engine's writer lock before retiring it as not dispatched.
        // Admission revalidates the current incarnation and conflicts; missing
        // journal data alone never authorizes a canonical terminal transition.
        record = await guarded(() =>
          admitWorkspaceExecution(engine, intent(identity), target, { startsNoAgent: true }),
        );
      }

      if (
        record?.intent.ownerId !== identity.sessionId ||
        record.intent.binding !== identity.binding
      ) {
        return undefined;
      }

      if (
        record.workspace.root !== identity.workspace ||
        recordedIdentity(engine, record.workspace) !== identity.workspaceIdentity
      ) {
        return undefined;
      }

      if (record.phase === 'admitted' && !identity.nativeDispatched) {
        if (!target) {
          return undefined;
        }

        const recorded = record.intent;
        record = await guarded(() => abandonWorkspaceExecutionAdmission(engine, recorded, target));
      }

      if (record.phase !== 'settled') {
        return undefined;
      }

      if (record.settlement?.kind === 'not-dispatched') {
        return identity.nativeDispatched
          ? undefined
          : { process: 'stopped', outcome: 'interrupted', source: 'not-dispatched' };
      }

      if (record.settlement?.kind !== 'native-result') {
        return undefined;
      }

      const { receipt } = record.settlement;
      const recorded = record.intent;
      if (target) {
        // What follows the settlement again: it may have been cut short, or refused by a busy project.
        // For an attempt that is its finalize, a replay.
        await patiently(closing, () =>
          recorded.attempt !== undefined
            ? settleWith(recorded, receipt, target)
            : afterSettled(recorded),
        ).catch((error: unknown) => {
          // The settlement stands whatever else the replay found; the attempt itself shows it.
          if (isProjectBusy(error)) {
            throw error;
          }

          options.log?.warn(
            {
              ...failureDetails(error),
              code: engineCode(error) ?? codeOf(error),
              sessionId: identity.sessionId,
              attemptId: recorded.attempt?.attemptId,
            },
            'What follows the settlement of an agent Turn could not be run again.',
          );
        });
      }

      return { ...receipt, source: 'native-result' };
    },
    async settleStopped(identity, closing) {
      const target = await claimTarget(identity);
      if (!target) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'Execution workspace identity is not verified.',
        );
      }

      await patiently(closing, async () =>
        settleWith(
          await recordedIntent(identity),
          { invocationId: identity.invocationId, process: 'stopped', outcome: 'interrupted' },
          target,
        ),
      );
    },
  };
}
