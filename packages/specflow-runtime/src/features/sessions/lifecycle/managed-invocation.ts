import { AGENT_GIT_ENVIRONMENT } from './agent-git-environment';
import type { NoticeSeverity, TurnStop } from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../persistence/protocol';
import type { Invocation, SessionDriver, ProviderOperation, EmitFact } from '../providers/driver';
import { validateDriverFact } from '../providers/facts';
import { SessionError } from '../errors';
import { stoppedOutcome } from '../providers/stop';
import { planPermissionAllowlist } from './permission-allowlist';
import { failureDetails, type SessionLog } from './log';
import {
  WORKFLOW_RECORD_UNREADABLE,
  type SessionEffectClaim,
  type SessionEffects,
} from './effects';
import {
  redactFact,
  type InvocationCapabilities,
  type InvocationGrant,
} from './invocation-capabilities';

type Outcome = Extract<DriverFact, { kind: 'outcome' }>;
/** Engine owns effects; the SQLite Worker remains the only canonical Turn authority. */
export function createManagedInvocation(options: {
  invocation: Invocation;
  binding: string;
  driver: SessionDriver;
  effects: SessionEffects;
  /**
   * Mints the invocation capability of a Turn of a Session associated with a Specification (D11):
   * after the Engine claim, before the driver starts; active once the claim is dispatched, revoked
   * when the Turn's transport ends, before the claim settles.
   */
  capabilities?: InvocationCapabilities;
  /** The agent attempt the Turn is bound to (agent step execution): recorded in the claim, scopes the capability. */
  agentAttempt?: { readonly attemptId: string };
  /** The branch update a resolver Turn is bound to (#264): recorded in the claim with its agent. */
  branchUpdate?: { readonly operationId: string };
  /** Asked in the section that publishes the claim ({@link SessionEffects.admit}). */
  admissible?: () => Promise<void>;
  /** The archetype allowlist of an agent step execution Turn (D20); reported when the driver cannot apply it. */
  permissions?: { readonly allow: readonly string[] };
  /** The Engine admitted the claim: from now on the Turn holds its checkout. */
  onAdmitted?: () => void;
  signal: AbortSignal;
  /** Aborted when the Runtime closes. */
  closing: AbortSignal;
  stop(): void;
  persist: EmitFact;
  /** Where a failure that ends the Turn without a known outcome is reported. */
  log?: SessionLog;
  finalize(
    result: Outcome,
    source: 'native-result' | 'not-dispatched',
    recovered?: boolean,
  ): Promise<void>;
}): ProviderOperation & { emit: EmitFact } {
  let native: ProviderOperation | undefined;
  /** The provider operation once started; `undefined` when the invocation ended without one. */
  const started = Promise.withResolvers<ProviderOperation | undefined>();
  let claim: SessionEffectClaim | undefined;
  let driverInvoked = false;
  let observed: Outcome | undefined;
  let contradictory = false;
  let grant: InvocationGrant | undefined;
  // One revocation per invocation: every later path waits for the same outcome.
  let revocation: Promise<'drained' | 'timed-out'> | undefined;
  const revoke = () => (grant ? (revocation ??= grant.revoke()) : Promise.resolve('drained'));
  // Nothing the provider reports is stored with a capability value in it.
  const redact = <T extends DriverFact>(fact: T): T =>
    grant ? redactFact(fact, (text) => grant!.redact(text)) : fact;
  const emit: EmitFact = async (reported) => {
    const fact = redact(reported);
    validateDriverFact(fact);
    if (fact.kind === 'outcome') {
      if (
        observed &&
        (observed.outcome !== fact.outcome ||
          observed.error?.code !== fact.error?.code ||
          observed.error?.message !== fact.error?.message)
      ) {
        contradictory = true;

        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'Provider outcomes contradict each other.',
        );
      }

      observed = fact;

      return;
    }

    if (fact.kind === 'lost') {
      options.stop();
    }

    await options.persist(fact);
  };

  /** What SpecFlow itself says about the Turn. */
  const notify = async (key: string, title: string, text: string, notice: NoticeSeverity) => {
    await emit({ kind: 'work-open', key, workKind: 'commentary', title });
    await emit({ kind: 'text', key, channel: 'commentary', text, notice });
  };

  // The claim is marked dispatched only once the provider process's native-stop evidence is
  // durable, so a dispatched claim always has a recorded process to prove stopped. Until then it
  // stays admitted: no provider process of this invocation can have received input.
  let dispatchAttempted = false,
    dispatched = false;

  const identity = () => ({
    sessionId: options.invocation.sessionId,
    turnId: options.invocation.turnId,
    invocationId: options.invocation.invocationId,
  });
  async function unknown(message: string, error?: unknown, stop?: TurnStop) {
    options.log?.warn(
      {
        ...(error !== undefined ? failureDetails(error) : {}),
        ...identity(),
        driverInvoked,
        dispatchAttempted,
        ...(stop ? { stop } : {}),
      },
      'An agent Turn ended with an unknown outcome: ' + message,
    );
    await revoke();
    options.stop();
    // An admitted claim keeps its not-dispatched proof for recovery; only a possibly dispatched
    // one becomes unknown.
    if (dispatchAttempted) {
      await claim?.unknown().catch(() => undefined);
    }

    await options.persist({ kind: 'lost', message, ...(stop ? { stop } : {}) });
  }

  const recordProcess = options.invocation.recordProcess;
  const beforeDispatch = options.invocation.beforeDispatch;
  const evidenceFirst: Pick<Invocation, 'recordProcess' | 'beforeDispatch'> = {
    ...(recordProcess
      ? {
          recordProcess: async (identity) => {
            await recordProcess(identity);
            dispatchAttempted = true;
            await claim!.dispatch();
            dispatched = true;
            grant?.activate();
          },
        }
      : {}),
    ...(beforeDispatch
      ? {
          beforeDispatch: async () => {
            if (!dispatched) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Agent process evidence was not recorded before dispatch.',
              );
            }

            await beforeDispatch();
          },
        }
      : {}),
  };

  const done = (async () => {
    try {
      const context = options.invocation.executionContext;
      if (context.kind !== 'read-only' || !context.workspaceIdentity) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Verified workspace execution context is required.',
        );
      }

      claim = await options.effects.admit(
        {
          invocationId: options.invocation.invocationId,
          sessionId: options.invocation.sessionId,
          binding: options.binding,
          workspace: context.workspace,
          workspaceIdentity: context.workspaceIdentity,
          ...(context.specId !== undefined ? { specId: context.specId } : {}),
          ...(options.agentAttempt ? { attemptId: options.agentAttempt.attemptId } : {}),
          ...(options.branchUpdate
            ? {
                branchUpdate: {
                  operationId: options.branchUpdate.operationId,
                  turnId: options.invocation.turnId,
                  agent: {
                    provider: options.invocation.selection.providerId,
                    ...(options.invocation.selection.modelId !== undefined
                      ? { model: options.invocation.selection.modelId }
                      : {}),
                  },
                },
              }
            : {}),
        },
        {
          ...(options.admissible ? { admissible: options.admissible } : {}),
          signal: options.signal,
        },
      );
      options.onAdmitted?.();
      // Every write driver works only in the root the Engine claimed; checked before dispatch, so a
      // mismatch is abandoned as never started.
      if (claim.workspace !== context.workspace) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'The claimed workspace is not the execution workspace.',
        );
      }

      if (options.signal.aborted) {
        await claim.abandon();
        await options.finalize(
          { kind: 'outcome', ...stoppedOutcome(options.signal.reason) },
          'not-dispatched',
        );

        return;
      }

      if (options.agentAttempt && (!options.capabilities || context.specId === undefined)) {
        // An attempt's Turn writes only through the broker: never dispatched without a capability.
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'An agent attempt runs only in its Specification with the agent broker.',
        );
      }

      if (options.capabilities && context.specId !== undefined) {
        grant = await options.capabilities.mint({
          invocationId: options.invocation.invocationId,
          sessionId: options.invocation.sessionId,
          turnId: options.invocation.turnId,
          specId: context.specId,
          workspace: claim.workspace,
          provider: options.invocation.selection.providerId,
          ...(options.invocation.selection.modelId !== undefined
            ? { model: options.invocation.selection.modelId }
            : {}),
          ...(options.agentAttempt ? { attemptId: options.agentAttempt.attemptId } : {}),
          ...(options.driver.plansOnly?.(options.invocation.selection) ? { planning: true } : {}),
        });
      }

      const allowlist = planPermissionAllowlist(
        options.invocation.selection.providerId,
        options.driver.supportsPermissionAllowlist === true,
        options.permissions?.allow ?? [],
      );
      if (allowlist.notice !== undefined) {
        await notify('permission-allowlist', 'Permission allowlist', allowlist.notice, 'warning');
      }

      driverInvoked = true;
      native = options.driver.start(
        {
          ...options.invocation,
          ...(allowlist.permissions ? { permissions: allowlist.permissions } : {}),
          ...evidenceFirst,
          // Every write Turn: its agent's Git runs no automatic housekeeping in the shared
          // repository; an attempt's Turn also gets its broker endpoint and capability.
          runtimeEnvironment: {
            values: { ...AGENT_GIT_ENVIRONMENT, ...grant?.environment },
            secrets: grant?.secrets ?? [],
          },
          executionContext: {
            ...context,
            workspaceIdentity: context.workspaceIdentity,
            kind: 'workspace-write',
            admission: {
              operationId: options.invocation.invocationId,
              scope: 'project',
              workspace: claim.workspace,
            },
          },
        },
        emit,
        options.signal,
      );
      started.resolve(native);
      // A rejected canonical write need not destroy the process owner's independent
      // proof. Wait for its final disposition, never relaunch the native operation.
      let outputUncertain = false;
      await native.done.catch(() => {
        outputUncertain = true;
      });
      // The Turn is ending: its capability admits nothing more, and the broker calls still running
      // finish before any settlement.
      if ((await revoke()) === 'timed-out') {
        // A broker write may still land: recovery or finalize decides, never a normal settlement.
        await unknown('Agent broker calls were still running when the Turn ended.');

        return;
      }

      const settled = await native.settlement?.catch(() => undefined);
      const evidence = settled?.result ? { ...settled, result: redact(settled.result) } : settled;
      if (!dispatchAttempted) {
        // No provider process of this invocation was recorded, so none received input: the claim
        // is still admitted and settles as never dispatched.
        const reported = evidence?.result ?? observed;
        const result: Outcome = options.signal.aborted
          ? { kind: 'outcome', ...stoppedOutcome(options.signal.reason) }
          : reported && reported.outcome !== 'completed'
            ? reported
            : {
                kind: 'outcome',
                outcome: 'failed',
                error: {
                  code: 'PROVIDER_UNAVAILABLE',
                  message: 'Agent execution could not start.',
                },
              };
        await claim.abandon();
        await options.finalize(result, 'not-dispatched');

        return;
      }

      // A forced stop or an unverified ending leaves the outcome unknown. SpecFlow's own stop of a
      // process whose output it refused (`host-stopped`) is positive evidence: interrupted.
      if (
        evidence?.process !== 'stopped' ||
        !evidence.result ||
        contradictory ||
        evidence.source === 'forced-stop' ||
        evidence.source === 'unverified'
      ) {
        await unknown(
          'Agent process or execution outcome cannot be verified.',
          undefined,
          evidence?.stop,
        );

        return;
      }

      const result = evidence.result;
      validateDriverFact(result);
      if (
        observed &&
        (observed.outcome !== result.outcome ||
          observed.error?.code !== result.error?.code ||
          observed.error?.message !== result.error?.message)
      ) {
        await unknown('Agent settlement evidence contradicts its reported outcome.');

        return;
      }

      await claim.settle({ process: 'stopped', outcome: result.outcome }, options.closing);
      await options.finalize(result, 'native-result', outputUncertain);
    } catch (error) {
      if (
        !driverInvoked &&
        error instanceof SessionError &&
        error.code === 'TURN_CONFLICT' &&
        !claim
      ) {
        const reason = error.details?.reason;
        if (reason === WORKFLOW_RECORD_UNREADABLE && !options.signal.aborted) {
          await notify(reason, 'Agent not started', error.message, 'error');
        }

        await options.finalize(
          options.signal.aborted
            ? { kind: 'outcome', ...stoppedOutcome(options.signal.reason) }
            : {
                kind: 'outcome',
                outcome: 'failed',
                // The project's limit of agents at once keeps its reason, so a client words it.
                error: {
                  code: 'TURN_CONFLICT',
                  message: error.message,
                  ...(reason ? { reason } : {}),
                },
              },
          'not-dispatched',
        );

        return;
      }

      if (!driverInvoked && claim) {
        // A refusal that names its reason (e.g. the Claude policy check) says it, so the client
        // can word it; any other stays the generic "could not start".
        const named = error instanceof SessionError && error.details?.reason ? error : undefined;
        const result: Outcome = {
          kind: 'outcome',
          outcome: options.signal.aborted ? 'cancelled' : 'failed',
          error: named
            ? {
                code: 'PROVIDER_UNAVAILABLE',
                message: named.message,
                reason: named.details!.reason!,
              }
            : { code: 'PROVIDER_UNAVAILABLE', message: 'Agent execution could not start.' },
        };
        try {
          // This Runtime has not called the driver: the stopped/not-started
          // evidence is positive, even if an Engine acknowledgement disappeared.
          try {
            await claim.abandon();
          } catch {
            await claim.settle({ process: 'stopped', outcome: result.outcome }, options.closing);
          }

          await options.finalize(result, 'not-dispatched');

          return;
        } catch (settlement) {
          /* Preserve ambiguous publication; recovery reads the same claim. */
          options.log?.warn(
            { ...failureDetails(settlement), ...identity() },
            'An agent Turn that never started could not be settled.',
          );
        }
      }

      await unknown('Agent lifecycle or Engine settlement could not be persisted.', error);
    } finally {
      started.resolve(undefined);
      await revoke();
    }
  })();

  return {
    done,
    emit,
    async input(message) {
      // Not started yet (its claim is being admitted): the message waits for the provider process,
      // which writes it right after the Turn's own request.
      const operation = native ?? (await started.promise);
      if (!operation?.input) {
        throw new SessionError('TURN_CONFLICT', 'The Turn takes no more messages.', {
          reason: 'turn-input-closed',
        });
      }

      return operation.input(message);
    },
    respond(key, response) {
      if (!native) {
        throw new SessionError('INTERACTION_EXPIRED', 'Agent operation has not started.');
      }

      return native.respond(key, response);
    },
  };
}
