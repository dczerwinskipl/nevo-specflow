import { workModeFor } from '@nevo/specflow-contracts/sessions';
import type { SessionSelection } from '@nevo/specflow-contracts/workflow';
import {
  BranchUpdateError,
  abortBranchUpdate,
  readBranchUpdateStatus,
  readBranchUpdateTurn,
  recordBranchUpdateResolver,
  type BranchUpdateAbortReport,
  type BranchUpdateOperationView,
  type BranchUpdateStatus,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { derivedId } from '../../agent-execution';
import { SessionError, type SessionCoordinator } from '../../sessions';
import { resolverBrief } from './brief';

/** What Resolve with agent and Stop agent & abort use of the Session coordinator. */
export type BranchUpdateSessions = Pick<
  SessionCoordinator,
  | 'provider'
  | 'validate'
  | 'create'
  | 'start'
  | 'cancel'
  | 'snapshot'
  | 'hasSession'
  | 'homeSpecOf'
  | 'turnEnded'
>;

/** The Engine operations the resolver composes (a port, so tests replace them). */
export interface BranchUpdateEnginePort {
  readonly status: (specId: string) => Promise<BranchUpdateStatus>;
  readonly recordResolver: (input: {
    readonly specId: string;
    readonly operationId: string;
    readonly sessionId: string;
  }) => Promise<BranchUpdateOperationView>;
  /** The agent Turn whose execution claim holds the update's checkout now, if any. */
  readonly turn: (input: {
    readonly specId: string;
    readonly operationId: string;
  }) => ReturnType<typeof readBranchUpdateTurn>;
  readonly abort: (input: {
    readonly specId: string;
    readonly operationId: string;
    readonly confirmDestructive?: boolean;
  }) => Promise<BranchUpdateAbortReport>;
}

export function engineBranchUpdatePort(engine: SpecFlowEngine): BranchUpdateEnginePort {
  return {
    status: (specId) => readBranchUpdateStatus(engine, specId),
    recordResolver: (input) => recordBranchUpdateResolver(engine, input),
    turn: (input) => readBranchUpdateTurn(engine, input),
    abort: (input) => abortBranchUpdate(engine, input),
  };
}

export interface ResolveWithAgentRequest {
  readonly specId: string;
  readonly operationId: string;
  /** The caller's principal, as the Session routes name it. */
  readonly principal: string;
  readonly requestId: string;
  readonly session: SessionSelection;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly message?: string;
}

export interface ResolveWithAgentResult {
  readonly operation: BranchUpdateOperationView;
  readonly sessionId: string;
  readonly turnId: string;
  readonly session: 'fresh' | 'reuse';
}

/** How long Stop agent & abort waits for positive evidence that the Turn ended. */
export const STOP_WAIT_MS = 30_000;
const STOP_POLL_MS = 250;

const refuse = (
  code: ConstructorParameters<typeof BranchUpdateError>[0],
  message: string,
  details?: Readonly<Record<string, unknown>>,
): BranchUpdateError => new BranchUpdateError(code, message, details);

const timerSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Resolve with agent (§8, owner decision Q0 A) and Stop agent & abort (§8.1, option C) of a branch
 * update waiting in `conflicts`. Both compose existing contracts: an ordinary Session of the
 * Specification runs a Turn bound to the update (its claim names the operation), and the stop is the
 * Session's own Turn stop followed by the Engine's Abort once the Turn's claim is released.
 */
export function createBranchUpdateResolver(dependencies: {
  readonly port: BranchUpdateEnginePort;
  readonly sessions: () => BranchUpdateSessions | undefined;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly stopWaitMs?: number;
}) {
  const { port } = dependencies;
  const sleep = dependencies.sleep ?? timerSleep;
  const now = dependencies.now ?? Date.now;
  const stopWaitMs = dependencies.stopWaitMs ?? STOP_WAIT_MS;
  /** Updates whose resolver Turn is being stopped: every repository-changing action waits. */
  const stopping = new Set<string>();

  function assertNotStopping(operationId: string): void {
    if (stopping.has(operationId)) {
      throw refuse(
        'BRANCH_UPDATE_BUSY',
        "The agent's Turn is being stopped before the update is aborted: wait until it has finished.",
        { reason: 'stopping' },
      );
    }
  }

  function sessionsOrRefuse(): BranchUpdateSessions {
    const sessions = dependencies.sessions();
    if (!sessions) {
      throw refuse(
        'BRANCH_UPDATE_UNAVAILABLE',
        'This Runtime runs no agent Sessions: resolve the conflicts yourself, then Continue.',
        { reason: 'sessions-unavailable' },
      );
    }

    return sessions;
  }

  /** The open update `operationId`, waiting in `conflicts` with Git agreeing. */
  async function waitingUpdate(
    specId: string,
    operationId: string,
  ): Promise<BranchUpdateOperationView> {
    const status = await port.status(specId);
    if (status.kind !== 'operation' || status.operation.operationId !== operationId) {
      throw refuse('BRANCH_UPDATE_NOT_FOUND', 'There is no such open branch update.');
    }

    if (status.operation.stage !== 'conflicts') {
      throw refuse(
        'BRANCH_UPDATE_STATE_INVALID',
        `The branch update is ${status.operation.stage}, not waiting for its conflicts.`,
        { stage: status.operation.stage },
      );
    }

    if (status.observed !== undefined) {
      throw refuse(
        'BRANCH_UPDATE_STATE_INVALID',
        'Git shows another state than the update expects: check it again (Recover) first.',
        { reason: 'git-changed', stage: status.operation.stage },
      );
    }

    return status.operation;
  }

  async function validated(
    sessions: BranchUpdateSessions,
    selection: Parameters<BranchUpdateSessions['validate']>[0],
    specId: string,
  ): Promise<void> {
    try {
      await sessions.validate(selection, { specId });
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      throw refuse(
        'BRANCH_UPDATE_UNAVAILABLE',
        `The agent cannot run: ${error.message} Choose another provider or model.`,
        { reason: 'provider-not-ready' },
      );
    }
  }

  /** The Session the Turn runs in: checked (and for a new one, created) before the update changes. */
  async function sessionFor(
    sessions: BranchUpdateSessions,
    request: ResolveWithAgentRequest,
    operation: BranchUpdateOperationView,
  ): Promise<{ readonly sessionId: string; readonly fresh: boolean }> {
    if (request.session.kind === 'reuse') {
      const { sessionId } = request.session;
      if (
        !(await sessions.hasSession(sessionId)) ||
        (await sessions.homeSpecOf(sessionId)) !== request.specId
      ) {
        throw refuse(
          'BRANCH_UPDATE_INVALID',
          'The Session is not a Session of this Specification: choose one of its Sessions or a new one.',
          { reason: 'session-not-of-specification' },
        );
      }

      const { session, activeTurn } = await sessions.snapshot(sessionId, request.principal);
      if (session.archivedAt !== undefined) {
        throw refuse('BRANCH_UPDATE_INVALID', 'The Session is archived: choose another one.', {
          reason: 'session-archived',
        });
      }

      if (activeTurn !== undefined) {
        throw refuse(
          'BRANCH_UPDATE_BUSY',
          'The Session is running a Turn: wait for it to end, or choose another Session.',
          { reason: 'session-busy' },
        );
      }

      await validated(
        sessions,
        {
          providerId: session.providerId,
          mode: 'workspace-write',
          ...(session.providerModeId ? { providerModeId: session.providerModeId } : {}),
          ...((request.model ?? session.modelId)
            ? { modelId: (request.model ?? session.modelId)! }
            : {}),
          ...((request.effort ?? session.effort)
            ? { effort: (request.effort ?? session.effort)! }
            : {}),
        },
        request.specId,
      );

      return { sessionId, fresh: false };
    }

    if (request.provider === undefined) {
      throw refuse(
        'BRANCH_UPDATE_INVALID',
        'A new Session needs a provider: choose the agent that resolves the conflicts.',
        { reason: 'provider-required' },
      );
    }

    const mode = request.model
      ? workModeFor(sessions.provider(request.provider), request.model)
      : undefined;
    const selection = {
      providerId: request.provider,
      mode: 'workspace-write' as const,
      ...(mode ? { providerModeId: mode.providerModeId } : {}),
      ...(request.model !== undefined ? { modelId: request.model } : {}),
      ...(request.effort !== undefined ? { effort: request.effort } : {}),
    };
    await validated(sessions, selection, request.specId);
    const sessionId = derivedId(request.requestId, 'session');
    if (!(await sessions.hasSession(sessionId))) {
      await sessions.create(
        request.principal,
        {
          requestId: derivedId(request.requestId, 'session-request'),
          ...selection,
          title: `Resolve conflicts: ${operation.integration.branch} into ${operation.branch}`,
        },
        { specId: request.specId, taskIds: [], origin: 'user' },
        { sessionId },
      );
    }

    return { sessionId, fresh: true };
  }

  /**
   * Resolve with agent: records the Session as the update's resolver (from then on its Turns bound
   * to the update are admitted in the checkout) and starts a Turn with SpecFlow's brief. The Turn's
   * admission records its provider and model on the update in the same locked section.
   */
  async function resolveWithAgent(
    request: ResolveWithAgentRequest,
  ): Promise<ResolveWithAgentResult> {
    assertNotStopping(request.operationId);
    const sessions = sessionsOrRefuse();
    const waiting = await waitingUpdate(request.specId, request.operationId);
    const { sessionId, fresh } = await sessionFor(sessions, request, waiting);
    const operation = await port.recordResolver({
      specId: request.specId,
      operationId: request.operationId,
      sessionId,
    });
    assertNotStopping(request.operationId);
    const turnId = derivedId(request.requestId, 'turn');
    await sessions.start(
      request.principal,
      sessionId,
      {
        requestId: derivedId(request.requestId, 'turn-request'),
        message: resolverBrief(operation, request.message),
        mode: 'workspace-write',
        ...(!fresh && request.model !== undefined ? { modelId: request.model } : {}),
        ...(!fresh && request.effort !== undefined ? { effort: request.effort } : {}),
      },
      {
        ids: { turnId, invocationId: derivedId(request.requestId, 'invocation') },
        branchUpdate: { operationId: request.operationId },
      },
    );

    return { operation, sessionId, turnId, session: fresh ? 'fresh' : 'reuse' };
  }

  /**
   * Stop agent & abort (§8.1, option C): the Session's own Turn stop, then positive evidence that
   * the Turn ended and its execution claim on the checkout was released, then the Engine's Abort.
   * Without that evidence within the wait it refuses (`turn-not-stopped`) and the update stays open:
   * the Session's Check outcome settles the Turn, then Abort (or this again) runs. A Turn another
   * Runtime process runs gives no in-process end signal (`turnEnded` is undefined): then only the
   * claim is polled until the deadline, which is accepted (owner decision on #264 stage 2).
   */
  async function stopAndAbort(request: {
    readonly specId: string;
    readonly operationId: string;
    readonly principal: string;
    readonly requestId: string;
    readonly confirmDestructive?: boolean;
  }): Promise<BranchUpdateAbortReport> {
    assertNotStopping(request.operationId);
    const id = { specId: request.specId, operationId: request.operationId };
    const abort = () =>
      port.abort({
        ...id,
        ...(request.confirmDestructive !== undefined
          ? { confirmDestructive: request.confirmDestructive }
          : {}),
      });
    const holder = await port.turn(id);
    if (holder === undefined) {
      return abort();
    }

    if (holder.phase === 'unknown') {
      throw refuse(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        "The agent's last Turn ended without a verified outcome: open its Session and use Check outcome, then abort.",
        { reason: 'turn-outcome-unknown', holder },
      );
    }

    const sessions = sessionsOrRefuse();
    stopping.add(request.operationId);
    try {
      const sessionId = holder.ownerId;
      const { activeTurn } = await sessions.snapshot(sessionId, request.principal);
      if (activeTurn !== undefined) {
        await sessions.cancel(
          request.principal,
          sessionId,
          activeTurn.turnId,
          derivedId(request.requestId, 'stop'),
        );
      }

      const deadline = now() + stopWaitMs;
      const ended = activeTurn ? sessions.turnEnded(activeTurn.turnId) : undefined;
      if (ended) {
        await Promise.race([ended, sleep(stopWaitMs)]);
      }

      // Positive evidence: no execution claim holds the checkout any more.
      let still = await port.turn(id);
      while (still !== undefined && still.phase !== 'unknown' && now() < deadline) {
        await sleep(STOP_POLL_MS);
        still = await port.turn(id);
      }

      if (still !== undefined) {
        throw refuse(
          'BRANCH_UPDATE_ABORT_BLOCKED',
          still.phase === 'unknown'
            ? "The agent's Turn ended without a verified outcome: open its Session and use Check outcome, then abort."
            : "The agent's Turn did not confirm that it stopped. The update stays open: open its Session and use Check outcome, then abort.",
          { reason: 'turn-not-stopped', holder: still },
        );
      }

      return await abort();
    } finally {
      stopping.delete(request.operationId);
    }
  }

  return {
    resolveWithAgent,
    stopAndAbort,
    /** Refuses `BRANCH_UPDATE_BUSY` (`stopping`) while the update's resolver Turn is being stopped. */
    assertNotStopping,
  };
}

export type BranchUpdateResolver = ReturnType<typeof createBranchUpdateResolver>;
