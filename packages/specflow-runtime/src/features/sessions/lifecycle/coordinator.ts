import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type {
  CheckoutWriteLock,
  CreateSession,
  ProviderDescriptor,
  StartTurn,
  RespondInteraction,
  SessionSnapshot,
  RenameSession,
  ArchiveSession,
  SelectSessionMode,
  ReconcileTurnResult,
  RequestOrigin,
  TurnError,
  TurnOutcome,
  WorkSummary,
} from '@nevo/specflow-contracts/sessions';
import { isWritingSessionMode, SessionLimits, utf8Bytes } from '@nevo/specflow-contracts/sessions';
import { GIT_OPERATION_IN_PROGRESS, gitOperationRemedy } from '@nevo/specflow-engine';
import { SessionError } from '../errors';
import type { EventPublisher } from '../../../events';
import type { SessionEvents, SessionTurn } from '../events';
import { failureDetails, type SessionLog } from './log';
import { createTurnEvents } from './turn-events';
import { setTimeout as delay } from 'node:timers/promises';
import type { SessionArtifacts } from '../turn-artifacts/port';
import type { SessionWebAccess } from '../web-access/session';
import type { SessionStore } from '../persistence/store';
import {
  createFingerprint,
  type AssociationWrite,
  type StoredAssociation,
} from '../persistence/associations';
import type {
  DriverFact,
  ProviderLimitStop,
  RecordedLimitStop,
  SnapshotSource,
  OwnerMessage,
  StartAdmission,
  StoreCommand,
  EffectReconciliation,
  EffectRecoveryCandidate,
  SessionView,
} from '../persistence/protocol';
import type { SessionDriver, ProviderOperation, Invocation } from '../providers/driver';
import { ProviderTimeouts } from '../providers/driver';
import type { BriefDeliveries } from '../persistence/brief-deliveries';
import { QUESTION_ITEM_BYTES } from '../interactions/question-answers';
import { validateDriverFact } from '../providers/facts';
import { nativeStopEvidence } from '../providers/process';
import { stoppedOutcome } from '../providers/stop';
import { engineCode, executionBinding, isProjectBusy, type SessionEffects } from './effects';
import { createManagedInvocation } from './managed-invocation';
import { redactFact, type InvocationCapabilities } from './invocation-capabilities';
import { redactAgentCapabilityShapes } from '@nevo/specflow-contracts/runtime';
import { createLimitChecks } from './limit-checks';
import { limitStopsWithRoom } from './limit-stops';
import { createSessionTelemetryService } from './telemetry';
import {
  publishWriteAccessNote,
  withWriteAccessNote,
  type WriteAccessNote,
} from './read-only-fallback';

/** The pauses between the tries of a settlement the busy project refused: doubled up to the longest. */
const BUSY_PAUSE_MS = 500;
const BUSY_PAUSE_MAX_MS = 30_000;

/** A Turn that must write, or cannot be read-only, while the checkout's Git operation is unfinished. */
const gitOperationConflict = (operation: GitOperation, why: string) =>
  new SessionError(
    'TURN_CONFLICT',
    `The agent was not started, because ${why}: ${gitOperationRemedy(operation)}`,
    { reason: GIT_OPERATION_IN_PROGRESS },
  );

/** In-process options of a Turn start (agent step execution); never taken from a request. */
export interface TurnStartOptions {
  readonly ids?: { readonly turnId: string; readonly invocationId: string };
  readonly agentAttempt?: { readonly attemptId: string };
  /**
   * In-process only (Resolve with agent, #264): the branch update whose conflicts the Turn
   * resolves. Its claim names the update, which admits it in the checkout the update holds while
   * the Session is the update's current resolver; such a Turn must write.
   */
  readonly branchUpdate?: { readonly operationId: string };
  /**
   * In-process only (a decision carried out): the Turn is of no use without writing. While another
   * writer holds the checkout, or a Git operation in it is unfinished, it is refused, never started
   * read-only.
   */
  readonly mustWrite?: true;
  /**
   * In-process only (a decision carried out): whether what the Turn is for still holds, asked in the
   * section that publishes its claim. What it throws ends the Turn as never started.
   */
  readonly admissible?: () => Promise<void>;
  /** The archetype's provider allowlist for this Turn (D20); applied only by a driver that supports it. */
  readonly agentPermissions?: { readonly allow: readonly string[] };
  /** In-process only (agent step execution): the Turn's request is SpecFlow's brief of this step. */
  readonly origin?: RequestOrigin;
  /**
   * In-process only (agent step execution): the owner's messages the brief carries, recorded after
   * it as the owner's own `request` entries, in order.
   */
  readonly ownerMessages?: readonly OwnerMessage[];
  /**
   * In-process only (agent step execution): the brief sections this Turn delivers and the registry
   * state (`briefDeliveries().basis`) its request was composed against; recorded once the provider
   * answered the Turn.
   */
  readonly briefDelivery?: {
    readonly basis: string;
    readonly sections: readonly { readonly section: string; readonly sha256: string | null }[];
  };
  /** In-process only: whether this Turn was admitted for manual work or Automation. */
  readonly executionOrigin?: 'manual' | 'automation';
}

export interface SessionNotificationContext {
  readonly sessionId: string;
  readonly specId?: string;
  readonly title?: string;
  readonly provider?: string;
  readonly turn?: {
    readonly turnId: string;
    readonly outcome?: TurnOutcome;
    readonly errorReason?: string;
    readonly execution?: {
      readonly origin: 'manual' | 'automation';
      readonly initiator?: string;
    };
  };
  readonly pendingInteractions: readonly {
    readonly interactionId: string;
    readonly turnId: string;
    readonly kind: 'question' | 'permission';
  }[];
}

export interface PendingNotificationInteraction {
  readonly sessionId: string;
  readonly turnId: string;
  readonly interactionId: string;
  readonly kind: 'question' | 'permission';
}

interface ActiveInvocation {
  sessionId: string;
  invocationId: string;
  controller: AbortController;
  operation?: ProviderOperation;
  /** Settles once the Turn holds its checkout, needs none, or ended without it. */
  admitted: PromiseWithResolvers<void>;
  done: Promise<void>;
  emit: (fact: DriverFact) => Promise<void>;
  /** The owner messages given with `deliver`, by id: what each is, and what to do once the agent read it. */
  readers: Map<string, { origin?: OwnerMessage['origin']; onRead: () => Promise<void> }>;
}

function inputClosed(): SessionError {
  return new SessionError('TURN_CONFLICT', 'The Turn takes no more messages.', {
    reason: 'turn-input-closed',
  });
}

/** Where a Specification's Session was resolved to run: its workspace, root and checkout incarnation. */
interface ResolvedWorkspace {
  readonly specId: string;
  readonly workspaceId: string;
  readonly root: string;
  readonly workspaceIdentity: string;
}

