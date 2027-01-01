import { AGENT_BROKER_ENVIRONMENT } from '@nevo/specflow-contracts/runtime';
import {
  admitAgentTurn,
  agentAttemptScope,
  agentPreviousChain,
  assertAgentTurnAdmissible,
  settleAbandonedAgentTurn,
  deriveAgentScope,
  finalizeAgentAttempt,
  gitOperationRemedy,
  openAgentAttempts,
  openWorkflow,
  readAgentSessionOrigins,
  hasOpenTaskChange,
  openTaskChangeOf,
  readAgentTaskChangeWaits,
  readDocumentOperationStatus,
  readRegisteredFiles,
  DocumentError,
  recoverAgentAttempts,
  recoverOwnerCommits,
  runAgentPostActions,
  specificationGitOperationOf,
  type AgentWriteActor,
  type AgentWriteScope,
  type CheckoutAgent,
  type OpenWorkflowOptions,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { RuntimeFeature } from '../runtime-feature';
import type { OperationEventsStreamOptions, OperationProgressRegistry } from '../operations';
import {
  SessionError,
  type AgentAttemptSettlement,
  type AgentTurnAdmission,
  type InvocationCapabilities,
  type InvocationCapabilityBinding,
  type SessionReferenceOwner,
  type SessionCoordinator,
  type SessionStepAttempts,
} from '../sessions';
import type { FirstStepStarter, ProjectIdSource } from '../specs';
import { workflowFailure } from '../workflow';
import { agentStepExecutionEndpoint } from './step-execution/endpoint';
import { createAgentStepExecution, derivedId } from './step-execution/operation';
import { attemptMessageRefusal, firstStepRefusal } from './step-execution/refusal';
import {
  createBrokerDispatcher,
  type BrokerDocuments,
  type BrokerWorkflow,
} from './broker/dispatch';
import { createEngineBrokerDocuments } from './broker/documents';
import type { BrokerEndpoint } from './broker/endpoint';
import { createBrokerServer } from './broker/server';
import { createAgentStepEngine } from './step-execution/engine-port';
import { redactFirstStepNotStarted } from './step-execution/checkout-hold';
import { sessionStepAttempts } from './step-execution/session-titles';
import { type MarkedSession, syncTaskChangeMarks } from './step-execution/task-change-marks';
import type { HandedOverArtifacts } from './broker/handed-over';
import { createEngineBrokerWorkflow } from './broker/workflow';
import { createBrokerPrevious } from './broker/previous';
import { createCapabilityRegistry } from './capability/registry';
import { createSavedAnswers } from './saved-answers';
import { createWaitingCommits } from './waiting-commits';
import { redactCapabilities } from './capability/redaction';

/**
 * The agent step execution routes of a Runtime without agent execution: 503. Without an Engine that
 * is every route; the `demo` still lists the agents' secured work, as empty, because no agent runs there.
 */
export function createUnavailableAgentStepExecutionFeature({
  demo,
}: {
  readonly demo: boolean;
}): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      app.register(agentStepExecutionEndpoint, { demo });
    },
  };
}

export interface AgentExecutionFeatureOptions {
  engine: SpecFlowEngine;
  /** The project documents of `project-document` context references (per request). */
  projectDocument?: () => OpenWorkflowOptions['projectDocument'];
  /** The managed Session coordinator, read at request time (absent while Sessions are off). */
  coordinator?: () => SessionCoordinator | undefined;
  /** The artifacts a finish may hand over, read at request time (absent while Sessions are off). */
  artifacts?: () => HandedOverArtifacts | undefined;
  /** Resolves Session scope identities for `sessionTurn` checkout-hold authorization (#257). */
  sessionOwners?: () => SessionReferenceOwner | undefined;
  projectId?: ProjectIdSource;
  /** What automation does with the owner's decisions (`OpenWorkflowOptions`). */
  decisionAutomation?: OpenWorkflowOptions['decisionAutomation'];
  /** The project's limit of agents writing at once (`sessions.maxConcurrentAgents`). */
  maxConcurrentAgents?: number;
  /** The repository's instructions for agents (`sessions.agentInstructions`), named in each brief. */
  agentInstructions?: string;
  /** Whether agents may use the web (`sessions.web.enabled`), as each brief says. */
  webEnabled?: boolean;
  /** Live progress of an agent start (SSE); absent: no stream is served. */
  progress?: {
    readonly registry: OperationProgressRegistry;
    readonly stream?: OperationEventsStreamOptions;
  };
  /** Test seams. */
  documents?: BrokerDocuments;
  workflow?: BrokerWorkflow;
  openEndpoint?: () => Promise<BrokerEndpoint>;
  random?: (size: number) => Buffer;
}