export function createSessionCoordinator(
  store: SessionStore,
  drivers: SessionDriver | readonly SessionDriver[],
  projectId: string,
  available = true,
  executionContext: Exclude<Invocation['executionContext'], { kind: 'workspace-write' }> = {
    kind: 'no-effects',
  },
  effects?: SessionEffects,
  /**
   * The verified root of a Specification's workspace (its worktree, or the primary checkout),
   * resolved through the Engine at Turn start. Refuses with a SessionError when unavailable.
   */
  specificationWorkspace?: (specId: string) => Promise<{
    readonly root: string;
    readonly workspaceId: string;
    readonly workspaceIdentity: string;
  }>,
  /**
   * Turns registered by workspace, so Close never removes a checkout an agent works in; `undefined`
   * while a Close holds the workspace (the Turn is refused).
   */
  workspaceOccupancy?: {
    beginTurn(workspaceId: string, sessionId: string): { end(): void } | undefined;
  },
  /** Gives a write Turn of a Specification's Session its invocation capability (D11). */
  invocationCapabilities?: InvocationCapabilities,
  /** Where contained failures are reported (the Runtime's logger). */
  log?: SessionLog,
  /** Where Sessions say what happened to a Turn. */
  events: EventPublisher<SessionEvents> = { emit: () => undefined },
  /** Gives every Turn its artifacts, whatever its work mode. */
  artifacts?: SessionArtifacts,
  /** The two switches of the web: the project's (on without it), and the one of a Session's role. */
  web: { readonly enabled?: boolean; readonly allowedFor?: SessionWebAccess } = {},
) {
  const driverList: readonly SessionDriver[] = Array.isArray(drivers)
    ? drivers
    : [drivers as SessionDriver];
  const registry = new Map<string, SessionDriver>(
    driverList.map((driver) => [driver.describe().providerId, driver]),
  );
  const telemetry = createSessionTelemetryService(
    store,
    (id) => (available ? registry.get(id) : undefined),
    () => (available ? [...registry.keys()] : []),
  );
  function driverFor(providerId: string) {
    const driver = available ? registry.get(providerId) : undefined;
    if (!driver) {
      throw new SessionError('PROVIDER_UNAVAILABLE', 'Session provider is not enabled.');
    }

    return driver;
  }

  async function bounded<T>(run: (signal: AbortSignal) => Promise<T> | T): Promise<T> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new SessionError('PROVIDER_UNAVAILABLE', 'Provider discovery or validation timed out.'),
        );
      }, ProviderTimeouts.discoveryMs);
      timer.unref();
    });
    try {
      return await Promise.race([Promise.resolve().then(() => run(controller.signal)), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function validate(
    driver: SessionDriver,
    selection: Invocation['selection'],
    options?: Parameters<SessionDriver['validate']>[2],
  ) {
    if (
      isWritingSessionMode(selection.mode) &&
      (!effects ||
        executionContext.kind !== 'read-only' ||
        !executionContext.workspaceIdentity ||
        driver.supportsManagedWrites !== true)
    ) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Managed agent execution is not available in this Runtime.',
      );
    }

    await bounded((signal) => driver.validate(selection, signal, options));
  }

  /** The recorded stops that hold at `now` under the accounts the providers run as. */
  const recordedStops = (now: number) =>
    call<readonly RecordedLimitStop[]>({
      op: 'limit-stops',
      now,
      accounts: [...registry].flatMap(([providerId, driver]) => {
        const account = driver.contextScope?.();

        return account ? [{ providerId, account }] : [];
      }),
    });
  const limitChecks = createLimitChecks({ store, telemetry, driverFor, stops: recordedStops });

  /**
   * The providers whose agents cannot start at `now`, and until when: the one answer every start,
   * recommendation and screen uses. The store records each stop and its end; of several stops of a
   * provider the last reset counts.
   */
  async function limitStops(now: number): Promise<readonly ProviderLimitStop[]> {
    const recorded = await recordedStops(now);
    const held = new Map<string, ProviderLimitStop>();
    for (const { providerId, at, resetsAt } of recorded) {
      const known = held.get(providerId);
      if (!known || Date.parse(resetsAt) > Date.parse(known.resetsAt)) {
        held.set(providerId, { providerId, at, resetsAt });
      }
    }

    return [...held.values()];
  }

  /**
   * The one rule for a provider its own limit stops: no agent starts on it, wherever the start comes
   * from. Says only that the agent is unavailable: the reason and the time are for a caller who may
   * see the provider's limits, from the catalogue or the workflow projection.
   */
  async function assertStartable(providerId: string): Promise<void> {
    const stops = await limitStops(Date.now());
    if (stops.some((stop) => stop.providerId === providerId)) {
      throw new SessionError('PROVIDER_UNAVAILABLE', 'This agent is unavailable now.', {
        reason: 'agent-unavailable',
      });
    }
  }

  function worktreeProviderUnsupported() {
    return new SessionError(
      'CAPABILITY_UNSUPPORTED',
      "This provider runs only in the Runtime's own checkout and cannot work in this Specification's worktree.",
      { reason: 'specification-worktree-provider-unsupported' },
    );
  }

  /**
   * Whether the Specification's workspace is a checkout other than the Runtime's own, read for the
   * catalogue and the create, which say early what a Turn start refuses. Unresolvable is `false`:
   * the Turn start resolves it again and refuses with its own reason.
   */
  async function inSeparateWorktree(specId: string): Promise<boolean> {
    const checkout = await checkoutOf(specId);

    return (
      checkout !== undefined &&
      executionContext.kind === 'read-only' &&
      checkout !== executionContext.workspace
    );
  }

  /** The checkout a Turn of the Specification runs in; `undefined` when a start could not tell either. */
  async function checkoutOf(specId: string): Promise<string | undefined> {
    if (executionContext.kind !== 'read-only') {
      return undefined;
    }

    return specificationWorkspace
      ? specificationWorkspace(specId).then(
          (workspace) => workspace.root,
          () => undefined,
        )
      : executionContext.workspace;
  }

  /**
   * Whether a Turn of the Session may use the web: the one place that says so. Off in either switch is
   * off, and so is a role that cannot be read. A conversation without a role follows the project.
   */
  async function mayUseWeb(sessionId: string): Promise<boolean> {
    if (web.enabled === false) {
      return false;
    }

    try {
      const home = await call<StoredAssociation | null>({ op: 'association', sessionId });

      return (
        !home ||
        !web.allowedFor ||
        (await web.allowedFor({ sessionId, specId: home.specId, origin: home.origin }))
      );
    } catch (error) {
      log?.warn(
        { err: error, sessionId },
        'The role of a Session could not be read, so its Turn has no web',
      );

      return false;
    }
  }

  /** A provider bound to the Runtime's checkout (the mock runs nowhere else either). */
  const checkoutBound = (driver: SessionDriver) =>
    driver.supportsSessionWorkspaces !== true && driver.describe().providerId !== 'mock';

  /**
   * A Session associated with a Specification runs in that Specification's workspace; a standalone
   * Session (or a Runtime without the Engine) runs in the Runtime's own verified checkout. In write
   * mode the Engine claims that workspace (the claim stays project-wide); a provider that can only
   * run in the Runtime's checkout is refused elsewhere.
   */
  async function sessionExecutionContext(
    sessionId: string,
    driver: SessionDriver,
  ): Promise<{
    context: typeof executionContext;
    /** For a Session associated with a Specification: where it was resolved to run. */
    resolved?: ResolvedWorkspace;
  }> {
    if (!specificationWorkspace || executionContext.kind !== 'read-only') {
      return { context: executionContext };
    }

    const association = await call<StoredAssociation | null>({ op: 'association', sessionId });
    if (!association) {
      return { context: executionContext };
    }

    const workspace = await specificationWorkspace(association.specId);
    if (
      workspace.root !== executionContext.workspace &&
      driver.supportsSessionWorkspaces !== true
    ) {
      throw worktreeProviderUnsupported();
    }

    return {
      resolved: {
        specId: association.specId,
        workspaceId: workspace.workspaceId,
        root: workspace.root,
        workspaceIdentity: workspace.workspaceIdentity,
      },
      context:
        workspace.root === executionContext.workspace
          ? { ...executionContext, specId: association.specId }
          : {
              kind: 'read-only',
              workspace: workspace.root,
              temporaryRoot: executionContext.temporaryRoot,
              specId: association.specId,
              // Only a Runtime with Engine effects binds executions to a workspace incarnation.
              ...(executionContext.workspaceIdentity
                ? { workspaceIdentity: workspace.workspaceIdentity }
                : {}),
            },
    };
  }

  /**
   * Registers the Turn in its Specification's workspace, then verifies the resolution again: a Close
   * that starts after the registration sees the Turn and refuses, and one that started before it
   * (the resolution was read without a hold) is seen here. Any change ends the hold and refuses,
   * including a checkout recreated under the same path (another incarnation, another identity).
   */
  async function beginTurnIn(resolved: ResolvedWorkspace | undefined, sessionId: string) {
    if (resolved === undefined || !workspaceOccupancy || !specificationWorkspace) {
      return undefined;
    }

    const hold = workspaceOccupancy.beginTurn(resolved.workspaceId, sessionId);
    if (!hold) {
      throw new SessionError(
        'TURN_CONFLICT',
        "The Specification's worktree is being closed, so no agent can start in it.",
        { reason: 'specification-close-in-progress' },
      );
    }

    try {
      const current = await specificationWorkspace(resolved.specId);
      if (
        current.workspaceId !== resolved.workspaceId ||
        current.root !== resolved.root ||
        current.workspaceIdentity !== resolved.workspaceIdentity
      ) {
        throw new SessionError(
          'TURN_CONFLICT',
          "The Specification's workspace changed while the Turn was starting. Start it again.",
          { reason: 'specification-workspace-changed' },
        );
      }
    } catch (error) {
      hold.end();

      throw error;
    }

    return hold;
  }

  const active = new Map<string, ActiveInvocation>();
  /** The announcement of a changed agent attempt each Session waits for (`attemptChanged`). */
  const announcing = new Map<string, Promise<void>>();
  let closed = false;
  const closing = new AbortController();
  const call = store.call;
  const readTurnEnding = (sessionId: string, turnId: string) =>
    call<{
      readonly session: boolean;
      readonly reportedModel?: string;
      readonly ending?: {
        readonly outcome: TurnOutcome;
        readonly error?: TurnError;
        readonly stopRequested?: true;
        /** Proven that no agent ran for the Turn. */
        readonly neverDispatched?: true;
      };
    }>({ op: 'turn-ending', sessionId, turnId });
  const turns = createTurnEvents(events, {
    outcome: async ({ sessionId, turnId }) =>
      (await readTurnEnding(sessionId, turnId)).ending?.outcome,
    specOf: async (sessionId) =>
      (await call<StoredAssociation | null>({ op: 'association', sessionId }))?.specId,
  });

  async function persistFact(
    command: Extract<StoreCommand, { op: 'fact' }>,
    providerId: string,
    driver: SessionDriver,
  ) {
    const deadline = performance.now() + 2000;
    const backoff = [25, 100];
    for (let attempt = 0; ; attempt++) {
      try {
        const endedLimitStops = await limitStopsWithRoom(store, providerId, driver, [command.fact]);

        return await call<boolean>({
          ...command,
          ...(endedLimitStops.length ? { endedLimitStops } : {}),
        });
      } catch (error) {
        // Retry persistence of this exact sequenced fact, never provider input.
        // Worker deduplication handles a commit whose acknowledgement was lost.
        if (
          !(error instanceof SessionError) ||
          error.code !== 'SESSION_STORE_BUSY' ||
          closed ||
          attempt >= backoff.length ||
          performance.now() >= deadline
        ) {
          throw error;
        }

        await delay(backoff[attempt]);
        if (closed || performance.now() >= deadline) {
          throw error;
        }
      }
    }
  }

  function readOnlyFallbackMode(
    driver: SessionDriver,
  ): { readonly mode: 'read-only'; readonly providerModeId?: string } | undefined {
    const descriptor = driver.describe();
    if (!descriptor.modes.includes('read-only')) {
      return undefined;
    }

    if (!descriptor.providerModes?.length) {
      return { mode: 'read-only' };
    }

    const readOnly = descriptor.providerModes.find(
      (item) =>
        item.mode === 'read-only' && item.readiness === 'ready' && item.authorized !== false,
    );

    return readOnly ? { mode: 'read-only', providerModeId: readOnly.modeId } : undefined;
  }

  async function snapshot(sessionId: string, actor: string): Promise<SessionSnapshot> {
    const snap = (await call<SnapshotSource>({ op: 'snapshot', sessionId, actor })).snapshot;
    if (!snap.session.archivedAt && effects?.checkoutWriteLock) {
      const driver = registry.get(snap.session.providerId);
      if (driver) {
        try {
          const placement =
            snap.session.providerId === 'mock'
              ? { context: executionContext }
              : await sessionExecutionContext(sessionId, driver);
          const lock =
            placement.context.kind === 'read-only'
              ? await effects.checkoutWriteLock(placement.context.workspace, {
                  excludeSessionId: sessionId,
                })
              : undefined;
          if (lock) {
            return {
              ...snap,
              checkoutWriteLock: {
                active: true,
                readOnlyFallback: readOnlyFallbackMode(driver) !== undefined,
                ...lock,
              },
            };
          }
        } catch {
          // Advisory lock visibility only: never fail a snapshot read.
        }
      }
    }

    return snap;
  }

  function accepting() {
    if (closed) {
      throw new SessionError('SESSION_STORE_UNAVAILABLE', 'Session Runtime is stopping.');
    }
  }

  /**
   * Settles a detached Turn on positive evidence only: the Engine claim's own settlement, else
   * native-stop evidence (no process of the identity recorded before dispatch remains), which
   * first settles the claim through its lifecycle. "Cannot tell" and a live process stay unknown.
   * `patience` (aborted at close): nobody waits for the answer, so a busy project is waited for longer.
   */
  async function recover(
    candidate: EffectRecoveryCandidate,
    actor: string,
    requestId: string,
    patience?: AbortSignal,
  ) {
    const { nativeProcess, binding, ...identity } = candidate;
    if (active.has(candidate.turnId) || (binding !== undefined && !effects)) {
      throw new SessionError(
        'SESSION_RECOVERY_REQUIRED',
        'Execution is still attached or has no recovery evidence service.',
      );
    }

    const evidence = nativeProcess ? nativeStopEvidence(nativeProcess) : undefined;
    const claim =
      binding !== undefined
        ? {
            ...identity,
            binding,
            // A recorded process that may still run is never retired as not dispatched.
            nativeDispatched:
              identity.nativeDispatched || (evidence !== undefined && evidence !== 'stopped'),
          }
        : undefined;
    const receipt = claim ? await effects!.reconcile(claim, patience) : undefined;
    // An interrupted native-result receipt of a recorded process is this path's own claim
    // settlement, committed before a crash interrupted the Turn's settlement: finish it alike.
    let stopped =
      nativeProcess !== undefined &&
      receipt?.source === 'native-result' &&
      receipt.outcome === 'interrupted';
    if (!receipt && nativeProcess) {
      if (evidence !== 'stopped') {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          evidence === 'running'
            ? 'The agent process of this Turn is still running.'
            : 'Whether the agent process of this Turn stopped cannot be established.',
        );
      }

      if (claim) {
        await effects!.settleStopped(claim, patience);
      }

      stopped = true;
    }

    if (!receipt && !stopped) {
      throw new SessionError(
        'SESSION_RECOVERY_REQUIRED',
        'No positive Engine settlement evidence is available.',
      );
    }

    const { replayed, ...result } = await call<EffectReconciliation>({
      op: 'reconcile-effect',
      ...identity,
      ...(binding !== undefined ? { binding } : {}),
      actor,
      requestId,
      ...(stopped
        ? {
            source: 'native-stopped' as const,
            outcome: 'interrupted' as const,
            error: {
              code: 'PROCESS_STOPPED',
              message: 'The agent process stopped while its outcome was not recorded.',
            },
          }
        : { source: receipt!.source, outcome: receipt!.outcome }),
      recovered: true,
    });
    // Only the call that settled it says so: another try, or the same request, may have been first.
    if (result.reconciled && !replayed) {
      void turns.settled(identity, result.outcome);
    }

    return result;
  }

  /**
   * {@link recover} of one Turn that just detached unknown in this Runtime; no proof keeps it
   * unknown. Skipped once the Runtime is closing (startup recovery asks then): shutdown neither
   * waits for it nor reports what closing interrupted. Only a busy project is waited for, in the
   * background ({@link settleOnceFree}).
   */
  async function settleDetached(sessionId: string, turnId: string) {
    try {
      await recoverTurn(sessionId, turnId);
    } catch (error) {
      unsettled(error, sessionId, turnId, 'could not be settled when it ended.');
    }
  }

  /** {@link recover} of the Turn as it is now; nothing when it is settled or the Runtime closes. */
  async function recoverTurn(sessionId: string, turnId: string) {
    const [candidate] = await call<EffectRecoveryCandidate[]>({
      op: 'effect-candidates',
      sessionId,
      turnId,
    });
    if (candidate && !closed) {
      await recover(candidate, 'runtime-recovery', candidate.invocationId, closing.signal);
    }
  }

  /**
   * An automatic settlement failed. Missing proof remains unknown: Check outcome or startup recovery
   * asks again. A busy project says nothing about the proof, so it is asked again here.
   */
  function unsettled(error: unknown, sessionId: string, turnId: string, what: string) {
    if (closed) {
      return;
    }

    const busy = isProjectBusy(error);
    log?.warn(
      { ...failureDetails(error), sessionId, turnId, ...(busy ? { retrying: true } : {}) },
      'A Turn with an unknown outcome ' + what,
    );
    if (busy) {
      void settleOnceFree(sessionId, turnId, engineCode(error));
    }
  }

  /**
   * Asks for the settlement of a detached Turn again while the project is busy, with growing pauses,
   * until it is settled (also by Check outcome), another error answers or the Runtime closes. Its
   * claim holds the checkout meanwhile, so nothing starts there. It never rejects. `refusal` is the
   * code already logged: another one is logged once, and no refusal at every try.
   */
  async function settleOnceFree(sessionId: string, turnId: string, refusal: unknown) {
    const logged = new Set([refusal]);
    for (let pause = BUSY_PAUSE_MS; ; pause = Math.min(pause * 2, BUSY_PAUSE_MAX_MS)) {
      await delay(pause, undefined, { signal: closing.signal, ref: false }).catch(() => undefined);
      if (closed) {
        return;
      }

      try {
        await recoverTurn(sessionId, turnId);
      } catch (error) {
        if (isProjectBusy(error)) {
          const code = engineCode(error);
          if (!closed && !logged.has(code)) {
            logged.add(code);
            log?.warn(
              { ...failureDetails(error), sessionId, turnId, retrying: true },
              'A Turn with an unknown outcome still waits for the project to be free.',
            );
          }

          continue;
        }

        unsettled(error, sessionId, turnId, 'could not be settled once the project was free.');
      }

      return;
    }
  }

  return {
    store,
    telemetry,
    snapshot,
    describe: () => [...registry.values()][0]?.describe(),
    provider: (providerId: string) =>
      available ? registry.get(providerId)?.describe() : undefined,
    available: (providerId: string) =>
      available && registry.get(providerId)?.describe().readiness === 'ready',
    /** The providers enabled in this Runtime, ready or not. */
    providerIds: (): readonly string[] => (available ? [...registry.keys()] : []),
    /** Some enabled provider is ready now (its last known readiness; no discovery is run). */
    usable: () =>
      available && [...registry.values()].some((driver) => driver.describe().readiness === 'ready'),
    /**
     * The Sessions with an unsettled native Turn in the checkout at `root`, this run's and those an
     * earlier run left `unknown` (which never enter the in-process workspace occupancy).
     */
    unsettledTurnsIn: (root: string) => call<readonly string[]>({ op: 'checkout-turns', root }),
    /** Startup recovery: every detached Turn that positive evidence settles, without a click. */
    async recoverEffects() {
      let afterSession: string | undefined;
      while (!closed) {
        const candidates = await call<EffectRecoveryCandidate[]>({
          op: 'effect-candidates',
          afterSession,
        });
        if (!candidates.length) {
          break;
        }

        for (const candidate of candidates) {
          if (afterSession !== undefined && candidate.sessionId <= afterSession) {
            throw new SessionError(
              'SESSION_STORE_UNAVAILABLE',
              'Execution recovery cursor did not advance.',
            );
          }

          afterSession = candidate.sessionId;
          try {
            await recover(candidate, 'runtime-recovery', candidate.invocationId);
          } catch (error) {
            // Continue past it without redispatch.
            unsettled(
              error,
              candidate.sessionId,
              candidate.turnId,
              'could not be settled at startup.',
            );
          }
        }
      }
    },
    async reconcile(actor: string, sessionId: string, turnId: string, requestId: string) {
      accepting();
      const previous = await call<ReconcileTurnResult | undefined>({
        op: 'replay',
        actor,
        command: 'reconcile',
        scope: sessionId + ':' + turnId,
        requestId,
        input: { requestId },
      });
      if (previous) {
        return previous;
      }

      const [candidate] = await call<EffectRecoveryCandidate[]>({
        op: 'effect-candidates',
        sessionId,
        turnId,
      });
      if (!candidate) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'This Turn has no pending verifiable execution.',
        );
      }

      return recover(candidate, actor, requestId);
    },
    /**
     * The provider catalogue; read for a Session started in `specId`, a provider that cannot run in
     * that Specification's separate worktree is listed unavailable
     * (`SPECIFICATION_WORKTREE_UNSUPPORTED`), as its create and Turn start would refuse it.
     */
    async providers(specId?: string, options: { recheck?: boolean } = {}) {
      if (!available) {
        return [];
      }

      const drivers = [...registry.values()];
      const separate =
        specId !== undefined && drivers.some(checkoutBound) && (await inSeparateWorktree(specId));

      const catalogue = await Promise.all(
        drivers.map(async (driver) => {
          const withWorkspaceCapability = (descriptor: ProviderDescriptor): ProviderDescriptor => ({
            ...descriptor,
            capabilities: {
              ...descriptor.capabilities,
              sessionWorkspaces: !checkoutBound(driver),
            },
          });
          if (separate && checkoutBound(driver)) {
            return {
              ...withWorkspaceCapability(driver.describe()),
              readiness: 'unavailable' as const,
              reasonCode: 'SPECIFICATION_WORKTREE_UNSUPPORTED' as const,
              reason:
                "This provider runs only in the Runtime's own checkout and cannot work in this Specification's worktree.",
            };
          }

          try {
            if (driver.refresh) {
              await bounded((signal) => driver.refresh!(signal, options));
            }

            return withWorkspaceCapability(driver.describe());
          } catch {
            return {
              ...withWorkspaceCapability(driver.describe()),
              readiness: 'unavailable' as const,
              reason: 'Provider discovery could not be completed.',
            };
          }
        }),
      );
      // Read after the discovery, which verifies the accounts. An unread stop is not guessed here:
      // the start asks again.
      const stops = await limitStops(Date.now()).catch(() => []);

      return catalogue.map((descriptor): ProviderDescriptor => {
        const stop = stops.find((entry) => entry.providerId === descriptor.providerId);

        return stop
          ? { ...descriptor, startHeld: { cause: 'provider-limit', until: stop.resetsAt } }
          : descriptor;
      });
    },
    /**
     * Refuses a selection the provider cannot run now, with the provider's own reason, before
     * anything else exists (agent step execution checks this before the Engine starts an attempt).
     * `create` and `start` check the same again. A selection only: whether an agent may start on
     * the provider now is `assertStartable`.
     */
    async validate(
      selection: Invocation['selection'],
      association?: { readonly specId: string; readonly productCommands?: boolean },
    ): Promise<void> {
      accepting();
      if (!available) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'No Session provider is enabled.');
      }

      const driver = driverFor(selection.providerId);
      const checkout = association?.productCommands
        ? await checkoutOf(association.specId)
        : undefined;
      await validate(
        driver,
        selection,
        checkout !== undefined ? { productCommandsIn: checkout } : undefined,
      );
      if (association && checkoutBound(driver) && (await inSeparateWorktree(association.specId))) {
        throw worktreeProviderUnsupported();
      }
    },
    /** Refuses a start on a provider its own limit stops, before anything exists for the start. */
    async assertStartable(providerId: string): Promise<void> {
      accepting();
      await assertStartable(providerId);
    },
    /** `association` is written verbatim; only a Turn start reads it (execution workspace). */
    /** `options.sessionId` is in-process only (agent step execution): the Session's chosen id. */
    async create(
      actor: string,
      input: CreateSession,
      association?: AssociationWrite,
      options: { readonly sessionId?: string } = {},
    ): Promise<{ sessionId: string }> {
      input = Object.freeze(structuredClone(input));
      association = association && Object.freeze(structuredClone(association));
      accepting();
      const cached = await call<{ sessionId: string } | undefined>({
        op: 'replay',
        actor,
        command: 'create',
        scope: projectId,
        requestId: input.requestId,
        input: createFingerprint(input, association),
      });
      if (cached) {
        return cached;
      }

      if (!available) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'No Session provider is enabled.');
      }

      const driver = driverFor(input.providerId);
      await validate(driver, input);
      await assertStartable(input.providerId);
      if (association && checkoutBound(driver) && (await inSeparateWorktree(association.specId))) {
        throw worktreeProviderUnsupported();
      }

      return call({
        op: 'create',
        actor,
        input,
        ...(association ? { association } : {}),
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
      });
    },
    /**
     * Starts a Turn. `options` are in-process only (agent step execution): the Turn and invocation ids chosen
     * before the Turn exists and the agent attempt the Turn is bound to; such a Turn must write.
     */
    async start(
      actor: string,
      sessionId: string,
      input: StartTurn,
      options: TurnStartOptions = {},
    ): Promise<{ turnId: string }> {
      input = Object.freeze(structuredClone(input));
      accepting();
      const cached = await call<{ turnId: string } | undefined>({
        op: 'replay',
        actor,
        command: 'start',
        scope: sessionId,
        requestId: input.requestId,
        input,
      });
      if (cached) {
        return { turnId: cached.turnId };
      }

      if (!available) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'No Session provider is enabled.');
      }

      if (!input.message.trim() || utf8Bytes(input.message) > SessionLimits.messageBytes) {
        throw new SessionError('SESSION_INPUT_INVALID', 'A nonempty bounded message is required.');
      }

      const before = await snapshot(sessionId, actor);
      // Early refusal only; the store re-checks archive state inside the admission transaction.
      if (before.session.archivedAt) {
        throw new SessionError('SESSION_ARCHIVED', 'Archived Sessions are read-only.');
      }

      const inheritedProviderMode =
        before.session.providerModeId &&
        (input.mode === undefined || input.mode === before.session.mode)
          ? before.session.providerModeId
          : undefined;
      const selection = {
        providerId: before.session.providerId,
        mode: before.session.mode,
        ...(inheritedProviderMode ? { providerModeId: inheritedProviderMode } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.providerModeId ? { providerModeId: input.providerModeId } : {}),
        ...(before.session.modelId ? { modelId: before.session.modelId } : {}),
        ...(before.session.effort ? { effort: before.session.effort } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.effort ? { effort: input.effort } : {}),
      };
      const driver = driverFor(selection.providerId);
      await validate(driver, selection);
      await assertStartable(selection.providerId);
      let effectiveSelection: Invocation['selection'] = selection;
      let writing = isWritingSessionMode(effectiveSelection.mode);
      let readOnlyLock: Pick<CheckoutWriteLock, 'gitOperation'> | undefined;
      if (options.branchUpdate && (!writing || options.agentAttempt)) {
        throw new SessionError(
          'SESSION_INPUT_INVALID',
          'A branch update resolver Turn writes and belongs to no agent attempt.',
        );
      }

      const placement =
        selection.providerId === 'mock'
          ? { context: executionContext }
          : await sessionExecutionContext(sessionId, driver);
      const context = placement.context;
      if (
        writing &&
        !options.agentAttempt &&
        context.kind === 'read-only' &&
        effects?.checkoutWriteLock
      ) {
        const lock = await effects
          .checkoutWriteLock(context.workspace, { excludeSessionId: sessionId })
          .catch(() => undefined);
        const { gitOperation } = lock ?? {};
        // The resolver of SpecFlow's own update works on the merge; its claim proves that it is the one.
        if (lock && !(gitOperation && options.branchUpdate)) {
          if (options.mustWrite) {
            throw gitOperation
              ? gitOperationConflict(gitOperation, 'the agent could not save its work')
              : new SessionError(
                  'TURN_CONFLICT',
                  'Another agent works in this checkout, so this one cannot save its work now.',
                );
          }

          const fallback = readOnlyFallbackMode(driver);
          if (!fallback) {
            throw gitOperation
              ? gitOperationConflict(gitOperation, 'this provider has no read-only mode')
              : new SessionError(
                  'TURN_CONFLICT',
                  'Another writer holds this checkout, and this provider does not support read-only mode.',
                  { reason: 'checkout-write-locked-no-readonly' },
                );
          }

          effectiveSelection = {
            providerId: selection.providerId,
            mode: fallback.mode,
            ...(fallback.providerModeId ? { providerModeId: fallback.providerModeId } : {}),
            ...(selection.modelId ? { modelId: selection.modelId } : {}),
            ...(selection.effort ? { effort: selection.effort } : {}),
          };
          await validate(driver, effectiveSelection);
          writing = false;
          readOnlyLock = lock;
        }
      }

      // Held until the Turn's execution ends; released at once when it never starts.
      const turnHold = await beginTurnIn(placement.resolved, sessionId);
      let handedOver = false;
      try {
        const native = effectiveSelection.providerId !== 'mock' && context.kind === 'read-only';
        const nativeScope = driver.contextScope?.();
        const binding =
          writing && context.kind === 'read-only'
            ? executionBinding(
                sessionId,
                input.requestId,
                effectiveSelection,
                nativeScope ?? '',
                context.workspaceIdentity!,
              )
            : undefined;
        const admitted = await call<StartAdmission>({
          op: 'start',
          actor,
          sessionId,
          input,
          effectiveMode: effectiveSelection.mode,
          ...(effectiveSelection.providerModeId
            ? { effectiveProviderModeId: effectiveSelection.providerModeId }
            : {}),
          ...(readOnlyLock ? { readOnlyFallback: true as const } : {}),
          ...(native
            ? {
                nativeWorkspace: context.workspace,
                nativeScope,
                nativeContextMode: driver.nativeContextMode ?? 'reserved',
                nativeWorkspaceIdentity: context.workspaceIdentity,
              }
            : {}),
          ...(binding ? { effectBinding: binding } : {}),
          ...(options.ids ? { ids: options.ids } : {}),
          ...(options.origin ? { origin: options.origin } : {}),
          ...(options.ownerMessages?.length
            ? { ownerMessages: options.ownerMessages.map((message) => ({ ...message })) }
            : {}),
          ...(options.briefDelivery
            ? {
                briefDelivery: {
                  basis: options.briefDelivery.basis,
                  sections: options.briefDelivery.sections.map((entry) => ({ ...entry })),
                },
              }
            : {}),
          execution: {
            origin: options.executionOrigin ?? 'manual',
            initiator: actor,
          },
        });
        if (!admitted.fresh) {
          return { turnId: admitted.turnId };
        }

        if (closed) {
          return { turnId: admitted.turnId };
        }

        const specId = placement.resolved?.specId ?? options.origin?.specId;
        const turn: SessionTurn = {
          sessionId,
          turnId: admitted.turnId,
          ...(specId !== undefined ? { specId } : {}),
          ...(options.origin?.task ? { taskId: options.origin.task.id } : {}),
          ...(options.agentAttempt ? { attemptId: options.agentAttempt.attemptId } : {}),
        };
        const controller = new AbortController();
        const readers: ActiveInvocation['readers'] = new Map();
        let seq = 0,
          tail = Promise.resolve();
        let uncertain = false;
        const emit = async (reported: DriverFact) => {
          // Whatever the provider reports, nothing shaped like an agent capability is stored.
          const fact = redactFact(reported, redactAgentCapabilityShapes);
          validateDriverFact(fact);
          if (fact.kind === 'text' && utf8Bytes(fact.text) > SessionLimits.chunkBytes) {
            throw new SessionError(
              'SESSION_PAYLOAD_TOO_LARGE',
              'Driver text chunk exceeds budget.',
            );
          }

          const extraQuestions =
            fact.kind === 'interaction' && fact.interaction.kind === 'question'
              ? (fact.interaction.additionalQuestions?.length ?? 0)
              : 0;
          if (
            utf8Bytes(JSON.stringify(fact)) >
            SessionLimits.eventBytes + extraQuestions * QUESTION_ITEM_BYTES
          ) {
            throw new SessionError('SESSION_PAYLOAD_TOO_LARGE', 'Driver fact exceeds budget.');
          }

          const operation = tail.then(async () => {
            const next = seq + 1;
            const origin =
              fact.kind === 'owner-message' ? readers.get(fact.key)?.origin : undefined;
            const accepted = await persistFact(
              {
                op: 'fact',
                sessionId,
                turnId: admitted.turnId,
                invocationId: admitted.invocationId,
                driverSeq: next,
                fact,
                ...(origin ? { origin } : {}),
              },
              selection.providerId,
              driver,
            );
            // A replayed lost fact may already be committed despite a lost acknowledgement.
            if (fact.kind === 'lost') {
              uncertain = true;
            }

            if (accepted && fact.kind === 'outcome') {
              uncertain = false;
            }

            seq = next;
            if (fact.kind === 'interaction') {
              turns.asks(turn);
            }

            if (fact.kind === 'owner-message') {
              // Delivered: the conversation's entry (its id is the message's) is the durable proof,
              // committed first; the sender's record follows, and a restart in between is reconciled
              // from that entry, so a delivered message is never sent again.
              const reader = readers.get(fact.key);
              readers.delete(fact.key);
              await reader?.onRead().catch(() => undefined);
            }
          });
          tail = operation.catch(() => undefined);
          await operation;
        };

        const live: ActiveInvocation = {
          sessionId,
          invocationId: admitted.invocationId,
          controller,
          emit,
          readers,
          admitted: Promise.withResolvers<void>(),
          done: Promise.resolve(),
        };
        active.set(admitted.turnId, live);
        const ended = new AbortController();
        handedOver = true;
        live.done = (async () => {
          try {
            const note: WriteAccessNote | undefined = readOnlyLock
              ? { access: 'read-only', ...readOnlyLock }
              : admitted.writingRestored
                ? { access: 'writing-restored' }
                : undefined;
            if (note) {
              await publishWriteAccessNote(note, emit);
            }

            const webAllowed = await mayUseWeb(sessionId);
            const invocation: Invocation = {
              sessionId,
              turnId: admitted.turnId,
              invocationId: admitted.invocationId,
              // The stored request stays the owner's own words; only the provider gets the note.
              request: note
                ? { ...input, message: withWriteAccessNote(note, input.message) }
                : input,
              selection: effectiveSelection,
              executionContext:
                effectiveSelection.providerId === 'mock' ? { kind: 'no-effects' } : context,
              webAllowed,
              ...(artifacts
                ? {
                    artifacts: artifacts.forTurn({
                      sessionId,
                      turnId: admitted.turnId,
                      invocationId: admitted.invocationId,
                      ...(effectiveSelection.modelId
                        ? { modelId: effectiveSelection.modelId }
                        : {}),
                      ...(context.kind !== 'no-effects' ? { workspace: context.workspace } : {}),
                      webAllowed,
                      ended: ended.signal,
                    }),
                  }
                : {}),
              ...(admitted.providerContext
                ? {
                    providerContext: admitted.providerContext,
                    recordProcess: async (identity) => {
                      await call({
                        op: 'process-identity',
                        sessionId,
                        turnId: admitted.turnId,
                        invocationId: admitted.invocationId,
                        identity,
                      });
                    },
                    beforeDispatch: async () => {
                      await call({
                        op: 'dispatch-intent',
                        sessionId,
                        turnId: admitted.turnId,
                        invocationId: admitted.invocationId,
                      });
                    },
                  }
                : {}),
            };
            if (writing) {
              const managed = createManagedInvocation({
                invocation,
                binding: binding!,
                driver,
                effects: effects!,
                ...(invocationCapabilities ? { capabilities: invocationCapabilities } : {}),
                ...(options.agentAttempt ? { agentAttempt: options.agentAttempt } : {}),
                ...(options.branchUpdate ? { branchUpdate: options.branchUpdate } : {}),
                ...(options.admissible ? { admissible: options.admissible } : {}),
                ...(options.agentPermissions ? { permissions: options.agentPermissions } : {}),
                onAdmitted: live.admitted.resolve,
                signal: controller.signal,
                closing: closing.signal,
                stop: () => controller.abort('persistence-loss'),
                persist: emit,
                ...(log ? { log } : {}),
                finalize: async (result, source, recovered = false) => {
                  await call({
                    op: 'reconcile-effect',
                    sessionId,
                    turnId: admitted.turnId,
                    invocationId: admitted.invocationId,
                    binding: binding!,
                    actor: 'runtime-execution',
                    requestId: admitted.invocationId,
                    source,
                    outcome: result.outcome,
                    ...(result.error ? { error: result.error } : {}),
                    ...(result.limitId !== undefined ? { limitId: result.limitId } : {}),
                    recovered,
                  });
                },
              });
              live.operation = managed;
              live.emit = managed.emit;
              await managed.done;

              return;
            }

            live.admitted.resolve();
            live.operation = driver.start(invocation, emit, controller.signal);
            await live.operation.done;
            // A transport ending is not evidence that a previously lost operation settled.
            if (uncertain) {
              return;
            }

            // A settled read-only operation without protocol outcome is interrupted, never invented success.
            await emit({
              kind: 'outcome',
              outcome: 'interrupted',
              error: {
                code: 'INTERRUPTED',
                message: 'Provider operation ended without a terminal outcome.',
              },
            });
          } catch (error) {
            if (writing) {
              await emit({
                kind: 'lost',
                message: 'Agent lifecycle persistence requires recovery.',
              }).catch(() => undefined);

              return;
            }

            if (uncertain) {
              return;
            }

            if (
              error instanceof SessionError &&
              ['SESSION_STORE_BUSY', 'SESSION_STORE_UNAVAILABLE'].includes(error.code)
            ) {
              // A storage failure says nothing about the provider's execution outcome.
              // If this final write also fails, retain the nonterminal record for restart recovery.
              uncertain = true;
              await emit({
                kind: 'lost',
                message: 'Provider lifecycle persistence could not be confirmed.',
              });

              return;
            }

            await emit({
              kind: 'outcome',
              ...(controller.signal.aborted
                ? stoppedOutcome(controller.signal.reason)
                : {
                    outcome: 'failed' as const,
                    error: {
                      code: 'PROVIDER_FAILED',
                      message:
                        error instanceof SessionError
                          ? error.message
                          : 'Provider operation failed.',
                      // A stable reason the client can word itself (e.g. the policy check).
                      ...(error instanceof SessionError && error.details?.reason
                        ? { reason: error.details.reason }
                        : {}),
                    },
                  }),
            });
          } finally {
            live.admitted.resolve();
            ended.abort();
            turnHold?.end();
            turns.ending(admitted.turnId);
            if (active.get(admitted.turnId) === live) {
              active.delete(admitted.turnId);
            }

            // A write Turn left unknown is settled at once when the evidence Check outcome uses
            // already proves it (ADR 0027), e.g. a claim admission that failed before any provider
            // process existed; otherwise it stays unknown, as startup recovery would leave it.
            if (writing && uncertain && !closed) {
              await settleDetached(sessionId, admitted.turnId);
            }

            await turns.ended(turn);
          }
        })();
        // Store errors must not become unhandled rejection; lifecycle remains recoverable on disk.
        void live.done.catch(() => undefined);
        turns.started(turn);

        return { turnId: admitted.turnId };
      } finally {
        if (!handedOver) {
          turnHold?.end();
        }
      }
    },
    /** Whether the provider's running Turns take an owner message (`SessionDriver.supportsTurnInput`). */
    acceptsTurnInput(providerId: string): boolean {
      return available && registry.get(providerId)?.supportsTurnInput === true;
    },
    /**
     * In-process only (agent step execution): writes an owner message into the running Turn
     * `turnId`, which the agent reads at its next step; `onRead` runs once it did, before the
     * conversation records the message as the owner's. Refused (`TURN_CONFLICT`, reason
     * `turn-input-closed`) when the Turn is not running in this process or takes no more input.
     */
    async deliver(
      sessionId: string,
      turnId: string,
      { origin, ...message }: OwnerMessage,
      onRead: () => Promise<void>,
    ): Promise<void> {
      accepting();
      const live = active.get(turnId);
      if (
        live?.sessionId !== sessionId ||
        !live.operation?.input ||
        live.controller.signal.aborted
      ) {
        throw inputClosed();
      }

      live.readers.set(message.messageId, { ...(origin ? { origin } : {}), onRead });
      try {
        await live.operation.input(message);
      } catch {
        live.readers.delete(message.messageId);

        throw inputClosed();
      }
    },
    /**
     * In-process only: resolves once the Turn `turnId` running in this process ended (its settlement
     * recorded), with whether it was stopped (cancelled, or the Runtime shut down). `undefined`: it
     * is not running in this process.
     */
    turnEnded(turnId: string): Promise<{ readonly stopped: boolean }> | undefined {
      const live = active.get(turnId);

      return live?.done.then(
        () => ({ stopped: live.controller.signal.aborted }),
        () => ({ stopped: live.controller.signal.aborted }),
      );
    },
    /**
     * In-process only: resolves once the Turn `turnId` holds the checkout it writes in, or ended without
     * it. `start` answers before that. At once for a read-only Turn and one not running in this process.
     */
    async turnAdmitted(turnId: string): Promise<void> {
      await active.get(turnId)?.admitted.promise;
    },
    /** Whether the Session's conversation has the entry `entryId` (an owner message's delivery). */
    hasEntry: (sessionId: string, entryId: string) =>
      call<boolean>({ op: 'has-entry', sessionId, entryId }),
    /** The Session's home Specification (`undefined`: a standalone Session). */
    async homeSpecOf(sessionId: string): Promise<string | undefined> {
      return (await call<{ specId?: string }>({ op: 'identity', sessionId })).specId;
    },
    /**
     * Whether this Runtime runs the invocation now. An execution claim of an invocation it does not
     * run (a crash left it `admitted` or `dispatched`) waits for its Session's recovery.
     */
    runsInvocation: (invocationId: string) =>
      [...active.values()].some((live) => live.invocationId === invocationId),
    /** Whether a Session with this id exists. */
    hasSession: (sessionId: string) => call<boolean>({ op: 'has-session', sessionId }),
    /**
     * How full the Session's context was at its last recorded observation, when its provider
     * reported it. Reads the store only; a telemetry read that fails is no answer, never an error.
     */
    async contextFill(
      sessionId: string,
    ): Promise<{ readonly occupiedTokens: number; readonly capacityTokens: number } | undefined> {
      const reading = await telemetry.snapshot(sessionId).then(
        (snap) => snap.context,
        () => undefined,
      );
      if (reading === undefined || reading.status === 'unavailable') {
        return undefined;
      }

      const { occupiedTokens, capacityTokens } = reading.value;

      return occupiedTokens !== undefined && capacityTokens
        ? { occupiedTokens, capacityTokens }
        : undefined;
    },
    /**
     * One store read for an agent attempt's Turn: whether its Session exists and, once the Turn
     * ended, how the Session recorded it (outcome, error, and `stopRequested` when a stop request
     * asked for it). No `ending` while it has not ended, its outcome is unknown, or it is not there.
     * `reportedModel`: the model the provider said the Turn runs on, when it said one.
     */
    turnEnding: readTurnEnding,
    /** The providers their own limit still stops at `now` (local store, no provider is asked). */
    limitStops,
    /** The owner's check of a provider's limit and their permission to start in spite of it. */
    limitChecks,
    /** Whether the Session has the Turn `turnId` (a Turn start that may have been admitted). */
    hasTurn: (sessionId: string, turnId: string) =>
      call<boolean>({ op: 'has-turn', sessionId, turnId }),
    /**
     * The questions of the Turn `turnId` the owner answered whose answers never reached the agent
     * (the Turn ended before the native batch was answered), in the order asked.
     */
    /**
     * The brief sections SpecFlow delivered into the native conversation the Session's next Turn
     * resumes (none when it starts a new one), with the registry state they were read at.
     */
    briefDeliveries: (sessionId: string) =>
      call<BriefDeliveries>({ op: 'brief-deliveries', sessionId }),
    undeliveredAnswers: (sessionId: string, turnId: string) =>
      call<NonNullable<WorkSummary['question']>[]>({
        op: 'undelivered-answers',
        sessionId,
        turnId,
      }),
    /** In-process workflow orchestration only: adds Tasks of its home Specification to a Session. */
    async associateTasks(sessionId: string, specId: string, taskIds: readonly string[]) {
      accepting();
      await call({
        op: 'associate-tasks',
        sessionId,
        specId,
        taskIds: [...taskIds],
        origin: 'workflow',
      });
    },
    async cancel(actor: string, sessionId: string, turnId: string, requestId: string) {
      accepting();
      await call({ op: 'cancel', actor, sessionId, turnId, requestId });
      active.get(turnId)?.controller.abort();

      return { turnId };
    },
    async respond(
      actor: string,
      sessionId: string,
      interactionId: string,
      input: RespondInteraction,
    ) {
      accepting();
      if (
        input.kind === 'question' &&
        [input.answer, ...(input.additionalAnswers ?? [])].some(
          (answer) => utf8Bytes(answer.text ?? '') > 16384,
        )
      ) {
        throw new SessionError('INTERACTION_RESPONSE_INVALID', 'Answer exceeds byte budget.');
      }

      const result = await call<{
        turnId: string;
        interactionId: string;
        fresh: boolean;
        nativeKey: string;
      }>({ op: 'respond', actor, sessionId, interactionId, input });
      if (result.fresh) {
        const live = active.get(result.turnId);
        if (!live?.operation) {
          // Admission is durable, but no transport acknowledged delivery. Never resend it.
          throw new SessionError('INTERACTION_EXPIRED', 'Live operation has ended.');
        }

        try {
          const delivery = await live.operation.respond(result.nativeKey, input);
          if (delivery.deliveredKeys.length) {
            await call({
              op: 'response-delivered',
              sessionId,
              turnId: result.turnId,
              invocationId: live.invocationId,
              nativeKeys: delivery.deliveredKeys,
            });
          }
        } catch {
          await live.emit({
            kind: 'lost',
            message: 'Provider interaction continuation is unavailable.',
          });
        }
      }

      return { turnId: result.turnId, interactionId };
    },
    /**
     * The agent attempt of the Session changed outside its Turn's own events: open pages read it again.
     * `taskChangeOpen` reads whether its agent waits for the answer to a change of its Task, which the
     * lists show; `asks`: it asked in this Turn. Read when it is said, one after another in a Session,
     * so the last word is the newest state. It only informs, so it never fails.
     */
    attemptChanged(
      sessionId: string,
      taskChangeOpen: () => Promise<boolean>,
      asks?: SessionTurn,
    ): Promise<void> {
      const said = (announcing.get(sessionId) ?? Promise.resolve())
        .then(async () => {
          const open = await taskChangeOpen();
          await call({ op: 'announce', sessionId, taskChangeOpen: open });
          if (asks && open) {
            turns.asks(asks);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (announcing.get(sessionId) === said) {
            announcing.delete(sessionId);
          }
        });
      announcing.set(sessionId, said);

      return said;
    },
    async rename(actor: string, sessionId: string, input: RenameSession) {
      accepting();

      return call<SessionView>({ op: 'rename', actor, sessionId, input });
    },
    async selectMode(actor: string, sessionId: string, input: SelectSessionMode) {
      accepting();
      const current = await snapshot(sessionId, actor);
      await validate(driverFor(current.session.providerId), {
        providerId: current.session.providerId,
        mode: input.mode,
        providerModeId: input.providerModeId,
        ...(current.session.modelId ? { modelId: current.session.modelId } : {}),
        ...(current.session.effort ? { effort: current.session.effort } : {}),
      });

      return call<SessionView>({ op: 'select-mode', actor, sessionId, input });
    },
    async archive(actor: string, sessionId: string, input: ArchiveSession) {
      accepting();

      return call<SessionView>({ op: 'archive', actor, sessionId, input });
    },
    async unarchive(actor: string, sessionId: string, input: ArchiveSession) {
      accepting();

      return call<SessionView>({ op: 'unarchive', actor, sessionId, input });
    },
    async notificationContext(
      sessionId: string,
      turnId?: string,
    ): Promise<SessionNotificationContext> {
      accepting();

      return call<SessionNotificationContext>({
        op: 'notification-context',
        sessionId,
        ...(turnId !== undefined ? { turnId } : {}),
      });
    },
    async pendingNotificationInteractions(): Promise<readonly PendingNotificationInteraction[]> {
      accepting();

      return call<readonly PendingNotificationInteraction[]>({
        op: 'pending-notification-interactions',
      });
    },
    /** Hard delete of Runtime-owned rows; Engine records and native transcripts are kept. */
    async remove(sessionId: string): Promise<void> {
      accepting();
      for (const [turnId, live] of active) {
        if (live.sessionId === sessionId) {
          throw new SessionError(
            'TURN_CONFLICT',
            'A live invocation of this Session has not settled.',
            { turnId },
          );
        }
      }

      await call({ op: 'delete', sessionId });
      // Unused content is no reason to say the deletion failed: the next start sweeps it again.
      void artifacts?.sweep().catch(() => undefined);
    },
    async close() {
      if (closed) {
        return;
      }

      closed = true;
      closing.abort();
      // A provider's background discovery (its probe runs in the workspace) ends with the Runtime.
      const driversClosing = Promise.all(
        driverList.map((driver) =>
          driver.close ? driver.close().catch(() => undefined) : Promise.resolve(),
        ),
      );
      const telemetryClosing = telemetry.close();
      void telemetryClosing.catch(() => undefined);
      for (const live of active.values()) {
        live.controller.abort('shutdown');
      }

      const timeout = new AbortController();
      try {
        await telemetryClosing;
        await Promise.race([
          Promise.all([...active.values()].map((live) => live.done)).then(() => driversClosing),
          delay(5000, undefined, { signal: timeout.signal }).then(() => {
            throw new SessionError(
              'SESSION_RECOVERY_REQUIRED',
              'Provider shutdown could not be settled.',
            );
          }),
        ]);
        await store.close();
      } catch (error) {
        await store.abandon();

        throw error;
      } finally {
        timeout.abort();
      }
    },
  };
}

export type SessionCoordinator = ReturnType<typeof createSessionCoordinator>;