/**
 * Agent execution (D11, D12): the invocation capability of each write Turn and the local broker
 * through which that Turn's product CLI writes, as the Turn's own claim; agent step execution (start, Continue,
 * Stop) and the finalize of an agent attempt's Turn when its claim settles. Sessions receives
 * `capabilities` and `settleAgentAttempt`; the workflow routes receive `agentAvailability`.
 */
export function createAgentExecutionFeature(
  options: AgentExecutionFeatureOptions,
): RuntimeFeature & {
  readonly capabilities: InvocationCapabilities;
  readonly settleAgentAttempt: AgentAttemptSettlement;
  /** Applies the owner's saved answers in a checkout; it never rejects. */
  readonly applySavedAnswers: (workspaceId: string) => Promise<void>;
  readonly agentTurns: AgentTurnAdmission;
  /** The agent step attempts of a Session with their finishing Turns (`stepAttempts`). */
  readonly stepAttempts: SessionStepAttempts;
  /**
   * The archetype of the latest step attempt that worked in a Session (`''`: it had none);
   * `undefined` when no attempt did.
   */
  readonly archetypeOfSession: (specId: string, sessionId: string) => Promise<string | undefined>;
  /** The Sessions whose agent waits for the answer to a change of its Task, with when it asked. */
  readonly taskChangeWaits: (specId: string) => Promise<ReadonlyMap<string, string>>;
  /** Narrow notification state of an attempt's journal. */
  readonly notificationAttemptState: (attemptId: string) => Promise<
    | {
        readonly openTaskChangeId?: string;
        readonly hasProposal: boolean;
        readonly hasSettledResult: boolean;
      }
    | undefined
  >;
  readonly agentAvailability: ReturnType<typeof createAgentStepExecution>['decorate'];
  /** Agent step execution, Continue and Stop (the owner routes call it). */
  readonly agentStepExecution: ReturnType<typeof createAgentStepExecution>;
  /** The agent start of Create's first-step intents (the Specifications feature calls it). */
  readonly firstStepStarter: FirstStepStarter;
  /** Runs a commit left waiting for a Git operation again: for whoever else opens the attempts. */
  readonly commitWaits: (attemptId: string) => void;
  /** Only that an agent holds the checkout and whether its outcome is known, never which one. */
  readonly checkoutAgent: (
    workspaceId: string,
    specId: string,
  ) => Promise<CheckoutAgent | undefined>;
  close(): Promise<void>;
} {
  const { engine } = options;
  const projectDocument = () => options.projectDocument?.();
  const workflowOptions = (): OpenWorkflowOptions => {
    const lookup = projectDocument();

    return {
      ...(lookup ? { projectDocument: lookup } : {}),
      ...(options.decisionAutomation ? { decisionAutomation: options.decisionAutomation } : {}),
    };
  };

  const waitingCommits = createWaitingCommits(async (attemptId) => {
    await runAgentPostActions(await openAttempts(), attemptId);
    // An answer may have waited for this commit.
    savedAnswers.look();
  });
  const openAttempts = () =>
    openAgentAttempts(engine, { ...workflowOptions(), commitWaits: waitingCommits.wait });
  let warn: (fields: object, message: string) => void = () => undefined;
  const savedAnswers = createSavedAnswers(openAttempts, (fields, message) => warn(fields, message));
  /** Reads whether the agent of the attempt waits for the answer to a change of its Task. */
  const waitsForAnswer = (attemptId: string | undefined) => async () => {
    const journal =
      attemptId === undefined ? undefined : await (await openAttempts()).journal.read(attemptId);

    return journal !== undefined && hasOpenTaskChange(journal);
  };

  const registry = createCapabilityRegistry(options.random ? { random: options.random } : {});
  const dispatcher = createBrokerDispatcher({
    registry,
    documents: options.documents ?? createEngineBrokerDocuments(engine),
    workflow:
      options.workflow ??
      createEngineBrokerWorkflow({
        workflow: (owned) => openWorkflow(engine, { ...workflowOptions(), ownedExecution: owned }),
        attempts: openAttempts,
        taskChangeProposed: ({ sessionId, turnId, specId, scope }) =>
          options
            .coordinator?.()
            ?.attemptChanged(sessionId, waitsForAnswer(scope.attempt?.attemptId), {
              sessionId,
              turnId,
              specId,
              ...(scope.taskId !== undefined ? { taskId: scope.taskId } : {}),
              ...(scope.attempt ? { attemptId: scope.attempt.attemptId } : {}),
            }),
        artifacts: () => options.artifacts?.(),
        files: (specId, taskId) =>
          readRegisteredFiles(
            engine,
            taskId === undefined
              ? { kind: 'specification', specId }
              : { kind: 'task', specId, taskId },
          ),
        // An ad-hoc note's commit is its document operation's. None recorded (Git off, or the
        // record expired) reports none; a corrupt record surfaces as the refusal it is.
        noteCommit: async (specId, noteId) => {
          try {
            return (await readDocumentOperationStatus(engine, noteId, { specId })).commit;
          } catch (error) {
            if (error instanceof DocumentError && error.code === 'DOCUMENT_OPERATION_NOT_FOUND') {
              return undefined;
            }

            throw error;
          }
        },
      }),
    refusalOf: (error) => workflowFailure(error)?.body,
    previous: createBrokerPrevious({
      chain: async (attemptId) => agentPreviousChain(await openAttempts(), attemptId),
      store: () => options.coordinator?.()?.store,
    }),
  });
  const server = createBrokerServer({
    dispatcher,
    ...(options.openEndpoint ? { openEndpoint: options.openEndpoint } : {}),
  });
  const stepEngine = createAgentStepEngine({
    engine,
    openWorkflow: () => openWorkflow(engine, workflowOptions()),
    openAttempts,
    applySavedAnswers: savedAnswers.apply,
    ...(options.agentInstructions !== undefined
      ? { agentInstructions: options.agentInstructions }
      : {}),
    ...(options.webEnabled !== undefined ? { webEnabled: options.webEnabled } : {}),
    turnEnding: (sessionId, turnId) =>
      options.coordinator?.()?.turnEnding(sessionId, turnId) ?? Promise.resolve(undefined),
    sessions: () => options.coordinator?.(),
  });
  const agentStepExecution = createAgentStepExecution({
    engine: stepEngine,
    sessions: () => options.coordinator?.(),
    ...(options.projectId ? { projectId: options.projectId } : {}),
    ...(options.sessionOwners ? { sessionOwners: options.sessionOwners } : {}),
    ...(options.maxConcurrentAgents !== undefined
      ? { maxConcurrentAgents: options.maxConcurrentAgents }
      : {}),
  });

  // Create's "then run the first step with this agent": a start of the new Specification's first
  // step, as the principal who asked, under a request id derived from the Create operation (a
  // repeated start, after a retry or a restart, finds the attempt the first one made).
  const firstStepStarter: FirstStepStarter = {
    async start(input) {
      const result = await agentStepExecution.startAgentStepExecution({
        subject: { kind: 'specification', specId: input.specId },
        principal: input.principal,
        ...(input.authz ? { authz: input.authz } : {}),
        requestId: derivedId(input.operationId, 'create-first-step'),
        expected: { step: input.step },
        // A new Specification has no Session yet: its first step starts a new one.
        session: { kind: 'fresh' },
        provider: input.provider,
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(input.effort !== undefined ? { effort: input.effort } : {}),
      });

      return { sessionId: result.sessionId, attemptId: result.attemptId };
    },
    refusal: firstStepRefusal,
    redact: (result, { authz, specId }) =>
      redactFirstStepNotStarted(result, {
        authz,
        specId,
        projectId: options.projectId?.(),
        sessionOwners: options.sessionOwners?.(),
      }),
    // The providers' first readiness check (each catalogue read waits only for what still runs of
    // it), so a start right after the Runtime started is judged against what the providers say.
    async ready() {
      await options
        .coordinator?.()
        ?.providers()
        .catch(() => undefined);
    },
  };

  /**
   * The scope and actor of a Turn: an agent attempt's, from what the Engine recorded for it (the
   * Turn must be its current Turn, and its baseline is admitted again now, under the claim, before
   * the provider process exists); otherwise the ad-hoc scope of the Session's home Specification.
   */
  async function scopeOf(
    binding: InvocationCapabilityBinding,
  ): Promise<{ scope: AgentWriteScope; actor: AgentWriteActor }> {
    if (binding.attemptId === undefined) {
      return {
        scope: deriveAgentScope({ kind: 'ad-hoc', specId: binding.specId }),
        actor: {
          class: 'agent',
          details: {
            provider: binding.provider,
            ...(binding.model !== undefined ? { model: binding.model } : {}),
            sessionId: binding.sessionId,
          },
        },
      };
    }

    const attempts = await openAttempts();
    const found = await agentAttemptScope(attempts, binding.attemptId);
    const journal = found?.journal;
    if (
      !found ||
      !journal ||
      journal.turns.at(-1)?.invocationId !== binding.invocationId ||
      journal.subject.specId !== binding.specId ||
      journal.actor.details.sessionId !== binding.sessionId
    ) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'The Turn is not the current Turn of its agent attempt.',
      );
    }

    await admitAgentTurn(attempts, {
      subject: journal.subject,
      workspaceId: journal.workspaceId,
      expected: { step: journal.step, attempt: journal.attempt },
    });

    return { scope: found.scope, actor: journal.actor };
  }

  const capabilities: InvocationCapabilities = {
    async mint(binding) {
      const { scope, actor } = await scopeOf(binding);
      const endpoint = await server.endpoint();
      const handle = registry.mint({
        invocationId: binding.invocationId,
        sessionId: binding.sessionId,
        turnId: binding.turnId,
        specId: binding.specId,
        ...(scope.taskId !== undefined ? { taskId: scope.taskId } : {}),
        workspace: binding.workspace,
        scope,
        actor,
        ...(binding.planning ? { planning: true } : {}),
      });

      return {
        environment: {
          [AGENT_BROKER_ENVIRONMENT.endpoint]: endpoint,
          [AGENT_BROKER_ENVIRONMENT.capability]: handle.value,
        },
        secrets: [handle.value],
        activate: () => handle.activate(),
        revoke: () => handle.revoke(),
        redact: (text) => redactCapabilities(text, [handle.value]),
      };
    },
  };

  /**
   * The settlement of an agent attempt's Turn (D12), on the native-stop receipt: the Turn's
   * finalize publishes the step state (the proposal, or nothing for a Turn without one) and settles
   * the claim in one section, then runs the post actions. The same call is the recovery of a
   * finalize a crash interrupted (reconcile and startup recovery settle through here too).
   */
  const settleAgentAttempt: AgentAttemptSettlement = async (intent, receipt) => {
    const attempts = await openAttempts();
    const { attemptId } = intent.attempt;
    const reportedModel = await reportedModelOf(attempts, attemptId, intent.operationId);
    await finalizeAgentAttempt(attempts, {
      attemptId,
      intent,
      receipt,
      ...(reportedModel !== undefined ? { reportedModel } : {}),
    });
    // The proposed change of its Task may have become a note with the end of the attempt.
    const journal = await attempts.journal.read(attemptId).catch(() => undefined);
    if (journal?.taskChanges?.length) {
      await options
        .coordinator?.()
        ?.attemptChanged(journal.actor.details.sessionId ?? '', waitsForAnswer(attemptId));
    }
  };

  /**
   * The model the Turn's provider said it runs on, from its Session's record; `undefined` when it
   * said none. It only informs: a record that cannot be read never keeps the Turn from settling.
   */
  async function reportedModelOf(
    attempts: Awaited<ReturnType<typeof openAttempts>>,
    attemptId: string,
    invocationId: string,
  ): Promise<string | undefined> {
    try {
      const journal = await attempts.journal.read(attemptId);
      const turn = journal?.turns.find((entry) => entry.invocationId === invocationId);
      const sessionId = journal?.actor.details.sessionId;

      return turn && sessionId !== undefined
        ? (await options.coordinator?.()?.turnEnding(sessionId, turn.turnId))?.reportedModel
        : undefined;
    } catch {
      return undefined;
    }
  }

  /** The agent attempt a Session of the Specification was made for, if any. */
  async function originOf(specId: string, sessionId: string) {
    return (
      await readAgentSessionOrigins(await openWorkflow(engine, workflowOptions()), specId)
    ).get(sessionId);
  }

  const agentTurns: AgentTurnAdmission = {
    async admissible(attemptId, invocationId) {
      const attempts = await openAttempts();

      return () => assertAgentTurnAdmissible(attempts, attemptId, invocationId);
    },
    abandoned: async (attemptId) => settleAbandonedAgentTurn(await openAttempts(), attemptId),
    async attemptMessaging(specId, sessionId) {
      const origin = await originOf(specId, sessionId);

      return origin
        ? agentStepExecution.attemptMessaging(origin.subject, sessionId, origin.latestAttemptId)
        : undefined;
    },
    async ownerMessage(specId, input) {
      const origin = await originOf(specId, input.sessionId);
      if (!origin) {
        if (input.expectedAttempt !== undefined) {
          throw new SessionError(
            'TURN_CONFLICT',
            "The agent's attempt ended before your message reached it; nothing was sent.",
            { reason: 'agent-attempt-closed' },
          );
        }

        return undefined;
      }

      try {
        const result = await agentStepExecution.ownerMessage({ ...input, subject: origin.subject });

        return result && { turnId: result.turnId, delivery: result.delivery };
      } catch (error) {
        throw attemptMessageRefusal(error) ?? error;
      }
    },
  };

  return {
    authorizationResources: [],
    capabilities,
    settleAgentAttempt,
    applySavedAnswers: savedAnswers.apply,
    agentTurns,
    // One workflow open: the attempt operations carry the workflow their journal is read with.
    stepAttempts: async (specId, sessionId) => {
      const attempts = await openAttempts();

      return sessionStepAttempts(attempts.workflow, attempts.journal, specId, sessionId);
    },
    archetypeOfSession: async (specId, sessionId) => {
      const origin = await originOf(specId, sessionId);

      return origin && (origin.latestArchetype ?? '');
    },
    taskChangeWaits: async (specId) => {
      const attempts = await openAttempts();

      return readAgentTaskChangeWaits(attempts.workflow, attempts.journal, specId);
    },
    notificationAttemptState: async (attemptId: string) => {
      const attempts = await openAttempts();
      const journal = await attempts.journal.read(attemptId);
      if (!journal) {
        return undefined;
      }

      const taskChange = openTaskChangeOf(journal);

      return {
        ...(taskChange ? { openTaskChangeId: taskChange.proposalId } : {}),
        hasProposal: journal.proposal !== undefined,
        hasSettledResult: journal.proposal !== undefined && journal.proposal.state !== 'held',
      };
    },
    agentAvailability: (subject, projection, authz) =>
      agentStepExecution.decorate(subject, projection, authz),
    agentStepExecution,
    firstStepStarter,
    commitWaits: waitingCommits.wait,
    checkoutAgent: async (workspaceId, specId) =>
      (await stepEngine.checkoutHold(workspaceId, specId))?.kind,
    close: () => server.close(),
    async register(app) {
      warn = (fields, message) => app.log.warn(fields, message);
      app.addHook('onClose', () => {
        waitingCommits.stop();
        savedAnswers.stop();

        return server.close();
      });
      app.addHook('onResponse', (request, reply, done) => {
        if (request.method !== 'GET' && request.method !== 'HEAD' && reply.statusCode < 400) {
          savedAnswers.look();
        }

        done();
      });
      app.register(agentStepExecutionEndpoint, {
        agentStepExecution,
        ...(options.projectId ? { projectId: options.projectId } : {}),
        ...(options.progress ? { progress: options.progress } : {}),
      });
      // The post actions of attempts a crash left pending after their finalize (the Session
      // recovery, registered before, finalized the Turns whose process is proven stopped).
      try {
        const attempts = await openAttempts();
        const recovery = await recoverAgentAttempts(attempts);
        // The owner's commits of failed attempts' work a crash left unresolved (ADR 0029).
        await recoverOwnerCommits(attempts);
        for (const failed of recovery.failed) {
          app.log.warn(
            { attemptId: failed.attemptId, code: failed.code },
            'Agent attempt recovery failed',
          );
        }

        await savedAnswers.apply();
        const coordinator = options.coordinator?.();
        if (coordinator) {
          await syncTaskChangeMarks({
            marked: () => coordinator.store.call<MarkedSession[]>({ op: 'task-change-sessions' }),
            openJournals: async () => (await attempts.journal.listActive()).journals,
            waitsOf: async (specId) => {
              // The records in the working tree may not show the attempt that waits.
              const operation = await specificationGitOperationOf(engine, specId);
              if (operation) {
                throw new Error(gitOperationRemedy(operation));
              }

              return readAgentTaskChangeWaits(attempts.workflow, attempts.journal, specId);
            },
            announce: (sessionId, waits) =>
              coordinator.attemptChanged(sessionId, () => Promise.resolve(waits)),
            unreadable: (specId, error) =>
              app.log.warn({ specId, err: error }, 'Waiting Task changes could not be checked'),
          });
        }
      } catch (error) {
        app.log.warn({ err: error }, 'Agent attempt recovery could not run');
      }
    },
  };
}
