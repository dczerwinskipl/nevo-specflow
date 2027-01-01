import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type {
  AgentStepExecutionCheck,
  AgentStepExecutionResult,
  AgentTaskChangeDetails,
  AnswerAgentTaskChangeResult,
  AgentTurnEnd,
  StopAgentStepExecutionResult,
} from '@nevo/specflow-contracts/workflow';
import {
  chooseSessions,
  WorkflowError,
  type ActionProjection,
  type OwnerReturnResult,
  type ReturnToStepInput,
  type TakeOverAgentAttemptInput,
  type TakeOverAgentAttemptResult,
  type AgentInterruptCheck,
  type AgentInterruptCheckInput,
  type InterruptAgentAttemptInput,
  type InterruptAgentAttemptResult,
  type AgentActor,
  type AgentAttemptView,
  type AgentLaunch,
  type AgentOption,
  type AgentRecommendation,
  type ExpectedPosition,
  type SessionOptions,
  type SessionReuseOption,
  type SessionSelection,
  type WorkflowSubject,
  type AgentAttemptConfiguration,
  type AppliedTurnSettings,
  type AgentAttemptJournal,
  type AgentOwnerMessage,
  type AgentTaskChange,
  type OwnerActor,
  openTaskChangeOf,
  pendingAgentOwnerMessages,
  hasOpenTaskChange,
  taskChangeOf,
  taskChangesOf,
} from '@nevo/specflow-engine';

import type { AgentStepExecutionStep } from '@nevo/specflow-contracts/operations';
import { partitionAgentPermissionRules } from '@nevo/specflow-contracts/documents';
import { defaultAgentAllowlist } from '@nevo/specflow-contracts/runtime';

import type { RequestAuthorization } from '../../auth';
import {
  canViewLimits,
  SessionError,
  withoutLimitCause,
  type OwnerMessage,
  type SessionCoordinator,
  type SessionReferenceOwner,
} from '../../sessions';
import { AgentUnavailableError } from '../../workflow';
import { renderOwnerAnswers, renderOwnerMessages, type OwnerAnswer } from '../brief/owner-messages';
import { incrementalBrief } from '../brief/incremental';
import { renderBriefSections, type BriefSection } from '../brief/render';
import {
  agentLimitDetail,
  chosenLaunch,
  launchOf,
  sessionWorkMode,
  withOfferedModel,
  neverContinuable,
  withReuseFacts,
  withReuseOptions,
  withRuntimeReasons,
  type AgentRuntimeFacts,
  type ReuseFacts,
} from './availability';
import { redactBusyWriter, redactCheckoutHold, RUNTIME_ACTOR } from './checkout-hold';
import type {
  ActiveAgentAttempt,
  AgentBrief,
  AgentStepEngine,
  UnrecordedAgentAttempt,
} from './engine-port';
import {
  chooseDefault,
  offeredFacts,
  proposedAgent,
  readProviderLimits,
  UNKNOWN_LIMITS,
  withAgent,
  type ProviderLimitsOf,
  type ProviderReads,
} from './recommendation';
import { turnEndOf } from './turn-end';
import {
  NATIVE_RESUME_REFUSED_REASON,
  workModeFor,
  type RequestOrigin,
  type SessionInfo,
  type SessionMode,
  type TaskChangeAnswerOrigin,
  type WorkSummary,
} from '@nevo/specflow-contracts/sessions';

/** The Session operations agent step execution uses. */
export type AgentStepSessions = Pick<
  SessionCoordinator,
  | 'available'
  | 'provider'
  | 'providerIds'
  | 'validate'
  | 'assertStartable'
  | 'create'
  | 'start'
  | 'cancel'
  | 'snapshot'
  | 'associateTasks'
  | 'hasSession'
  | 'contextFill'
  | 'hasTurn'
  | 'undeliveredAnswers'
  | 'briefDeliveries'
  | 'acceptsTurnInput'
  | 'deliver'
  | 'turnEnded'
  | 'turnAdmitted'
  | 'turnEnding'
  | 'hasEntry'
  | 'attemptChanged'
  | 'homeSpecOf'
  | 'runsInvocation'
  | 'limitStops'
> & { readonly telemetry: Pick<SessionCoordinator['telemetry'], 'providerLimits'> };

/** What the provider is asked to run a Turn with. */
type SessionTurnSelection = Parameters<AgentStepSessions['validate']>[0];

type AttemptPermissions = NonNullable<AgentAttemptConfiguration['permissions']>;

/** What the owner's message to an open attempt became (`ownerMessage`). */
export interface AttemptMessageResult {
  /**
   * `delivered`: written into the agent's running Turn, read at its next step; `queued`: recorded,
   * given to the agent when its current step ends (or with the next Continue); `continued`: it
   * started the attempt's continuation Turn.
   */
  readonly delivery: 'delivered' | 'queued' | 'continued';
  /** The Turn that carries it (the running one, or the continuation). */
  readonly turnId: string;
}

/** The Composer's view of an open attempt in its Session (`SessionInfo.agentAttempt`). */
export type AttemptMessaging = NonNullable<SessionInfo['agentAttempt']>;

export interface AgentStepExecutionDependencies {
  readonly engine: AgentStepEngine;
  /** The managed Sessions; absent while managed Sessions are disabled. */
  readonly sessions: () => AgentStepSessions | undefined;
  /**
   * The project's limit of agents writing at once (`sessions.maxConcurrentAgents`), explained before
   * action; the Session's claim admission enforces it. Absent: not judged here.
   */
  readonly maxConcurrentAgents?: number;
  /** The Runtime's project id, used for `spec.view` checks on checkout holds (#257). */
  readonly projectId?: () => string | undefined;
  /** Resolves Session scope identities for `sessionTurn` checkout-hold authorization (#257). */
  readonly sessionOwners?: () => SessionReferenceOwner | undefined;
  /** The clock usage limits are judged with (`Date.now`). */
  readonly now?: () => number;
}

export interface AgentStepExecutionRequest {
  readonly subject: WorkflowSubject;
  /** The caller's principal, as the Session routes name it. */
  readonly principal: string;
  /** Caller authorization context for redacting checkout-hold details in refusals (#257). */
  readonly authz?: RequestAuthorization;
  readonly requestId: string;
  readonly expected: ExpectedPosition;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly message?: string;
  /** Captured with a queued owner message; it overrides later Session mode changes for its Turn. */
  readonly mode?: AgentOwnerMessage['mode'];
  readonly providerModeId?: string;
  /**
   * Where a new attempt works (ADR 0030): required for one, refused for Continue (its own Session).
   */
  readonly session?: SessionSelection;
  /**
   * The owner accepts the default they were shown: refused when it is another one by now. Not part
   * of the request's digest, so a retry still finds its first start. The object names the default's
   * effort when the start runs with another one nobody chose (the contract's `asRecommended`).
   */
  readonly asRecommended?: true | { readonly effort?: string };
  /**
   * Asked right before a new attempt is recorded (`StartAgentAttemptInput.stillWanted`): a rejection
   * ends the request with that error, and no attempt, Session or Turn is made. Only automation has one.
   */
  readonly stillWanted?: () => Promise<void>;
  /** Explicit execution origin recorded at Turn admission (defaults to 'automation' if stillWanted is set, else 'manual'). */
  readonly executionOrigin?: 'manual' | 'automation';
}

const NO_RECORD =
  'SpecFlow has no record here of how the agent of this step was started. Make sure that no agent works on it in another clone, then take the step over.';

/** Why Continue waits while the attempt's Turn has not ended; `unknown`: nobody can tell. */
const notEnded = (unknown: boolean) => ({
  kind: 'unavailable' as const,
  reason: 'checkout-busy' as const,
  detail: unknown
    ? "SpecFlow cannot tell whether the agent's process is still running; check its outcome before continuing."
    : 'The agent is still working on this attempt.',
  cause: unknown ? ('attempt-outcome-unknown' as const) : ('attempt-working' as const),
});

/** An agent option an agent can start with. */
type AvailableOption = Extract<AgentOption, { kind: 'available' }>;

/**
 * A UUID derived from the request: a repeated request names the same Session, Turn and invocation,
 * so its retry finds what the first one made instead of making it again.
 */
export function derivedId(requestId: string, purpose: string): string {
  const hex = createHash('sha256').update(`${requestId}:${purpose}`).digest('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The digest of what a start or Continue asks for, recorded on the Turn it binds: the same request id
 * with another payload (another model, another note) is a different request, never its retry.
 */
export function requestDigestOf(request: AgentStepExecutionRequest): string {
  const { subject, expected } = request;
  const payload = [
    subject.specId,
    subject.kind === 'task' ? subject.taskId : null,
    expected.step,
    expected.attempt ?? null,
    expected.handOver ?? null,
    request.provider ?? null,
    request.model ?? null,
    request.effort ?? null,
    request.message ?? null,
    request.mode ?? null,
    request.providerModeId ?? null,
    // The Session chosen is part of what is asked: a retry that chose another one is not a retry.
    request.session === undefined
      ? null
      : request.session.kind === 'reuse'
        ? ['reuse', request.session.sessionId]
        : ['fresh'],
  ];

  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** A Turn ended without the acknowledgement of a message written into it. */
function staleSent(journal: AgentAttemptJournal) {
  const current = journal.turns.at(-1);

  return (journal.ownerMessages ?? []).filter(
    (message) =>
      message.state === 'sent' &&
      (message.invocationId !== current?.invocationId || current?.finalizedAt !== undefined),
  );
}

function sameWorkMode(left: AgentOwnerMessage, right: AgentOwnerMessage): boolean {
  return left.mode === right.mode && left.providerModeId === right.providerModeId;
}

/** `selection` as a Turn runs it whose request names its own mode (a queued owner message's). */
function inMode(
  selection: SessionTurnSelection | undefined,
  { mode, providerModeId }: Pick<AgentStepExecutionRequest, 'mode' | 'providerModeId'>,
): SessionTurnSelection | undefined {
  if (!selection || (mode === undefined && providerModeId === undefined)) {
    return selection;
  }

  // The Session's own provider mode stays only with its own mode, as the Session starts the Turn.
  const { providerModeId: own, ...rest } = selection;
  const effective =
    providerModeId ?? (mode === undefined || mode === selection.mode ? own : undefined);

  return {
    ...rest,
    ...(mode ? { mode } : {}),
    ...(effective !== undefined ? { providerModeId: effective } : {}),
  };
}

/** What the message of an answered Task change is in the conversation; `undefined` without an answer. */
function taskChangeAnswerOf({
  state,
  proposalId,
  taskId,
}: AgentTaskChange): TaskChangeAnswerOrigin | undefined {
  return state === 'allowed' || state === 'denied' || state === 'outdated'
    ? { kind: 'specflow-task-change-answer', proposalId, taskId, answer: state }
    : undefined;
}

/**
 * Whether the agent ended its Turn itself, as one that waits for an answer to its proposed Task change
 * does (ADR 0026 D24): the answer continues it. After a stop or an interruption only Continue does.
 */
const endedForAnswer = ({
  state,
  end,
}: {
  readonly state: AgentAttemptView['turn']['state'];
  readonly end?: AgentTurnEnd;
}): boolean => state === 'ended' && end?.cause === 'no-result';

/** Why a continuation with queued messages was refused, as the Composer says it. */
function continueRefusalOf(error: unknown): { reason: string; message: string } {
  if (error instanceof AgentUnavailableError) {
    return { reason: error.option.reason, message: error.option.detail ?? error.message };
  }

  // A refusal at the Turn's claim (the project's agent limit reached meanwhile): its own reason.
  if (error instanceof SessionError && error.details?.reason) {
    return { reason: error.details.reason, message: error.message };
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'refused';

  return {
    reason: code,
    message: error instanceof Error ? error.message : 'The attempt cannot continue now.',
  };
}

/**
 * The owner's answer to the agent's question: the agent's question, the labels of the options the
 * owner chose (the agent's own words) and what the owner typed (the only instruction text).
 */
function ownerAnswerOf(question: NonNullable<WorkSummary['question']>): OwnerAnswer {
  return {
    question: question.text,
    chosen: question.answer.optionIds.map(
      (id) => question.options?.find((option) => option.id === id)?.label ?? id,
    ),
    ...(question.answer.text ? { text: question.answer.text } : {}),
  };
}

/** A section after the brief: an empty line before it, when it has lines. */
const prefixed = (section: BriefSection | undefined): string[] =>
  section ? ['', ...section.lines] : [];

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

/**
 * Hears the stages of an agent start as each begins (`AgentStepExecutionStep`): the checks, the
 * attempt the workflow records, the fresh Session, the agent's Turn. A stage it never hears did not
 * happen (a continued Session opens none).
 */
export type AgentStartProgress = (stage: AgentStepExecutionStep) => void;

function unavailable(
  option: Extract<AgentOption, { kind: 'unavailable' }>,
  message: string,
): never {
  throw new AgentUnavailableError(option, message);
}

/** An option the definitions refuse, without what the Engine gives only the Runtime. */
function withoutCandidates(
  option: Extract<AgentOption, { kind: 'unavailable' }>,
): Extract<AgentOption, { kind: 'unavailable' }> {
  if (!option.session) {
    return option;
  }

  const { candidates: _candidates, facts: _facts, ...session } = option.session;

  return { ...option, session };
}

/** The startable step a new attempt would work on, from the projection. */
function nextOf(projection: ActionProjection) {
  const position = projection.position;

  return position.kind === 'not-started' || position.kind === 'ready'
    ? position.next
    : position.kind === 'blocked'
      ? position.next
      : undefined;
}

/**
 * What a new attempt would work on: the next step, or (`handOver`) the owner's active attempt the
 * agent is handed (`actions.handToAgent`), with the agent option the projection gives it.
 */
function newAttemptOf(
  projection: ActionProjection,
  handOver: boolean,
): { readonly expected: ExpectedPosition; readonly agent: AgentOption } | undefined {
  if (handOver) {
    const hand = projection.actions.handToAgent;

    return (
      hand && {
        expected: { step: hand.step, attempt: hand.attempt, handOver: true },
        agent: hand.agent,
      }
    );
  }

  const next = nextOf(projection);

  return next && { expected: { step: next.step.id }, agent: next.agent };
}

/** How a Continue launches: the attempt's own agent in its own Session. */
function continueLaunch(active: ActiveAgentAttempt): AgentLaunch {
  const { details } = active.journal.actor;

  return {
    archetype: details.archetype ?? '',
    provider: details.provider,
    model: details.model ?? '',
    ...(active.launch?.effort !== undefined ? { effort: active.launch.effort } : {}),
  };
}

function isSameSubject(
  held: { readonly specId: string; readonly taskId?: string },
  subject: WorkflowSubject,
): boolean {
  return (
    held.specId === subject.specId &&
    held.taskId === (subject.kind === 'task' ? subject.taskId : undefined)
  );
}

/**
 * The title of a fresh Session made for an agent attempt: the step and attempt it works on, and the
 * Task's title for a Task subject ("Break the solution down · attempt 2").
 */
export function sessionTitleOf(brief: Pick<AgentBrief, 'step' | 'attempt' | 'task'>): string {
  const title = `${brief.step.title} · attempt ${String(brief.attempt)}${
    brief.task ? ` · ${brief.task.title}` : ''
  }`;

  return title.length > 256 ? `${title.slice(0, 255)}…` : title;
}

/**
 * The title of a fresh agent Session when no step title was at hand, and the one Sessions were
 * created with before they were named by their step and attempt: a Session still carrying it (or
 * none) is named at read time instead (`session-titles.ts`).
 */
export const GENERIC_AGENT_SESSION_TITLE = 'Agent step execution';

const titled = (title: string | undefined) => (title !== undefined ? { title } : {});

function boundedFeedback(feedback: string | undefined): string | undefined {
  if (feedback === undefined || feedback.length <= 16384) {
    return feedback;
  }

  return feedback.slice(0, 16383) + '…';
}

/**
 * The marker of a Turn's request that is SpecFlow's brief of the step (sessions `RequestOrigin`);
 * `continuation` when the Turn continues the attempt instead of starting it.
 */
export function requestOriginOf(
  subject: WorkflowSubject,
  brief: AgentBrief,
  continuation = false,
  ownerNote?: string,
): RequestOrigin {
  const handoff = brief.handoff;
  const names = brief.handoffNames;

  return {
    kind: 'specflow-step-brief',
    specId: subject.specId,
    ...(brief.task ? { task: brief.task } : {}),
    step: brief.step,
    attempt: brief.attempt,
    ...(brief.archetype ? { archetype: brief.archetype } : {}),
    ...(continuation ? { continuation: true as const } : {}),
    ...(ownerNote !== undefined ? { ownerNote } : {}),
    ...(handoff
      ? {
          handoff:
            handoff.kind === 'transition'
              ? {
                  kind: 'transition' as const,
                  from: names ? { ...handoff.from, title: names.fromTitle } : handoff.from,
                  transition: handoff.transition,
                  ...(names?.label !== undefined ? { label: names.label } : {}),
                  ...(handoff.result !== undefined ? { result: handoff.result } : {}),
                  ...(handoff.feedback !== undefined
                    ? { feedback: boundedFeedback(handoff.feedback) }
                    : {}),
                  artifacts: [...handoff.artifacts],
                }
              : {
                  kind: 'return' as const,
                  ...(handoff.feedback !== undefined
                    ? { feedback: boundedFeedback(handoff.feedback) }
                    : {}),
                },
        }
      : {}),
  };
}

/**
 * Agent step execution (D12, D18, D19): the Runtime side of one agent attempt. Every refusal that
 * can be known comes before anything exists (the Runtime's reasons, the Engine's start checks); the
 * Engine starts the attempt with the trusted agent actor and binds the Turn; only then is a fresh
 * Session created (with the id the actor already names), so a refused start leaves no Session; the
 * Turn is dispatched with the brief, its claim bound to the attempt. A repeated request finds the
 * Turn the Engine bound for it and completes what is missing, never a second attempt or Session.
 */
export function createAgentStepExecution(dependencies: AgentStepExecutionDependencies) {
  const { engine } = dependencies;
  /** One owner message or continuation of a Session at a time, in the order asked. */
  const chains = new Map<string, Promise<unknown>>();
  /** Attempts whose Task change is answered now, until the answer is passed on or left to Continue. */
  const answering = new Set<string>();
  /** Turns whose end this process waits for to continue with the messages they did not take. */
  const watched = new Set<string>();

  function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
    const run = (chains.get(key) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => undefined);
    chains.set(key, tail);
    void tail.then(() => {
      if (chains.get(key) === tail) {
        chains.delete(key);
      }
    });

    return run;
  }

  function providerFacts(provider: string): AgentRuntimeFacts['provider'] {
    const sessions = dependencies.sessions();
    if (!sessions) {
      return undefined;
    }

    if (sessions.available(provider)) {
      return { ready: true };
    }

    const described = sessions.provider(provider);
    // Not checked yet (the Runtime checks every provider as it starts): it passes by itself, so it
    // is not said as a fault the owner has to look for (dogfood round 5, D6).
    if (described?.readiness === 'unknown' && described.reason === undefined) {
      return {
        ready: false,
        checking: true,
        detail: `SpecFlow is still checking the provider ${provider}; the Runtime has just started.`,
      };
    }

    return described
      ? { ready: false, detail: described.reason ?? `The provider ${provider} is not ready.` }
      : {
          ready: false,
          detail: `The provider ${provider} is not enabled in this Runtime.`,
          cause: 'provider-not-enabled' as const,
        };
  }

  /** `providerFacts`, with a stop on a limit the caller may not see as an agent that is unavailable. */
  function startableFacts(
    provider: string,
    { unexplained }: ProviderLimitsOf,
  ): AgentRuntimeFacts['provider'] {
    const facts = providerFacts(provider);

    return facts?.ready && unexplained.has(provider)
      ? { ready: false, detail: 'This agent is unavailable now.', cause: 'agent-unavailable' }
      : facts;
  }

  /**
   * Whether the provider can run an attempt now, a new one or a continued one: ready, and not stopped
   * by its own limit. A used-up limit alone is no reason (the owner may still start it).
   */
  function runnableFacts(
    provider: string,
    limitsOf: ProviderLimitsOf,
  ): AgentRuntimeFacts['provider'] {
    const facts = startableFacts(provider, limitsOf);
    const { blocked } = limitsOf(provider);

    return facts?.ready && blocked
      ? {
          ready: false,
          detail: `The provider ${provider} stopped its last Turn on its own limit.`,
          cause: 'provider-limit',
          ...(blocked.until !== undefined ? { until: blocked.until } : {}),
        }
      : facts;
  }

  /**
   * Why nobody can start when no agent is preselected: no enabled provider can run now, so there is
   * none the owner could choose either. The role's list is a preference: one it does not name counts
   * too. `undefined` while one can run (used-up limits, only the author). The earliest reset is said
   * when a limit stops one of them.
   */
  function nobodyRunnable(
    launches: readonly AgentLaunch[],
    limitsOf: ProviderLimitsOf,
  ): AgentRuntimeFacts['provider'] {
    const known = new Set([
      ...launches.map(({ provider }) => provider),
      ...(dependencies.sessions()?.providerIds() ?? []),
    ]);
    const facts = [...known].map((provider) => runnableFacts(provider, limitsOf));
    if (facts.some((entry) => !entry || entry.ready || entry.checking)) {
      return undefined;
    }

    const [earliest] = facts
      .filter((entry) => entry?.cause === 'provider-limit')
      .sort((a, b) => Date.parse(a?.until ?? '') - Date.parse(b?.until ?? ''));

    return earliest ?? facts[0];
  }

  /** The limits a start for `subject` is judged with; without the reasons for who may not see them. */
  async function limitsFor(
    subject: WorkflowSubject,
    authz: RequestAuthorization | undefined,
  ): Promise<ProviderLimitsOf> {
    const sessions = dependencies.sessions();

    return sessions
      ? readProviderLimits(sessions, {
          now: (dependencies.now ?? Date.now)(),
          visible: canViewLimits(authz, dependencies.projectId?.(), subject.specId),
        })
      : UNKNOWN_LIMITS;
  }

  const providerReads = (limitsOf: ProviderLimitsOf): ProviderReads => ({
    factsOf: (provider) => startableFacts(provider, limitsOf),
    describe: (provider) => dependencies.sessions()?.provider(provider),
    limitsOf,
  });

  /**
   * What the Runtime knows about an existing Session (ADR 0030): whether it exists, whether a Turn
   * runs in it, its provider's readiness, and the agent it runs. A continued Session runs its own
   * model, effort and work mode, not the agent settings': the launch names them, so the dialog and
   * the attempt's actor (its commit, its hand-off) say what really runs.
   */
  async function reuseFacts(
    sessionId: string,
    provider: string,
    limitsOf: ProviderLimitsOf,
    withContext = false,
  ): Promise<ReuseFacts> {
    const sessions = dependencies.sessions();
    if (!sessions || !(await sessions.hasSession(sessionId))) {
      return { exists: false };
    }

    const snapshot = await sessions.snapshot(sessionId, RUNTIME_ACTOR).catch((error: unknown) => {
      // Deleted since the check above: gone, like one that was gone already.
      if (error instanceof SessionError && error.code === 'SESSION_NOT_FOUND') {
        return undefined;
      }

      throw error;
    });
    if (!snapshot) {
      return { exists: false };
    }

    const own = snapshot.session;
    const workMode = sessionWorkMode(sessions.provider(own.providerId), own.providerModeId);
    const context = withContext ? await sessions.contextFill(sessionId) : undefined;

    return {
      exists: true,
      ...(own.archivedAt !== undefined ? { archived: true } : {}),
      ...(snapshot.activeTurn
        ? { busy: snapshot.activeTurn.state === 'unknown' ? ('unknown' as const) : true }
        : {}),
      ...(context ? { context } : {}),
      provider: runnableFacts(provider, limitsOf),
      own: {
        ...(own.modelId !== undefined ? { model: own.modelId } : {}),
        ...(own.effort !== undefined ? { effort: own.effort } : {}),
        ...(workMode ? { workMode } : {}),
      },
    };
  }

  /** Continue: the attempt's own Session runs its own model, effort and work mode. */
  async function asContinued(
    option: AvailableOption,
    sessionId: string,
    limitsOf: ProviderLimitsOf,
  ): Promise<AvailableOption> {
    const facts = await reuseFacts(sessionId, option.launch.provider, limitsOf);
    const own = facts.own;
    if (!own) {
      return option;
    }

    const continued = own.workMode ? { ...option, workMode: own.workMode } : option;
    if (own.model === undefined) {
      return continued;
    }

    const { effort: _configured, ...launch } = option.launch;

    return {
      ...continued,
      launch: {
        ...launch,
        model: own.model,
        ...(own.effort !== undefined ? { effort: own.effort } : {}),
      },
    };
  }

  /**
   * The default of a new attempt and the Sessions it may continue, with what the Runtime knows of
   * them: the Engine's choice (`recommendAgent`) with readiness and usage limits, made again without
   * the Sessions that can never be continued (`neverContinuable`).
   */
  async function judgedSessions(
    session: SessionOptions,
    limitsOf: ProviderLimitsOf,
    withContext: boolean,
  ): Promise<{
    readonly session: SessionOptions;
    readonly launch?: AgentLaunch;
    readonly recommendation?: AgentRecommendation;
  }> {
    const candidates = session.candidates ?? [];
    const read = new Map<string, Promise<ReuseFacts>>();
    const factsOf = ({ sessionId, launch }: SessionReuseOption): Promise<ReuseFacts> => {
      const facts =
        read.get(sessionId) ?? reuseFacts(sessionId, launch.provider, limitsOf, withContext);
      read.set(sessionId, facts);

      return facts;
    };

    // Without agent Sessions nothing is known about them; the option itself says they are off.
    const start =
      session.facts && dependencies.sessions()
        ? await chooseDefault(
            session.facts,
            candidates,
            providerReads(limitsOf),
            async ({ option }) => neverContinuable(await factsOf(option)),
          )
        : { session: chooseSessions(candidates) };
    const chosen = start.session;
    const reuse = await Promise.all(
      chosen.reuse.map(async ({ option }) => withReuseFacts(option, await factsOf(option))),
    );

    return { ...start, session: withReuseOptions(session, chosen, reuse) };
  }

  /** The launch's model as the provider offers it, with the work mode a new Session runs it in. */
  function asOffered(option: AvailableOption): AvailableOption {
    const described = dependencies.sessions()?.provider(option.launch.provider);
    const offered = withOfferedModel(option, described?.models);
    const mode = offered.launch.model ? workModeFor(described, offered.launch.model) : undefined;

    return mode
      ? { ...offered, workMode: { providerModeId: mode.providerModeId, title: mode.title } }
      : offered;
  }

  /**
   * A new attempt's option as the Runtime judges it: when `sessions` asks for them, the default, the
   * Sessions it could continue (`with-context`: how full their context is too, for the explicit
   * check) and the agent proposed for a new one; its model as the provider offers it and its work
   * mode. A start names its Session and agent, so it asks for none.
   */
  async function asNew(
    option: AvailableOption,
    sessions: 'none' | 'listed' | 'with-context',
    limitsOf: ProviderLimitsOf,
  ): Promise<AvailableOption> {
    const { session, ...rest } = option;
    if (!session || sessions === 'none') {
      return asOffered(rest);
    }

    const start = await judgedSessions(session, limitsOf, sessions === 'with-context');
    const roleAgents =
      session.facts && offeredFacts(session.facts, providerReads(limitsOf).describe).launches;

    return {
      ...asOffered(withAgent(rest, start.launch)),
      session: start.session,
      ...(start.recommendation ? { recommendation: start.recommendation } : {}),
      ...(limitsOf.stopped.length > 0 ? { stoppedProviders: limitsOf.stopped } : {}),
      ...(roleAgents?.length ? { roleAgents } : {}),
    };
  }

  /**
   * Refuse a start that accepts the default it was shown when the default is another one by now
   * (another Session, provider, model or effort). Nothing is written, and nothing else is started in
   * its place: the option carries the default of now for the owner to look at.
   */
  async function refuseChangedDefault(
    asked: AvailableOption,
    request: AgentStepExecutionRequest,
    selection: SessionSelection,
    limitsOf: ProviderLimitsOf,
  ): Promise<void> {
    const now = await asNew(asked, 'listed', limitsOf);
    const preferred = now.session?.preferred ?? { kind: 'fresh' };
    let same: boolean;
    if (selection.kind === 'reuse') {
      same = preferred.kind === 'reuse' && preferred.sessionId === selection.sessionId;
    } else {
      const { provider, model, asRecommended } = request;
      const { effort } = typeof asRecommended === 'object' ? asRecommended : request;
      if (provider === undefined || model === undefined) {
        invalid('Name the provider and the model of the default you accept.');
      }

      // The model as the provider offers it: the default may have been read before it listed them.
      const { launch } = asOffered({
        kind: 'available',
        launch: {
          archetype: now.launch.archetype,
          provider,
          model,
          ...(effort !== undefined ? { effort } : {}),
        },
      });
      same =
        preferred.kind === 'fresh' &&
        launch.provider === now.launch.provider &&
        launch.model === now.launch.model &&
        launch.effort === now.launch.effort;
    }

    if (!same) {
      unavailable(
        { kind: 'unavailable', reason: 'recommendation-changed', ...launchOf(now) },
        'The default of this start changed; nothing was started.',
      );
    }
  }

  /**
   * Refuse a start with the Sessions the owner can choose instead, judged only now that they are
   * needed: a start that runs reads only the Session it names.
   */
  async function refuseStart(
    refusal: Extract<AgentOption, { kind: 'unavailable' }>,
    asked: AvailableOption,
    limitsOf: ProviderLimitsOf,
    message: string,
  ): Promise<never> {
    return unavailable(
      asked.session
        ? {
            ...refusal,
            session: (await judgedSessions(asked.session, limitsOf, false)).session,
            ...(limitsOf.stopped.length > 0 ? { stoppedProviders: limitsOf.stopped } : {}),
          }
        : refusal,
      message,
    );
  }

  /** What every start depends on besides its step: Sessions, its provider, the checkout and a place. */
  async function runtimeFacts(
    workspaceId: string | undefined,
    provider: AgentRuntimeFacts['provider'],
    authz: RequestAuthorization | undefined,
  ): Promise<AgentRuntimeFacts> {
    const max = dependencies.maxConcurrentAgents;

    return {
      sessions: dependencies.sessions() !== undefined,
      ...(provider ? { provider } : {}),
      ...(workspaceId !== undefined
        ? {
            gitOperation: await engine.unfinishedGitOperation(workspaceId),
            busy: await redactBusyWriter(await engine.busyWriter(workspaceId), {
              authz,
              projectId: dependencies.projectId?.(),
              sessionOwners: dependencies.sessionOwners?.(),
            }),
          }
        : {}),
      ...(max !== undefined ? { agents: await agentSlots(max) } : {}),
    };
  }

  /**
   * Whether an agent that belongs to no step could start in the checkout of the Specification now, in a
   * new Session (a decision carried out): judged as the start of a step, without the step's own checks.
   */
  async function checkSession(
    specId: string,
    launch: AgentLaunch,
    authz?: RequestAuthorization,
  ): Promise<AgentOption> {
    const limitsOf = await limitsFor({ kind: 'specification', specId }, authz);
    const option = withRuntimeReasons(
      asOffered({ kind: 'available', launch }),
      await runtimeFacts(
        await engine.workspaceIdOf(specId),
        runnableFacts(launch.provider, limitsOf),
        authz,
      ),
    );

    return option.kind === 'available' ? { ...option, baseline: 'unchecked' } : option;
  }

  /** The slots of the project's limit taken now, and how many by a crashed attempt's claim. */
  async function agentSlots(max: number): Promise<NonNullable<AgentRuntimeFacts['agents']>> {
    const claims = await engine.runningAgents();
    const sessions = dependencies.sessions();
    const awaitingRecovery = sessions
      ? claims.filter((invocationId) => !sessions.runsInvocation(invocationId)).length
      : 0;

    return { running: claims.length, max, ...(awaitingRecovery > 0 ? { awaitingRecovery } : {}) };
  }

  /**
   * The option with the Runtime's reasons. `checkout` reads the checkout's baseline (Git): the
   * explicit check and the start; the projection never does and says `baseline: unchecked`.
   * `start`: what the option is judged for. `continue` the active attempt in its own Session; a new
   * attempt in the Session the owner chose (the start), or in any it may (the projection and the
   * check: a preselected agent that cannot run does not block a Session that can be continued).
   */
  async function judged(
    given: AgentOption,
    subject: WorkflowSubject,
    expected: ExpectedPosition,
    checkout: boolean,
    start: { readonly continue: string } | { readonly session?: SessionSelection } = {},
    authz?: RequestAuthorization,
  ): Promise<AgentOption> {
    if (given.kind === 'unavailable') {
      return withoutCandidates(given);
    }

    // A configured model the provider does not offer is no model: the owner chooses one, and the
    // unknown id is never shown.
    const selection = 'session' in start ? start.session : undefined;
    // The context is what the owner chooses by: read for the check. A start has chosen: the Session
    // it names is judged on its own.
    const limitsOf = await limitsFor(subject, authz);
    const judgedOption =
      'continue' in start
        ? await asContinued(given, start.continue, limitsOf)
        : await asNew(
            given,
            selection !== undefined ? 'none' : checkout ? 'with-context' : 'listed',
            limitsOf,
          );
    // The launch's provider is the one that runs unless the start continues another Session.
    const launchProvider =
      judgedOption.launch.provider !== '' && selection?.kind !== 'reuse'
        ? runnableFacts(judgedOption.launch.provider, limitsOf)
        : judgedOption.launch.provider === '' && selection === undefined
          ? nobodyRunnable(given.session?.facts?.launches ?? [], limitsOf)
          : undefined;
    // The preselected agent of a new Session not being ready does not block a Session that can be
    // continued: the option stays available, and the dialog's agent picker says which agents are
    // ready. A new Session stays possible (`canStartFresh` is the definitions' word, not the default
    // provider's readiness): the owner may start it with another ready agent the role allows.
    const continuable =
      selection === undefined && judgedOption.session?.reuse.some((entry) => entry.available);
    const freshBlocked = launchProvider?.ready === false && continuable === true;
    const option: AvailableOption = judgedOption;
    const workspaceId = await engine.workspaceIdOf(subject.specId);
    // No agent preselected (`providerRequired`): the owner's choice is judged at the start, and
    // there is none when no enabled provider can run.
    const facts = await runtimeFacts(workspaceId, freshBlocked ? undefined : launchProvider, authz);
    const first = withRuntimeReasons(option, facts);
    if (first.kind === 'unavailable') {
      return first;
    }

    if (!checkout) {
      return { ...option, baseline: 'unchecked' };
    }

    const { baseline: _unchecked, ...checked } = option;

    if (workspaceId === undefined) {
      return checked;
    }

    // Read with the baseline, so the owner learns before the start that the agent could not read
    // its profile (the start refuses it the same way).
    const profile = await engine.profileProblem(
      subject,
      workspaceId,
      expected,
      checked.launch.archetype,
    );

    return withRuntimeReasons(checked, {
      ...facts,
      ...(profile !== undefined ? { profile: { detail: profile } } : {}),
      baseline: await engine.baseline(subject, workspaceId, expected),
    });
  }

  /** Where the attempt's current Turn is (`turnReading`). */
  async function turnState(active: ActiveAgentAttempt): Promise<AgentAttemptView['turn']['state']> {
    return (await turnReading(active)).state;
  }

  /**
   * Where the attempt's current Turn is, from its Session, then its execution claim, and for an
   * `ended` Turn why it ended, from the Session's record of it (`turnEndOf`; none for a Turn the
   * Session has no outcome for, and without Sessions). One store read answers both.
   */
  async function turnReading(active: ActiveAgentAttempt): Promise<{
    readonly state: AgentAttemptView['turn']['state'];
    readonly end?: AgentTurnEnd;
  }> {
    const turn = active.journal.turns.at(-1)!;
    const sessionId = active.journal.actor.details.sessionId ?? '';
    const sessions = dependencies.sessions();
    const recorded = sessions ? await sessions.turnEnding(sessionId, turn.turnId) : undefined;
    // A Session that does not exist is its own state, never read as an ended Turn.
    if (recorded && !recorded.session) {
      return { state: 'session-missing' };
    }

    const ended = () => {
      const end = recorded?.ending
        ? turnEndOf(recorded.ending, active.journal.proposal?.invocationId === turn.invocationId)
        : undefined;

      return { state: 'ended' as const, ...(end ? { end } : {}) };
    };

    if (turn.finalizedAt !== undefined) {
      return ended();
    }

    const phase = await engine.claimPhase(turn.invocationId);
    if (phase === 'unknown') {
      return { state: 'unknown' };
    }

    const activeTurn = sessions
      ? (await sessions.snapshot(sessionId, RUNTIME_ACTOR)).activeTurn
      : undefined;
    if (activeTurn?.turnId === turn.turnId) {
      return {
        state:
          activeTurn.state === 'cancelling'
            ? 'stopping'
            : activeTurn.state === 'unknown'
              ? 'unknown'
              : 'working',
      };
    }

    return phase !== undefined && phase !== 'settled' ? { state: 'working' } : ended();
  }

  /** The Turns (by invocation) whose start runs in this process now, with the calls that make it. */
  const starting = new Map<string, Set<Promise<unknown>>>();

  /**
   * What a reader is told of the attempt's current Turn (`shown`), beside what is recorded of it. A
   * Turn is bound before its Session exists and before it is claimed, so until its start is through it
   * reads like one that ended or never got its Session. While that start runs in this process it is
   * shown as `working`. So is a Turn that ended for the owner's answer to a Task change, while that
   * answer is passed on to the next one. After a crash nothing is starting, and the record is shown as it
   * is. Only for readers: a start, a message and a recovery go by the record.
   */
  async function shownReading(active: ActiveAgentAttempt) {
    const recorded = await turnReading(active);
    const turn = active.journal.turns.at(-1)!;
    const inFlight =
      ((recorded.state === 'session-missing' || recorded.state === 'ended') &&
        recorded.end === undefined &&
        turn.finalizedAt === undefined &&
        starting.has(turn.invocationId)) ||
      (answering.has(active.attemptId) &&
        endedForAnswer(recorded) &&
        !hasOpenTaskChange(active.journal));

    const { end, ...reading } = recorded;

    return {
      ...reading,
      ...(end && !inFlight ? { end } : {}),
      shown: inFlight ? ('working' as const) : recorded.state,
      inFlight,
    };
  }

  /** Whether the Turn ended and the agent has not got a message of the owner: Continue passes it on. */
  async function ownerMessageWaits(
    journal: AgentAttemptJournal,
    state: AgentAttemptView['turn']['state'],
  ): Promise<boolean> {
    return state === 'ended' && (await notDeliveredOf(journal)).length > 0;
  }

  /** The pending question or permission of the attempt's working Turn, if its Session has one. */
  async function ownerWait(
    active: ActiveAgentAttempt,
    state: AgentAttemptView['turn']['state'],
  ): Promise<AgentAttemptView['turn']['waitingForOwner']> {
    const sessions = dependencies.sessions();
    if (!sessions || state !== 'working') {
      return undefined;
    }

    const turn = active.journal.turns.at(-1)!;
    const { interaction } = await sessions.snapshot(
      active.journal.actor.details.sessionId ?? '',
      RUNTIME_ACTOR,
    );

    return interaction?.turnId === turn.turnId
      ? { kind: interaction.kind, interactionId: interaction.interactionId }
      : undefined;
  }

  /** Whether Continue can start now: only once the Turn ended. */
  async function continueOption(
    active: ActiveAgentAttempt,
    subject: WorkflowSubject,
    state: AgentAttemptView['turn']['state'],
    checkout: boolean,
    authz?: RequestAuthorization,
  ): Promise<AgentOption> {
    const launch = continueLaunch(active);
    // Interrupted by the owner (ADR 0036): no Turn of it runs again; the next attempt continues.
    if (active.journal.interruption !== undefined) {
      return {
        kind: 'unavailable',
        reason: 'interrupted',
        detail:
          'You interrupted this attempt; it takes no more Turns. Run the step again to continue the work.',
        launch,
      };
    }

    // A suspension held for the owner (#328): Confirm or Reject decides it before any Turn runs,
    // whatever became of the Session; that is what the owner acts on first.
    if (active.journal.proposal?.state === 'held') {
      return {
        kind: 'unavailable',
        reason: 'held-suspension',
        detail:
          'The agent proposes to suspend this step and waits for you: confirm or reject it first.',
        launch,
      };
    }

    if (state === 'session-missing' && active.launch?.session !== 'fresh') {
      return {
        kind: 'unavailable',
        reason: 'session-unavailable',
        detail: 'The Session this attempt continues no longer exists.',
        launch,
      };
    }

    if (state !== 'ended' && state !== 'session-missing') {
      return { ...notEnded(state === 'unknown'), launch };
    }

    return judged(
      { kind: 'available', launch },
      subject,
      { step: active.step, attempt: active.attempt },
      checkout,
      { continue: active.journal.actor.details.sessionId ?? '' },
      authz,
    );
  }

  async function attemptView(
    active: ActiveAgentAttempt,
    subject: WorkflowSubject,
    authz?: RequestAuthorization,
  ): Promise<AgentAttemptView> {
    const { journal } = active;
    const turn = journal.turns.at(-1)!;
    const actor = journal.actor;
    const { state, shown, inFlight, end: recorded } = await shownReading(active);
    const end =
      recorded && !canViewLimits(authz, dependencies.projectId?.(), subject.specId)
        ? withoutLimitCause(recorded)
        : recorded;
    const waitingForOwner = await ownerWait(active, state);
    const proposal = journal.proposal;
    const taskChange = openTaskChangeOf(journal);

    return {
      attemptId: active.attemptId,
      step: active.step,
      attempt: active.attempt,
      sessionId: actor.details.sessionId ?? '',
      provider: actor.details.provider,
      ...(actor.details.model !== undefined ? { model: actor.details.model } : {}),
      turn: {
        turnId: turn.turnId,
        state: shown,
        boundAt: turn.boundAt,
        ...(turn.finalizedAt !== undefined && !inFlight ? { endedAt: turn.finalizedAt } : {}),
        ...(end ? { end } : {}),
        ...(waitingForOwner ? { waitingForOwner } : {}),
      },
      turns: journal.turns.length,
      ...(taskChange ? { taskChange: taskChangeOf(journal, taskChange) } : {}),
      ...((await ownerMessageWaits(journal, shown)) ? { ownerMessageWaits: true as const } : {}),
      ...(proposal
        ? {
            proposal: {
              transition: proposal.transition,
              state: proposal.state,
              submittedAt: proposal.submittedAt,
              ...(proposal.refusal
                ? {
                    refusal: {
                      code: proposal.refusal.code,
                      message: proposal.refusal.message,
                      ...(proposal.refusal.attribution
                        ? { paths: [...proposal.refusal.attribution.paths] }
                        : {}),
                    },
                  }
                : {}),
            },
          }
        : {}),
      continue: await continueOption(active, subject, shown, false, authz),
      ...(journal.returnRequest && journal.returnRequest.state !== 'applied'
        ? {
            returnRequest: {
              to: journal.returnRequest.step,
              requestedAt: journal.returnRequest.requestedAt,
              state: journal.returnRequest.state,
              ...(journal.returnRequest.refusal
                ? {
                    refusal: {
                      code: journal.returnRequest.refusal.code,
                      message: journal.returnRequest.refusal.message,
                    },
                  }
                : {}),
              ...(journal.returnRequest.state === 'requested'
                ? state === 'ended' || state === 'session-missing'
                  ? // The Turn never ran or has ended without its finalize applying it (an
                    // abandoned start): it applies at the owner's next action (Return, Take over).
                    { appliesOn: 'next-action' as const }
                  : { stop: state === 'stopping' ? ('sent' as const) : ('failed' as const) }
                : {}),
            },
          }
        : {}),
      takeOver: await takeOverOption(active, shown),
      work: await engine.work(subject, active),
      interrupt: await interruptOption(active, shown),
    };
  }

  /**
   * The view of an attempt this Project has no record of. Only the owner can know whether its agent
   * runs somewhere else, so nothing is started for it; Take over is the way on. While an unsettled
   * claim shows its agent in this clone, it reads as every agent that works or whose outcome is unknown.
   */
  async function unrecordedView(active: UnrecordedAgentAttempt): Promise<AgentAttemptView> {
    const { provider, model } = active.actor.details;
    const { state, sessionId, turnId, waitingForOwner } = await unrecordedTurn(active);
    const common = {
      attemptId: active.attemptId,
      step: active.step,
      attempt: active.attempt,
      sessionId,
      provider,
      ...(model !== undefined ? { model } : {}),
      turn: {
        turnId,
        state,
        boundAt: active.startedAt,
        ...(waitingForOwner ? { waitingForOwner } : {}),
      },
      turns: 1,
      work: {
        documents: [],
        mixed: [],
        tasks: [],
        declared: [],
        commit: { state: 'none' as const },
      },
    };
    if (state !== 'unrecorded') {
      const reason = state === 'unknown' ? 'outcome-unknown' : 'agent-working';

      return {
        ...common,
        continue: notEnded(state === 'unknown'),
        takeOver: { kind: 'unavailable', reason },
        interrupt: { kind: 'unavailable', reason },
      };
    }

    const session = (await dependencies.sessions()?.turnEnding(sessionId, ''))?.session === true;

    return {
      ...common,
      continue: {
        kind: 'unavailable',
        detail: NO_RECORD,
        ...(session
          ? { reason: 'checkout-busy', cause: 'attempt-outcome-unknown' }
          : { reason: 'session-unavailable' }),
      },
      takeOver: { kind: 'available' },
      interrupt: { kind: 'unavailable', reason: 'outcome-unknown' },
    };
  }

  /**
   * Where the Turn of an attempt without a journal is: by its unsettled claim, which says too whether
   * the outcome is known, and by its Session, which still names the Turn it runs. Without a claim
   * `unrecorded`, with an empty `turnId`.
   */
  async function unrecordedTurn({ actor, claim }: UnrecordedAgentAttempt): Promise<{
    readonly state: 'working' | 'stopping' | 'unknown' | 'unrecorded';
    readonly sessionId: string;
    readonly turnId: string;
    readonly waitingForOwner?: AgentAttemptView['turn']['waitingForOwner'];
  }> {
    if (!claim) {
      return { state: 'unrecorded', sessionId: actor.details.sessionId ?? '', turnId: '' };
    }

    const { sessionId } = claim;
    const sessions = dependencies.sessions();
    const session = (await sessions?.turnEnding(sessionId, ''))?.session === true;
    const read = session ? await sessions?.snapshot(sessionId, RUNTIME_ACTOR) : undefined;
    const turnId = read?.activeTurn?.turnId ?? '';
    if (claim.phase === 'unknown') {
      return { state: 'unknown', sessionId, turnId };
    }

    const interaction = read?.interaction;

    return {
      state: read?.activeTurn?.state === 'cancelling' ? 'stopping' : 'working',
      sessionId,
      turnId,
      ...(interaction?.turnId === turnId
        ? {
            waitingForOwner: { kind: interaction.kind, interactionId: interaction.interactionId },
          }
        : {}),
    };
  }

  /**
   * Whether the owner can interrupt the attempt now (ADR 0036): never while its Turn runs, is
   * stopping or its outcome is unknown (the Session's reading), else the Engine's judgement from its
   * journal, claim, holds and ledger (Git-free; the interrupt reads the checkout).
   */
  async function interruptOption(
    active: ActiveAgentAttempt,
    state: AgentAttemptView['turn']['state'],
  ): Promise<AgentAttemptView['interrupt']> {
    if (state === 'working' || state === 'stopping') {
      return { kind: 'unavailable', reason: 'agent-working' };
    }

    if (state === 'unknown') {
      return { kind: 'unavailable', reason: 'outcome-unknown' };
    }

    return engine.interruptOption(active.journal);
  }

  /**
   * Where the subject's open agent attempt's current Turn is (the Specification Now's active works):
   * its state as the attempt view reads it (`turnState`), whether its proposed result is being
   * applied, and when the Turn started and ended. `waiting` also asks its Session whether a working
   * agent waits for an answer of the owner. `taskChangeAt`: when the agent asked for a change of its
   * Task that the owner has not answered; it waits for that whether its Turn runs or ended. `starting`: the Turn is `working` only because its start
   * runs in this process now; it was not sent yet. `unrecorded`: this Project has no record of the
   * attempt, and no claim shows its agent here. Git-free; `undefined` when no agent attempt is open.
   */
  async function turnActivity(
    subject: WorkflowSubject,
    options: { readonly waiting?: true } = {},
  ): Promise<
    | {
        readonly step: string;
        readonly attempt: number;
        readonly turn: AgentAttemptView['turn']['state'];
        readonly starting?: true;
        readonly applying?: boolean;
        readonly waitingForOwner?: true;
        readonly taskChangeAt?: string;
        readonly startedAt: string;
        readonly endedAt?: string;
        readonly end?: AgentTurnEnd;
      }
    | undefined
  > {
    const active = await engine.activeAttempt(subject);
    if (!active) {
      const unrecorded = await engine.unrecordedAttempt(subject);
      if (!unrecorded) {
        return undefined;
      }

      const { state, waitingForOwner } = await unrecordedTurn(unrecorded);

      return {
        step: unrecorded.step,
        attempt: unrecorded.attempt,
        turn: state,
        ...(options.waiting === true && waitingForOwner ? { waitingForOwner: true as const } : {}),
        startedAt: unrecorded.startedAt,
      };
    }

    const turn = active.journal.turns.at(-1)!;
    const { state, shown, inFlight, end } = await shownReading(active);
    const asks =
      state === 'working' || state === 'ended' ? openTaskChangeOf(active.journal) : undefined;
    const waits =
      options.waiting === true &&
      (asks !== undefined || (await ownerWait(active, state)) !== undefined);

    const { proposal, returnRequest } = active.journal;
    // The refused result of an earlier Turn, a return, or a message the agent has not got is what the
    // owner has to know then, not that the last Turn ended without a result: that alone reads as a
    // wait for an answer. Before the Turn is finalized its end stays, since without both it would read as never sent.
    const superseded =
      end?.cause === 'no-result' &&
      turn.finalizedAt !== undefined &&
      (proposal !== undefined ||
        (returnRequest !== undefined && returnRequest.state !== 'applied') ||
        (await ownerMessageWaits(active.journal, shown)));

    return {
      step: active.step,
      attempt: active.attempt,
      turn: shown,
      ...(inFlight ? { starting: true as const } : {}),
      ...(proposal?.state === 'pending' ? { applying: true } : {}),
      ...(waits ? { waitingForOwner: true as const } : {}),
      ...(asks ? { taskChangeAt: asks.proposedAt } : {}),
      startedAt: turn.boundAt,
      ...(turn.finalizedAt !== undefined ? { endedAt: turn.finalizedAt } : {}),
      ...(end && !superseded ? { end } : {}),
    };
  }

  /** Whether this request started the attempt. An attempt without a journal here proves nothing: `false`. */
  async function startedBy(attemptId: string, requestId: string): Promise<boolean> {
    const journal = await engine.journalOf(attemptId);

    return journal?.turns[0]?.invocationId === derivedId(requestId, 'invocation');
  }

  /**
   * Whether Take over can run now: only once the agent's process is proven ended (its last Turn's
   * claim settled, or never admitted) and no return of the attempt waits to apply. A bound Turn
   * whose Session is still starting it (no claim yet) is `agent-working` too: Take over waits until
   * it runs and is stopped, or its start fails (a Take over that lands first refuses that Turn's
   * admission, so it never runs).
   */
  async function takeOverOption(
    active: ActiveAgentAttempt,
    state: AgentAttemptView['turn']['state'],
  ): Promise<AgentAttemptView['takeOver']> {
    if (active.journal.interruption) {
      // The owner's interrupt has started (ADR 0036): it completes, and the Engine refuses a Take
      // over of the attempt meanwhile.
      return { kind: 'unavailable', reason: 'interrupting' };
    }

    if (active.journal.returnRequest?.state === 'requested') {
      return { kind: 'unavailable', reason: 'return-requested' };
    }

    if (state === 'unknown') {
      return { kind: 'unavailable', reason: 'outcome-unknown' };
    }

    if (state === 'working' || state === 'stopping') {
      return { kind: 'unavailable', reason: 'agent-working' };
    }

    const phase = await engine.claimPhase(active.journal.turns.at(-1)!.invocationId);
    if (phase === 'unknown') {
      return { kind: 'unavailable', reason: 'outcome-unknown' };
    }

    return phase === undefined || phase === 'settled'
      ? { kind: 'available' }
      : { kind: 'unavailable', reason: 'agent-working' };
  }

  /**
   * The projection with the Runtime's agent reasons and the active agent attempt. Read path: no Git
   * (the baseline is `unchecked`; `check` reads it).
   */
  async function decorate(
    subject: WorkflowSubject,
    projection: ActionProjection,
    authz?: RequestAuthorization,
  ): Promise<ActionProjection> {
    const workspaceId = await engine.workspaceIdOf(subject.specId);
    const [own, rawHold] = await Promise.all([
      decorateOwn(subject, projection, authz),
      workspaceId === undefined ? undefined : engine.checkoutHold(workspaceId, subject.specId),
    ]);

    // The subject's own agent is its `agentAttempt`; the hold names another subject's in the same
    // checkout (another Task of it, or a Specification sharing the checkout), or a Session's own Turn
    // (named as this Specification, and kept on its own projection too).
    const sameSubject = rawHold && 'subject' in rawHold && isSameSubject(rawHold.subject, subject);
    const isTurn = rawHold && 'sessionTurn' in rawHold && rawHold.sessionTurn === true;
    const hold =
      rawHold && (isTurn || !sameSubject)
        ? await redactCheckoutHold(rawHold, {
            authz,
            projectId: dependencies.projectId?.(),
            sessionOwners: dependencies.sessionOwners?.(),
          })
        : undefined;

    return hold ? { ...own, checkoutHold: hold } : own;
  }

  /** The projection with the Runtime's agent reasons and the subject's own agent attempt. */
  async function decorateOwn(
    subject: WorkflowSubject,
    projection: ActionProjection,
    authz?: RequestAuthorization,
  ): Promise<ActionProjection> {
    const position = projection.position;
    if ((position.kind === 'not-started' || position.kind === 'ready') && position.next) {
      const next = position.next;
      const agent = await judged(next.agent, subject, { step: next.step.id }, false, {}, authz);
      const interrupted =
        position.kind === 'ready' ? await engine.interruptedAttempt(subject) : undefined;

      return {
        ...projection,
        position: { ...position, next: { ...next, agent } },
        ...(interrupted ? { interrupted } : {}),
      };
    }

    if (position.kind === 'blocked') {
      // A run that rests ready at an interrupted attempt's step, whose next start is blocked.
      const interrupted = await engine.interruptedAttempt(subject);

      return interrupted ? { ...projection, interrupted } : projection;
    }

    const hand = projection.actions.handToAgent;
    if (position.kind === 'active' && hand) {
      // The owner's attempt: Hand to agent says which agent would run, or why none can.
      const agent = await judged(
        hand.agent,
        subject,
        { step: hand.step, attempt: hand.attempt, handOver: true },
        false,
        {},
        authz,
      );

      return { ...projection, actions: { ...projection.actions, handToAgent: { ...hand, agent } } };
    }

    if (position.kind === 'active' && position.attempt.actor.class === 'agent') {
      const active = await engine.activeAttempt(subject);

      if (active) {
        return { ...projection, agentAttempt: await attemptView(active, subject, authz) };
      }

      const unrecorded = await engine.unrecordedAttempt(subject);

      return unrecorded
        ? { ...projection, agentAttempt: await unrecordedView(unrecorded) }
        : projection;
    }

    if (position.kind === 'awaiting-confirmation') {
      // What the owner told the agent that it never got: listed before the owner decides.
      const notDelivered = await notDeliveredOf(await engine.lastAttemptJournal(subject));

      return notDelivered.length > 0
        ? { ...projection, position: { ...position, notDelivered } }
        : projection;
    }

    return projection;
  }

  /** The attempt's owner messages the agent never got (a recorded delivery excluded). */
  async function notDeliveredOf(journal: AgentAttemptJournal | undefined): Promise<string[]> {
    const sessions = dependencies.sessions();
    const sessionId = journal?.actor.details.sessionId ?? '';
    const texts: string[] = [];
    for (const message of journal ? pendingAgentOwnerMessages(journal) : []) {
      if (!(message.state === 'sent' && (await sessions?.hasEntry(sessionId, message.messageId)))) {
        texts.push(message.text);
      }
    }

    return texts;
  }

  /**
   * The explicit check the Run with agent dialog runs when it opens (explain before action): the full
   * availability of what a start would work on now, the checkout's baseline included.
   */
  async function check(
    subject: WorkflowSubject,
    authz?: RequestAuthorization,
  ): Promise<{
    readonly position: AgentStepExecutionCheck['position'];
    readonly agent: AgentOption;
  }> {
    const projection = await engine.actions(subject);
    const position = projection.position;
    if (position.kind === 'active') {
      const active = await engine.activeAttempt(subject);
      if (!active) {
        // The owner's attempt: what Hand to agent would start, the owner's own work included.
        const hand = newAttemptOf(projection, true);
        if (!hand) {
          throw new WorkflowError(
            'WORKFLOW_POSITION_INVALID',
            position.attempt.actor.class === 'agent'
              ? NO_RECORD
              : 'A person works on the active step, and an agent cannot do it.',
          );
        }

        return {
          position: hand.expected,
          agent: await judged(hand.agent, subject, hand.expected, true, {}, authz),
        };
      }

      return {
        position: { step: active.step, attempt: active.attempt },
        agent: await continueOption(
          active,
          subject,
          (await shownReading(active)).shown,
          true,
          authz,
        ),
      };
    }

    const next = nextOf(projection);
    if (!next) {
      throw new WorkflowError('WORKFLOW_POSITION_INVALID', 'No step can be started now.');
    }

    return {
      position: { step: next.step.id },
      agent: await judged(next.agent, subject, { step: next.step.id }, true, {}, authz),
    };
  }

  /**
   * Whether a new agent could start in this project now, before anything exists for it (Create with
   * an agent, explain before action): the project's limit of agents at once, judged as every start
   * judges it. The provider, the checkout and the step are the start's own checks.
   */
  async function admission(): Promise<{
    readonly blocker?: Extract<AgentOption, { kind: 'unavailable' }>;
  }> {
    const max = dependencies.maxConcurrentAgents;
    const detail = max === undefined ? undefined : agentLimitDetail(await agentSlots(max));

    return detail === undefined
      ? {}
      : { blocker: { kind: 'unavailable', reason: 'agent-limit', detail } };
  }

  /** The tool rules of a Turn: the archetype's allowlist for this provider, else the default (D20). */
  async function permissionsFor({
    archetype = '',
    provider,
  }: Pick<AgentActor['details'], 'archetype' | 'provider'>): Promise<AttemptPermissions> {
    const own = await engine.archetypeAllowlist(archetype, provider);

    // An absent or empty allow means no list of its own.
    return own !== undefined && own.length > 0
      ? { source: 'archetype', allow: own }
      : { source: 'default', allow: defaultAgentAllowlist(provider) };
  }

  /**
   * What a Turn is started with, as the attempt records it: the rules the Runtime applies (one it
   * does not recognise is ignored by the Turn, `planPermissionAllowlist`) and the mode it runs in.
   */
  function appliedSettingsOf(
    sessions: AgentStepSessions,
    permissions: AttemptPermissions,
    selection: SessionTurnSelection | undefined,
  ): AppliedTurnSettings {
    const title =
      selection &&
      sessionWorkMode(sessions.provider(selection.providerId), selection.providerModeId)?.title;

    return {
      permissions: {
        source: permissions.source,
        allow: partitionAgentPermissionRules(permissions.allow).accepted,
      },
      ...(selection
        ? {
            workMode: {
              mode: selection.mode,
              ...(selection.providerModeId !== undefined
                ? { providerModeId: selection.providerModeId }
                : {}),
              ...(title !== undefined ? { title } : {}),
            },
          }
        : {}),
    };
  }

  /** The provider mode a fresh Session of `actor` is created in (`workModeFor`), as a selection field. */
  function freshWorkMode(
    sessions: AgentStepSessions,
    actor: AgentActor,
  ): { readonly providerModeId?: string; readonly mode?: SessionMode } {
    const mode = workModeFor(sessions.provider(actor.details.provider), actor.details.model ?? '');

    return mode ? { providerModeId: mode.providerModeId, mode: mode.mode } : {};
  }

  /** A Session title from the projection, when no brief is at hand (a create a failure left out). */
  async function stepTitleOf(
    subject: WorkflowSubject,
    step: string,
    attempt: number,
  ): Promise<string | undefined> {
    const position = (await engine.actions(subject)).position;

    return position.kind === 'active' && position.step.id === step
      ? sessionTitleOf({ step: { id: step, title: position.step.title }, attempt })
      : undefined;
  }

  /**
   * The attempt with every `sent` message whose Turn ended reconciled against the Session's
   * transcript: one the conversation recorded (its entry is the message's id) was delivered, even
   * when a restart came between that record and the journal's, so no Turn sends it again.
   */
  async function reconciled(
    subject: WorkflowSubject,
    active: ActiveAgentAttempt,
  ): Promise<ActiveAgentAttempt> {
    const sessions = dependencies.sessions();
    const sessionId = active.journal.actor.details.sessionId ?? '';
    const stale = staleSent(active.journal);
    if (!sessions || stale.length === 0) {
      return active;
    }

    let changed = false;
    for (const message of stale) {
      if (await sessions.hasEntry(sessionId, message.messageId)) {
        await engine.markOwnerMessage({
          attemptId: active.attemptId,
          messageId: message.messageId,
          state: 'delivered',
        });
        changed = true;
      }
    }

    return changed ? ((await engine.activeAttempt(subject)) ?? active) : active;
  }

  /** The open agent attempt whose Session `sessionId` is, if any, reconciled (`reconciled`). */
  async function attemptOf(
    subject: WorkflowSubject,
    sessionId: string,
  ): Promise<ActiveAgentAttempt | undefined> {
    const active = await engine.activeAttempt(subject);

    return active?.journal.actor.details.sessionId === sessionId
      ? reconciled(subject, active)
      : undefined;
  }

  /**
   * How the Session's Composer reaches the agent of its open attempt (`SessionInfo.agentAttempt`):
   * `undefined` when the Session is not the one an open attempt works in.
   */
  async function attemptMessaging(
    subject: WorkflowSubject,
    sessionId: string,
    latestAttemptId?: string,
  ): Promise<AttemptMessaging | undefined> {
    const sessions = dependencies.sessions();
    const inputOf = (provider: string) =>
      sessions?.acceptsTurnInput(provider) ? ('live' as const) : ('after-step' as const);
    const active = await attemptOf(subject, sessionId);
    const changesOf = (journal: AgentAttemptJournal) =>
      journal.taskChanges?.length ? { taskChanges: taskChangesOf(journal) } : {};
    if (active) {
      const { journal } = active;

      return {
        ...changesOf(journal),
        attemptId: active.attemptId,
        open: true,
        input: inputOf(journal.actor.details.provider),
        // Every message not delivered yet: queued, or written into the running Turn and not yet
        // acknowledged by the provider.
        messages: (journal.ownerMessages ?? [])
          .filter((message) => message.state !== 'delivered')
          .map(({ messageId, text, sentAt }) => ({ messageId, text, sentAt, state: 'queued' })),
        ...(journal.continueRefusal
          ? {
              continueRefusal: {
                reason: journal.continueRefusal.reason,
                message: journal.continueRefusal.message,
              },
            }
          : {}),
      };
    }

    // The attempt that last worked here ended: the messages it never delivered, said as such.
    const ended =
      latestAttemptId === undefined ? undefined : await engine.journalOf(latestAttemptId);
    if (ended?.actor.details.sessionId !== sessionId) {
      return undefined;
    }

    const undelivered = [];
    for (const message of pendingAgentOwnerMessages(ended)) {
      if (!(message.state === 'sent' && (await sessions?.hasEntry(sessionId, message.messageId)))) {
        undelivered.push(message);
      }
    }

    return undelivered.length === 0 && !ended.taskChanges?.length
      ? undefined
      : {
          ...changesOf(ended),
          attemptId: ended.operationId,
          open: false,
          input: inputOf(ended.actor.details.provider),
          messages: undelivered.map(({ messageId, text, sentAt }) => ({
            messageId,
            text,
            sentAt,
            state: 'not-delivered',
          })),
        };
  }

  /**
   * Once the running Turn `turnId` ended in this process, the attempt continues with the owner
   * messages it did not take, unless the owner stopped it (a Stop, a Return) or the Runtime shut
   * down: those wait for the next Continue. Watched once per Turn.
   */
  function continueAfter(
    subject: WorkflowSubject,
    principal: string,
    sessionId: string,
    turnId: string,
  ): void {
    if (watched.has(turnId)) {
      return;
    }

    const ended = dependencies.sessions()?.turnEnded(turnId);
    if (!ended) {
      return;
    }

    watched.add(turnId);
    void ended
      .then(({ stopped }) =>
        stopped
          ? undefined
          : serialized(sessionId, async () => {
              const active = await attemptOf(subject, sessionId);
              const first = active && pendingAgentOwnerMessages(active.journal)[0];
              const reading = active ? await turnReading(active) : undefined;
              if (!active || !first || reading?.state !== 'ended') {
                return;
              }

              // The provider refused to resume the conversation (ADR 0036): the refused resume is
              // never retried by itself; the owner resumes, switches agent or takes over.
              if (reading.end?.cause === 'native-resume-refused') {
                throw new SessionError(
                  'PROVIDER_UNAVAILABLE',
                  'The provider refused to resume this conversation at the last attempt. Resume the agent yourself, switch agent, or take over.',
                  { reason: NATIVE_RESUME_REFUSED_REASON },
                );
              }

              // Derived from the first message it carries: a repeat finds the same Continue.
              await startAgentStepExecution({
                subject,
                principal,
                requestId: derivedId(first.messageId, 'continue'),
                expected: { step: active.step, attempt: active.attempt },
              });
            }),
      )
      // Not continued (the attempt cannot continue now): the messages stay queued for the owner's
      // next Continue, and the Composer says why beside them.
      .catch(async (error: unknown) => {
        const active = await attemptOf(subject, sessionId).catch(() => undefined);
        if (active && pendingAgentOwnerMessages(active.journal).length > 0) {
          await engine
            .recordContinueRefusal({ attemptId: active.attemptId, ...continueRefusalOf(error) })
            .catch(() => undefined);
        }
      })
      .finally(() => watched.delete(turnId));
  }

  /**
   * The owner's message in the Session of an open agent attempt: it always belongs to that attempt,
   * never to a separate chat (owner decision 2026-11-27). Recorded on the attempt first, then
   * written into the agent's running Turn (`delivered`), or kept until the current step ended
   * (`queued`); with no Turn running it starts the continuation Turn with the message as its note
   * (`continued`, the Continue-with-note path). `undefined`: the Session is not the one an open
   * attempt works in and the caller expected none, so the message is an ordinary Turn.
   * `expectedAttempt`: the attempt the owner wrote to; one that ended meanwhile refuses the message
   * (`TURN_CONFLICT`, reason `agent-attempt-closed`) and nothing is sent. While the Turn's outcome is
   * `unknown` the message is refused too (`TURN_CONFLICT`, reason `agent-outcome-unknown`), never
   * recorded or queued: the owner checks the outcome first (ADR 0026 D23).
   */
  function ownerMessage(request: {
    readonly subject: WorkflowSubject;
    readonly sessionId: string;
    readonly principal: string;
    readonly requestId: string;
    readonly message: string;
    readonly mode?: AgentOwnerMessage['mode'];
    readonly providerModeId?: string;
    readonly expectedAttempt?: string;
  }): Promise<AttemptMessageResult | undefined> {
    const { subject, sessionId, principal } = request;

    return serialized(sessionId, async () => {
      const active = await attemptOf(subject, sessionId);
      if (
        !active ||
        (request.expectedAttempt !== undefined && active.attemptId !== request.expectedAttempt)
      ) {
        if (request.expectedAttempt === undefined) {
          return undefined;
        }

        throw new SessionError(
          'TURN_CONFLICT',
          "The agent's attempt ended before your message reached it; nothing was sent.",
          { reason: 'agent-attempt-closed' },
        );
      }

      const sessions = dependencies.sessions();
      if (!sessions) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Managed Sessions are not enabled.');
      }

      const sessionSnapshot = await sessions.snapshot(sessionId, principal);
      const selectedMode = request.mode ?? sessionSnapshot.session.mode;
      const selectedProviderModeId =
        request.mode === undefined
          ? sessionSnapshot.session.providerModeId
          : request.providerModeId;
      await sessions.validate({
        providerId: sessionSnapshot.session.providerId,
        mode: selectedMode,
        ...(selectedProviderModeId !== undefined ? { providerModeId: selectedProviderModeId } : {}),
        ...(sessionSnapshot.session.modelId ? { modelId: sessionSnapshot.session.modelId } : {}),
        ...(sessionSnapshot.session.effort ? { effort: sessionSnapshot.session.effort } : {}),
      });

      const messageId = derivedId(request.requestId, 'owner-message');
      const known = active.journal.ownerMessages?.find((entry) => entry.messageId === messageId);
      const continued = active.journal.turns.find(
        (turn) => turn.invocationId === derivedId(request.requestId, 'invocation'),
      );
      const state = await turnState(active);
      if (!known && (continued || state === 'ended' || state === 'session-missing')) {
        // No Turn runs: the message is Continue's note, with the same request, journal and
        // baseline rules; the messages still pending go with it. A retry finds the same Continue.
        const result = await startAgentStepExecution({
          subject,
          principal,
          requestId: request.requestId,
          expected: { step: active.step, attempt: active.attempt },
          message: request.message,
          mode: selectedMode,
          ...(selectedProviderModeId !== undefined
            ? { providerModeId: selectedProviderModeId }
            : {}),
        });

        return { delivery: 'continued', turnId: result.turnId };
      }

      if (!known && state === 'unknown') {
        // Not a waiting Turn: SpecFlow cannot tell whether the agent still runs, so a message
        // could neither be delivered nor safely queued (owner decision 2026-12-02). Refused before
        // anything is recorded; the owner checks the outcome first and keeps the draft.
        throw new SessionError(
          'TURN_CONFLICT',
          "SpecFlow cannot tell whether the agent's last Turn is still running. Check its outcome " +
            "first (Check outcome, in this Session or in the specification's Now), then send the " +
            'message again; nothing was sent.',
          { reason: 'agent-outcome-unknown' },
        );
      }

      const current = active.journal.turns.at(-1)!;
      const live =
        state === 'working' && sessions.acceptsTurnInput(active.journal.actor.details.provider);
      const recorded = known
        ? { message: known, created: false }
        : await engine.recordOwnerMessage({
            subject,
            attemptId: active.attemptId,
            messageId,
            text: request.message,
            mode: selectedMode,
            ...(selectedProviderModeId !== undefined
              ? { providerModeId: selectedProviderModeId }
              : {}),
            ...(live ? { live: { invocationId: current.invocationId } } : {}),
          });
      if (recorded.message.text !== request.message) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          'This request id was used for another message.',
        );
      }

      if (!recorded.created) {
        const turnId =
          active.journal.turns.find((turn) => turn.invocationId === recorded.message.invocationId)
            ?.turnId ?? current.turnId;

        return { delivery: recorded.message.state === 'queued' ? 'queued' : 'delivered', turnId };
      }

      if (
        recorded.message.state === 'sent' &&
        (await delivered(sessions, active.attemptId, sessionId, current.turnId, {
          messageId,
          text: request.message,
        }))
      ) {
        return { delivery: 'delivered', turnId: current.turnId };
      }

      continueAfter(subject, principal, sessionId, current.turnId);

      return { delivery: 'queued', turnId: current.turnId };
    });
  }

  /** One change the agent of the subject proposed of its Task, with its texts (ADR 0026 D24). */
  async function taskChange(
    subject: WorkflowSubject,
    { attemptId, proposalId }: { readonly attemptId: string; readonly proposalId: string },
  ): Promise<AgentTaskChangeDetails> {
    const { journal, record } = await proposedChange(subject, attemptId, proposalId);

    return { change: taskChangeOf(journal, record), before: record.before, after: record.after };
  }

  async function proposedChange(subject: WorkflowSubject, attemptId: string, proposalId: string) {
    const journal = await engine.journalOf(attemptId);
    const record = journal?.taskChanges?.find((change) => change.proposalId === proposalId);
    if (!journal || !record || !isDeepStrictEqual(journal.subject, subject)) {
      throw new WorkflowError(
        'WORKFLOW_SUBJECT_NOT_FOUND',
        'The agent of this Task proposed no such change.',
      );
    }

    return { journal, record };
  }

  /**
   * The owner's answer to a proposed Task change (ADR 0026 D24). The Engine records it, and writes the
   * text when it is allowed; then the agent is told as with a message of the owner: in its running
   * Turn, or once that ended. A Turn that ended for the answer continues by itself in the same
   * Session. One that was stopped or interrupted, or cannot continue now, waits for Continue, which
   * carries the answer.
   */
  async function answerTaskChange(request: {
    readonly subject: WorkflowSubject;
    readonly principal: string;
    readonly actor: OwnerActor;
    readonly attemptId: string;
    readonly proposalId: string;
    readonly answer: 'allow' | 'deny';
  }): Promise<AnswerAgentTaskChangeResult> {
    const { subject, principal, attemptId, proposalId, answer, actor } = request;
    const { journal } = await proposedChange(subject, attemptId, proposalId);
    const sessionId = journal.actor.details.sessionId ?? '';

    return serialized(sessionId, async () => {
      answering.add(attemptId);
      try {
        const sessions = dependencies.sessions();
        const before = await engine.activeAttempt(subject);
        const turn = before?.attemptId === attemptId ? before.journal.turns.at(-1) : undefined;
        const live =
          before !== undefined &&
          turn !== undefined &&
          sessions?.acceptsTurnInput(journal.actor.details.provider) === true &&
          (await turnState(before)) === 'working';
        const { change, message, created } = await engine.answerTaskChange({
          subject,
          attemptId,
          proposalId,
          answer,
          actor,
          ...(live ? { live: { invocationId: turn.invocationId } } : {}),
        });
        const announce = () => sessions?.attemptChanged(sessionId, asksOwner(attemptId));
        // Nobody passes the answer on any more: open pages show how the agent stands without it.
        const notPassedOn = async () => {
          answering.delete(attemptId);
          await announce();
        };

        await announce();
        const { messageId, text } = message;
        const origin = taskChangeAnswerOf(change);
        if (message.state === 'delivered' || (message.state === 'sent' && !created)) {
          return { change, delivery: 'delivered' };
        }

        try {
          if (message.state === 'sent' && sessions && turn) {
            if (
              await delivered(sessions, attemptId, sessionId, turn.turnId, {
                messageId,
                text,
                ...(origin ? { origin } : {}),
              })
            ) {
              return { change, delivery: 'delivered' };
            }
          }

          const delivery = await toldLater(subject, principal, sessionId, messageId);
          if (delivery === 'on-continue') {
            await notPassedOn();
          }

          return { change, delivery };
        } catch (error) {
          await notPassedOn();

          throw error;
        }
      } finally {
        answering.delete(attemptId);
      }
    });
  }

  /** The messages a request carries, each answer to a Task change marked as one. */
  async function withAnswerOrigins(
    attemptId: string,
    messages: readonly AgentOwnerMessage[],
  ): Promise<OwnerMessage[]> {
    const journal = await engine.journalOf(attemptId);
    const changes = journal ? taskChangesOf(journal) : [];

    return messages.map(({ messageId, text }) => {
      const change = changes.find((entry) => entry.messageId === messageId);
      const origin = change && taskChangeAnswerOf(change);

      return { messageId, text, ...(origin ? { origin } : {}) };
    });
  }

  /** Reads whether the agent of the attempt waits for the answer to a change of its Task. */
  const asksOwner = (attemptId: string) => async () => {
    const journal = await engine.journalOf(attemptId);

    return journal !== undefined && hasOpenTaskChange(journal);
  };

  /**
   * The agent goes on with the answer `messageId` its running Turn did not take (`answerTaskChange`). A
   * Turn that is being stopped leaves it to Continue, like one that was.
   */
  async function toldLater(
    subject: WorkflowSubject,
    principal: string,
    sessionId: string,
    messageId: string,
  ): Promise<'queued' | 'continued' | 'on-continue'> {
    const active = await attemptOf(subject, sessionId);
    if (!active) {
      return 'on-continue';
    }

    const reading = await turnReading(active);
    if (reading.state === 'working') {
      continueAfter(subject, principal, sessionId, active.journal.turns.at(-1)!.turnId);

      return 'queued';
    }

    if (!endedForAnswer(reading)) {
      return 'on-continue';
    }

    try {
      await startAgentStepExecution({
        subject,
        principal,
        requestId: derivedId(messageId, 'continue'),
        expected: { step: active.step, attempt: active.attempt },
      });

      return 'continued';
    } catch (error) {
      await engine
        .recordContinueRefusal({ attemptId: active.attemptId, ...continueRefusalOf(error) })
        .catch(() => undefined);

      return 'on-continue';
    }
  }

  /**
   * Writes a recorded message into the running Turn `turnId`; `false`, with the message queued again,
   * when that Turn is ending.
   */
  async function delivered(
    sessions: AgentStepSessions,
    attemptId: string,
    sessionId: string,
    turnId: string,
    message: OwnerMessage,
  ): Promise<boolean> {
    const { messageId } = message;
    try {
      await sessions.deliver(sessionId, turnId, message, () =>
        engine.markOwnerMessage({ attemptId, messageId, state: 'delivered' }),
      );

      return true;
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      await engine.markOwnerMessage({ attemptId, messageId, state: 'queued' });

      return false;
    }
  }

  /**
   * The fresh Session of an attempt, created by whichever request comes first (the start, its retry,
   * or a Continue after a create that failed): keyed on the attempt and created with the id its
   * agent actor names, so it exists at most once and never under another id.
   */
  async function ensureFreshSession(
    sessions: AgentStepSessions,
    request: Pick<AgentStepExecutionRequest, 'principal' | 'subject'>,
    attempt: {
      readonly attemptId: string;
      readonly actor: AgentActor;
      readonly effort?: string;
      /** The Session's title: the step and attempt it was made for (`sessionTitleOf`). */
      readonly title?: string;
    },
  ): Promise<void> {
    const sessionId = attempt.actor.details.sessionId!;
    if (await sessions.hasSession(sessionId)) {
      return;
    }

    const { subject } = request;
    await sessions.create(
      request.principal,
      {
        requestId: derivedId(attempt.attemptId, 'session-request'),
        providerId: attempt.actor.details.provider,
        ...(attempt.actor.details.model !== undefined
          ? { modelId: attempt.actor.details.model }
          : {}),
        ...(attempt.effort !== undefined ? { effort: attempt.effort } : {}),
        mode: freshWorkMode(sessions, attempt.actor).mode ?? 'workspace-write',
        ...freshWorkMode(sessions, attempt.actor),
        title: attempt.title ?? GENERIC_AGENT_SESSION_TITLE,
      },
      {
        specId: subject.specId,
        taskIds: subject.kind === 'task' ? [subject.taskId] : [],
        origin: 'workflow',
      },
      { sessionId },
    );
  }

  /** What a Turn of an existing Session runs with unless its request says otherwise. */
  async function sessionSelection(
    sessions: AgentStepSessions,
    sessionId: string,
  ): Promise<SessionTurnSelection | undefined> {
    if (!sessionId || !(await sessions.hasSession(sessionId))) {
      return undefined;
    }

    const { session } = await sessions.snapshot(sessionId, RUNTIME_ACTOR);

    return {
      providerId: session.providerId,
      mode: session.mode,
      ...(session.providerModeId ? { providerModeId: session.providerModeId } : {}),
      ...(session.modelId ? { modelId: session.modelId } : {}),
      ...(session.effort ? { effort: session.effort } : {}),
    };
  }

  /**
   * Prevent at the boundary: the provider refuses the Turn's provider, mode and model before the
   * Engine starts an attempt, so a refusal leaves no attempt without a Session. A fresh Session is
   * checked with what it would be created with; a reused one with its own selection. Returns the
   * selection it checked.
   */
  async function refuseUnrunnable(
    sessions: AgentStepSessions,
    turn: {
      readonly launch: AgentLaunch;
      readonly actor: AgentActor;
      readonly subject: WorkflowSubject;
      readonly fresh: boolean;
    },
  ): Promise<SessionTurnSelection | undefined> {
    const { launch, actor, subject, fresh } = turn;
    const selection: SessionTurnSelection | undefined = fresh
      ? {
          providerId: launch.provider,
          mode: freshWorkMode(sessions, actor).mode ?? 'workspace-write',
          ...freshWorkMode(sessions, actor),
          ...(launch.model ? { modelId: launch.model } : {}),
          ...(launch.effort !== undefined ? { effort: launch.effort } : {}),
        }
      : await sessionSelection(sessions, actor.details.sessionId ?? '');

    if (!selection) {
      return undefined;
    }

    try {
      await sessions.validate(selection, { specId: subject.specId, productCommands: true });
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      unavailable(
        { kind: 'unavailable', reason: 'provider-not-ready', launch, detail: error.message },
        error.message,
      );
    }

    return selection;
  }

  /**
   * Refuses a provider its own limit stopped since the option was judged, before the Engine starts
   * the attempt: the Session's own refusal would come after it and leave an attempt without a Session.
   */
  async function refuseStopped(sessions: AgentStepSessions, launch: AgentLaunch): Promise<void> {
    try {
      await sessions.assertStartable(launch.provider);
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      unavailable(
        {
          kind: 'unavailable',
          reason: 'provider-not-ready',
          cause: 'agent-unavailable',
          launch,
          detail: error.message,
        },
        error.message,
      );
    }
  }

  /** Creates the fresh Session, joins a Task, and dispatches the Turn unless it exists already. */
  async function dispatch(
    sessions: AgentStepSessions,
    request: AgentStepExecutionRequest,
    progress: AgentStartProgress | undefined,
    bound: {
      readonly attemptId: string;
      readonly actor: AgentActor;
      readonly fresh: boolean;
      readonly effort?: string;
      readonly kind: AgentStepExecutionResult['kind'];
      /** The step and attempt the Turn works on. */
      readonly step: string;
      readonly attempt: number;
      /** The brief the start rendered from the context it recorded; absent for a retry. */
      readonly brief?: AgentBrief;
      /** The owner's pending messages the Turn's request carries, in the order sent. */
      readonly carried?: readonly AgentOwnerMessage[];
      /** The tool rules the start recorded; absent for a retry, which reads the current ones. */
      readonly permissions?: AttemptPermissions;
      /** Mode captured with the queued messages this Turn carries. */
      readonly mode?: AgentOwnerMessage['mode'];
      readonly providerModeId?: string;
      /**
       * A continuation: the attempt's Turn before this one, whose answers the owner gave but the
       * agent never received (that Turn ended first) this Turn's request carries.
       */
      readonly previousTurnId?: string;
    },
  ): Promise<AgentStepExecutionResult> {
    const { subject } = request;
    const sessionId = bound.actor.details.sessionId!;
    const turnId = derivedId(request.requestId, 'turn');
    const invocationId = derivedId(request.requestId, 'invocation');
    progress?.(bound.fresh ? 'opening-session' : 'starting-agent');
    if (bound.fresh) {
      await ensureFreshSession(sessions, request, {
        attemptId: bound.attemptId,
        actor: bound.actor,
        ...(bound.effort !== undefined ? { effort: bound.effort } : {}),
        ...titled(
          bound.brief
            ? sessionTitleOf(bound.brief)
            : await stepTitleOf(subject, bound.step, bound.attempt),
        ),
      });
    } else if (subject.kind === 'task') {
      // A Session that continues into a Task's step belongs to that Task too.
      await sessions.associateTasks(sessionId, subject.specId, [subject.taskId]);
    }

    // Prevented at the boundary: an attempt works only in a Session of its own Specification, so an
    // owner message in it is always routed to the attempt (the Session routes need its home).
    if ((await sessions.homeSpecOf(sessionId)) !== subject.specId) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        "The agent attempt's Session does not belong to its Specification; it cannot take a Turn.",
      );
    }

    progress?.('starting-agent');
    // A Turn that was dispatched already is the recorded result: it is never briefed again, so a
    // resend while its agent changes files stays idempotent.
    if (!(await sessions.hasTurn(sessionId, turnId))) {
      const mode = request.mode ?? bound.mode;
      const providerModeId = request.providerModeId ?? bound.providerModeId;
      const permissions = bound.permissions ?? (await permissionsFor(bound.actor.details));
      const brief =
        bound.brief ??
        (await engine.brief(
          subject,
          bound.attemptId,
          invocationId,
          appliedSettingsOf(
            sessions,
            permissions,
            inMode(await sessionSelection(sessions, sessionId), { mode, providerModeId }),
          ),
        ));
      const carried = bound.carried ?? [];
      const answers = bound.previousTurnId
        ? await sessions.undeliveredAnswers(sessionId, bound.previousTurnId)
        : [];
      // Only what the native conversation this Turn resumes does not hold yet (unchanged sections
      // are named, changed ones sent again, withdrawn ones announced); all of it in a new one.
      const delivered = await sessions.briefDeliveries(sessionId);
      const incremental = incrementalBrief(
        brief.sections,
        delivered.sections,
        `\`nevo-specflow workflow brief ${subject.specId}${subject.kind === 'task' ? ` --task ${subject.taskId}` : ''}\``,
        // The conversation that wrote the step's previous attempt gets no copy of it: the last
        // brief it answered is that attempt's.
        delivered.lastTurnId !== undefined &&
          brief.previousAttemptTurnIds?.includes(delivered.lastTurnId)
          ? new Set(['previous-attempt'])
          : undefined,
      );
      const message = [
        renderBriefSections(incremental.sections),
        // Answers the owner gave that never reached the agent: it is not asked them again. Only
        // what the owner answered; a question not listed stays unanswered.
        ...prefixed(renderOwnerAnswers(answers.map(ownerAnswerOf))),
        // The owner's messages the agent had not read yet, then the note sent with this request:
        // instructions, in the order sent (D23), like a message written into a running Turn.
        ...prefixed(
          renderOwnerMessages({
            queued: carried.map((entry) => entry.text),
            ...(request.message !== undefined ? { note: request.message } : {}),
          }),
        ),
      ].join('\n');
      await sessions.start(
        request.principal,
        sessionId,
        {
          requestId: derivedId(request.requestId, 'turn-request'),
          message,
          ...(mode ? { mode } : {}),
          ...(providerModeId ? { providerModeId } : {}),
        },
        {
          ids: { turnId, invocationId },
          agentAttempt: { attemptId: bound.attemptId },
          // Only for this Turn.
          agentPermissions: { allow: permissions.allow },
          executionOrigin:
            request.executionOrigin ?? (request.stillWanted ? 'automation' : 'manual'),
          // The request is SpecFlow's brief, marked so a client shows it as such (the agent's
          // message is unchanged).
          origin: {
            ...requestOriginOf(subject, brief, bound.kind === 'continued', request.message),
            ...(incremental.omitted.length > 0
              ? { omittedSections: [...incremental.omitted] }
              : {}),
          },
          // Recorded as delivered only once the provider answered this Turn.
          briefDelivery: { basis: delivered.basis, sections: incremental.record },
          // Shown as the owner's own messages after the brief.
          ...(carried.length > 0
            ? {
                ownerMessages: await withAnswerOrigins(bound.attemptId, carried),
              }
            : {}),
        },
      );
    }

    return {
      kind: bound.kind,
      subject,
      attemptId: bound.attemptId,
      step: bound.step,
      attempt: bound.attempt,
      sessionId,
      turnId,
      session: bound.fresh ? 'fresh' : 'reuse',
    };
  }

  /**
   * Starts (or continues) an agent attempt. `progress` hears each stage as it begins (the owner's
   * routes stream them while the request runs); it never decides anything. The whole request is one
   * Engine operation: its checks, lookups and lock sections share one Git proof of the Project Home.
   */
  function startAgentStepExecution(
    request: AgentStepExecutionRequest,
    progress?: AgentStartProgress,
  ): Promise<AgentStepExecutionResult> {
    const invocationId = derivedId(request.requestId, 'invocation');
    const run = async () => {
      const calls = starting.get(invocationId) ?? new Set();
      const call = startAgentStepExecutionInOperation(request, progress);
      starting.set(invocationId, calls.add(call));
      try {
        return await call;
      } finally {
        calls.delete(call);
        if (calls.size === 0) {
          starting.delete(invocationId);
        }
      }
    };

    const operation = () => (engine.operation ? engine.operation(run) : run());
    // A new attempt that continues a Session is judged and started one at a time with the other
    // starts and owner messages of that Session (race protection between the check and the start);
    // the Session's own Turn admission still refuses one that is busy.
    const reused =
      request.session?.kind === 'reuse' &&
      (request.expected.attempt === undefined || request.expected.handOver === true)
        ? request.session.sessionId
        : undefined;

    return reused === undefined ? operation() : serialized(reused, operation);
  }

  async function startAgentStepExecutionInOperation(
    request: AgentStepExecutionRequest,
    progress?: AgentStartProgress,
  ): Promise<AgentStepExecutionResult> {
    const { subject, expected } = request;
    progress?.('checking');
    const sessions = dependencies.sessions();
    const invocationId = derivedId(request.requestId, 'invocation');
    const turnId = derivedId(request.requestId, 'turn');
    const requestDigest = requestDigestOf(request);
    const handOver = expected.handOver === true;
    const continuing = expected.attempt !== undefined && !handOver;
    const active = await engine.activeAttempt(subject);
    const bound = active?.journal.turns.find((turn) => turn.invocationId === invocationId);
    if (active && bound) {
      if (bound.requestDigest !== requestDigest) {
        // The id names a Turn bound for another payload: finishing it would run the earlier choice.
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          'This request id was used for another request, which is still being resolved; read the ' +
            'attempt again before asking with a new request.',
        );
      }

      if (!sessions) {
        unavailable(
          { kind: 'unavailable', reason: 'provider-not-ready' },
          'Managed agent Sessions are not enabled in this Runtime.',
        );
      }

      // The Engine bound this request's Turn already: complete what a failure left out, with the
      // messages its binding recorded read in it (no Turn of it ran yet, so only those it carries).
      const carried = (active.journal.ownerMessages ?? []).filter(
        (entry) =>
          entry.state === 'delivered' &&
          entry.invocationId === invocationId &&
          entry.deliveredAt === bound.boundAt,
      );
      const queuedMode = carried.find((entry) => entry.mode !== undefined);

      const previous = active.journal.turns[active.journal.turns.indexOf(bound) - 1];

      return dispatch(sessions, request, progress, {
        carried,
        ...(continuing && previous ? { previousTurnId: previous.turnId } : {}),
        ...(request.mode !== undefined || queuedMode?.mode !== undefined
          ? { mode: request.mode ?? queuedMode!.mode }
          : {}),
        ...(request.providerModeId !== undefined || queuedMode?.providerModeId !== undefined
          ? { providerModeId: request.providerModeId ?? queuedMode!.providerModeId }
          : {}),
        attemptId: active.attemptId,
        step: active.step,
        attempt: active.attempt,
        actor: active.journal.actor,
        fresh: !continuing && active.launch?.session === 'fresh',
        ...(active.launch?.effort !== undefined ? { effort: active.launch.effort } : {}),
        kind: continuing ? 'continued' : 'started',
      });
    }

    let launch: AgentLaunch;
    let actor: AgentActor;
    let carried: readonly AgentOwnerMessage[] = [];
    let previousTurnId: string | undefined;
    if (continuing) {
      if (active?.step !== expected.step || active.attempt !== expected.attempt) {
        throw new WorkflowError(
          'WORKFLOW_ATTEMPT_MISMATCH',
          `The step ${expected.step} has no agent attempt ${String(expected.attempt)} to continue.`,
        );
      }

      if (request.provider ?? request.model ?? request.effort) {
        invalid('A continued Session keeps its agent and model.');
      }

      if (request.session) {
        invalid("Continue works in the attempt's own Session; it chooses none.");
      }

      if (request.asRecommended) {
        invalid('Continue has no default to accept: it keeps its Session and agent.');
      }

      const option = await continueOption(
        active,
        subject,
        await turnState(active),
        true,
        request.authz,
      );
      if (option.kind === 'unavailable') {
        unavailable(option, 'The agent cannot continue this attempt now.');
      }

      launch = option.launch;
      actor = active.journal.actor;
      previousTurnId = active.journal.turns.at(-1)?.turnId;
      const pending = pendingAgentOwnerMessages((await reconciled(subject, active)).journal);
      const firstPending = pending[0];
      if (firstPending) {
        for (const entry of pending) {
          if (!sameWorkMode(entry, firstPending)) {
            break;
          }

          carried = [...carried, entry];
        }
      }

      const queuedMode = firstPending?.mode !== undefined ? firstPending : undefined;
      if (request.mode === undefined && queuedMode) {
        request = {
          ...request,
          mode: queuedMode.mode,
          ...(queuedMode.providerModeId !== undefined
            ? { providerModeId: queuedMode.providerModeId }
            : {}),
        };
      }

      if (sessions && active.launch?.session === 'fresh') {
        // A fresh Session a failed create left missing is made now, before another Turn is bound.
        await ensureFreshSession(sessions, request, {
          attemptId: active.attemptId,
          actor,
          ...(active.launch.effort !== undefined ? { effort: active.launch.effort } : {}),
          ...titled(await stepTitleOf(subject, active.step, active.attempt)),
        });
      }
    } else {
      const next = newAttemptOf(await engine.actions(subject), handOver);
      if (
        next?.expected.step !== expected.step ||
        (handOver && next.expected.attempt !== expected.attempt)
      ) {
        throw new WorkflowError(
          'WORKFLOW_ATTEMPT_MISMATCH',
          handOver
            ? `You do not hold attempt ${String(expected.attempt)} of ${expected.step} any more; it cannot be handed to an agent.`
            : `The run is not ready to start ${expected.step}.`,
        );
      }

      if (next.agent.kind === 'unavailable') {
        unavailable(withoutCandidates(next.agent), 'An agent cannot do this step now.');
      }

      const selection = request.session;
      if (!selection) {
        invalid('Choose where the agent works: in a new Session or in one it continues.');
      }

      const limitsOf = await limitsFor(subject, request.authz);
      if (request.asRecommended) {
        await refuseChangedDefault(next.agent, request, selection, limitsOf);
      }

      if (selection.kind === 'fresh') {
        // What the owner does not name is the default's, as the projection shows it.
        const facts = sessions ? next.agent.session?.facts : undefined;
        const proposed = withAgent(
          next.agent,
          facts && proposedAgent(facts, providerReads(limitsOf)),
        );
        const asked =
          request.provider === undefined || request.provider === proposed.launch.provider
            ? proposed
            : next.agent;
        const chosen = chosenLaunch(asked.launch, request);
        if (!chosen.provider) {
          invalid('Choose an agent and its model: none is preselected for this step.');
        }

        if (!chosen.model) {
          invalid(`Choose a model for ${chosen.provider}.`);
        }

        // Judged with the agent the owner chose, the checkout's baseline included.
        const option = await judged(
          { ...asked, launch: chosen },
          subject,
          next.expected,
          true,
          {
            session: selection,
          },
          request.authz,
        );
        if (option.kind === 'unavailable') {
          return refuseStart(option, next.agent, limitsOf, 'An agent cannot do this step now.');
        }

        // Only the configured model counts as not assigned: the owner's own choice is judged by
        // the provider (`refuseUnrunnable`), with its own reason.
        if (option.modelRequired && request.model === undefined) {
          invalid(
            `Choose one of the models ${chosen.provider} offers; this agent has none assigned.`,
          );
        }

        // The configured model as judged (one the provider offers under an alias runs as it); the
        // owner's own model as chosen, judged by the provider below (`refuseUnrunnable`).
        launch = request.model === undefined ? option.launch : chosen;
      } else {
        if (request.provider ?? request.model ?? request.effort) {
          invalid('A continued Session keeps its agent and model.');
        }

        // Judged now, not when the dialog opened: the Session may have ended, become busy, or its
        // provider stopped meanwhile (ADR 0030). Never another Session in its place.
        const option = await judged(
          next.agent,
          subject,
          next.expected,
          true,
          {
            session: selection,
          },
          request.authz,
        );
        if (option.kind === 'unavailable') {
          return refuseStart(option, next.agent, limitsOf, 'An agent cannot do this step now.');
        }

        // Any Session of the run, also one beyond the bounded list.
        const candidate = next.agent.session?.candidates?.find(
          (entry) => entry.sessionId === selection.sessionId,
        )?.option;
        const reuse =
          candidate &&
          withReuseFacts(
            candidate,
            await reuseFacts(candidate.sessionId, candidate.launch.provider, limitsOf),
          );
        if (!reuse?.available) {
          return refuseStart(
            {
              kind: 'unavailable',
              reason: 'session-unavailable',
              detail:
                reuse?.detail ??
                (reuse
                  ? 'The agent settings do not let this step continue that Session.'
                  : 'That Session is not one this step can continue.'),
              ...(reuse?.cause ? { cause: reuse.cause } : {}),
              ...(reuse?.until !== undefined ? { until: reuse.until } : {}),
              launch: option.launch,
            },
            next.agent,
            limitsOf,
            'The agent cannot continue that Session now.',
          );
        }

        launch = reuse.launch;
      }

      // Recorded only as the attempt records can hold it (1 to 200 characters).
      const recordable = (title: string | undefined) =>
        title && Array.from(title).length <= 200 ? title : undefined;
      const listedProvider = sessions?.provider(launch.provider);
      const providerTitle = recordable(listedProvider?.title.trim());
      const modelTitle = recordable(
        listedProvider?.models.find((model) => model.modelId === launch.model)?.title.trim(),
      );
      actor = {
        class: 'agent',
        details: {
          archetype: launch.archetype,
          provider: launch.provider,
          ...(providerTitle !== undefined ? { providerTitle } : {}),
          // Not known for a continued Session that names none.
          ...(launch.model !== '' ? { model: launch.model } : {}),
          ...(modelTitle !== undefined ? { modelTitle } : {}),
          sessionId:
            selection.kind === 'reuse'
              ? selection.sessionId
              : derivedId(request.requestId, 'session'),
        },
      };
    }

    if (!sessions) {
      unavailable(
        { kind: 'unavailable', reason: 'provider-not-ready', launch },
        'Managed agent Sessions are not enabled in this Runtime.',
      );
    }

    const fresh = !continuing && request.session?.kind === 'fresh';
    const selection = await refuseUnrunnable(sessions, { launch, actor, subject, fresh });
    const permissions = await permissionsFor(actor.details);
    const workspaceId = await engine.workspaceIdOf(subject.specId);
    if (workspaceId === undefined) {
      throw new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'The Specification is not available.');
    }

    await refuseStopped(sessions, launch);

    // Nothing exists yet: a refusal here leaves no attempt, no Session and no Turn.
    progress?.('recording');
    const { attemptId, brief } = await engine.start({
      subject,
      actor,
      expected,
      workspaceId,
      turn: {
        invocationId,
        turnId,
        requestDigest,
        ...(request.message !== undefined ? { ownerNote: request.message } : {}),
        ...(carried.length > 0 ? { ownerMessages: carried.map((entry) => entry.messageId) } : {}),
      },
      ...(continuing
        ? {}
        : {
            launch: {
              session: request.session ?? { kind: 'fresh' },
              ...(launch.effort !== undefined ? { effort: launch.effort } : {}),
            },
          }),
      applied: appliedSettingsOf(sessions, permissions, inMode(selection, request)),
      ...(request.stillWanted ? { stillWanted: request.stillWanted } : {}),
    });

    return dispatch(sessions, request, progress, {
      attemptId,
      brief,
      carried,
      ...(previousTurnId !== undefined ? { previousTurnId } : {}),
      step: brief.step.id,
      attempt: brief.attempt,
      actor,
      fresh,
      permissions,
      ...(launch.effort !== undefined ? { effort: launch.effort } : {}),
      kind: continuing ? 'continued' : 'started',
    });
  }

  /**
   * Stop (D19): cancels the agent attempt's running Turn. The claim stays held until the agent's
   * process is proven stopped; then the Turn's settlement finalizes the attempt as a Turn that ended.
   * A Turn whose start still runs here has nothing to cancel yet, so Stop waits for that start first.
   */
  async function stopAgentStepExecution(request: {
    readonly subject: WorkflowSubject;
    readonly principal: string;
    readonly requestId: string;
    readonly attemptId: string;
  }): Promise<StopAgentStepExecutionResult> {
    const sessions = dependencies.sessions();
    const unrecorded = await engine.unrecordedAttempt(request.subject);
    if (unrecorded?.attemptId === request.attemptId && sessions) {
      // Its journal is gone, but its Session still names the Turn that runs.
      const { sessionId, turnId } = await unrecordedTurn(unrecorded);
      if (turnId === '') {
        throw new WorkflowError('WORKFLOW_POSITION_INVALID', 'The agent is not working now.');
      }

      await sessions.cancel(request.principal, sessionId, turnId, request.requestId);

      return { attemptId: unrecorded.attemptId, sessionId, turnId };
    }

    const attempt = async () => {
      const active = await engine.activeAttempt(request.subject);
      if (active?.attemptId !== request.attemptId) {
        throw new WorkflowError(
          'WORKFLOW_ATTEMPT_MISMATCH',
          'This agent attempt is not the active attempt any more.',
        );
      }

      return active;
    };

    let active = await attempt();
    const starts = starting.get(active.journal.turns.at(-1)?.invocationId ?? '');
    if (starts) {
      await Promise.allSettled(starts);
      active = await attempt();
    }

    const turn = active.journal.turns.at(-1);
    const sessionId = active.journal.actor.details.sessionId;
    if (!turn || !sessionId || !sessions) {
      throw new WorkflowError('WORKFLOW_POSITION_INVALID', 'The agent is not working now.');
    }

    await sessions.cancel(request.principal, sessionId, turn.turnId, request.requestId);

    return { attemptId: active.attemptId, sessionId, turnId: turn.turnId };
  }

  /**
   * An owner's operation that may end the active attempt with no Turn left to settle: a change of its
   * Task the agent still asked for then asks nobody any more, and its Session says so.
   */
  async function endingAttempt<T>(subject: WorkflowSubject, end: () => Promise<T>): Promise<T> {
    const active = await engine.activeAttempt(subject).catch(() => undefined);
    const result = await end();
    const sessionId = active?.journal.actor.details.sessionId;
    if (active && sessionId !== undefined && hasOpenTaskChange(active.journal)) {
      await dependencies.sessions()?.attemptChanged(sessionId, asksOwner(active.attemptId));
    }

    return result;
  }

  /**
   * The owner's Return (D19, A2). With no agent Turn that may still run, the return applies now.
   * Otherwise the Engine records it on the attempt and the Turn is cancelled here; the claim stays
   * held until the agent's process is proven stopped, and the Turn's finalize then applies the
   * return. A Turn that cannot be cancelled now (its outcome unknown, or it ended meanwhile) keeps
   * the recorded request: the finalize applies it whenever the claim settles.
   */
  async function returnStep(
    input: ReturnToStepInput,
    principal: string,
  ): Promise<OwnerReturnResult> {
    const result = await endingAttempt(input.subject, () => engine.returnStep(input));
    if (result.kind !== 'return-requested') {
      return result;
    }

    const sessions = dependencies.sessions();
    if (!sessions || result.sessionId === '') {
      return { ...result, stop: 'failed' };
    }

    try {
      await sessions.cancel(
        principal,
        result.sessionId,
        result.turnId,
        derivedId(`${result.attemptId}:${result.requestedAt}`, 'return-stop'),
      );

      return { ...result, stop: 'sent' };
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      // Not stopped now (its outcome unknown, or the Session cannot be reached): Stop again.
      return { ...result, stop: 'failed' };
    }
  }

  /** Take over (F17): the Engine refuses it while the agent's process may still run. */
  function takeOver(input: TakeOverAgentAttemptInput): Promise<TakeOverAgentAttemptResult> {
    return endingAttempt(input.subject, () => engine.takeOver(input));
  }

  /**
   * The owner's interrupt (ADR 0036, Switch agent): the Engine refuses it while the agent's process
   * may still run, and judges every other rule in its section.
   */
  function interrupt(input: InterruptAgentAttemptInput): Promise<InterruptAgentAttemptResult> {
    return endingAttempt(input.subject, () => engine.interrupt(input));
  }

  /**
   * The interrupt's explicit check (explain before action): the Engine's judgement with the checkout
   * read, and the next attempt's agent option with the Runtime's reasons (provider readiness, the
   * limit of agents at once); its checkout baseline is judged at its start.
   */
  async function interruptCheck(
    input: AgentInterruptCheckInput,
    authz?: RequestAuthorization,
  ): Promise<AgentInterruptCheck> {
    const active = await engine.activeAttempt(input.subject);
    const state = active ? (await shownReading(active)).shown : undefined;
    const checked = await engine.interruptCheck(input);
    const running =
      state === 'working' || state === 'stopping'
        ? 'agent-working'
        : state === 'unknown'
          ? 'outcome-unknown'
          : undefined;
    const interrupt: AgentInterruptCheck['interrupt'] =
      running !== undefined && checked.interrupt.kind === 'available'
        ? {
            kind: 'unavailable',
            code: 'WORKFLOW_SPECIFICATION_BUSY',
            reason: running,
            message:
              running === 'agent-working'
                ? 'The agent is still working on this attempt; stop it and wait until it has stopped before interrupting.'
                : "SpecFlow cannot tell whether the agent's process is still running; check its outcome before interrupting.",
          }
        : checked.interrupt;
    const successor = checked.successor;

    return {
      interrupt,
      ...(successor
        ? {
            successor: {
              ...successor,
              agent: await judged(
                successor.agent,
                input.subject,
                { step: successor.step },
                false,
                {},
                authz,
              ),
            },
          }
        : {}),
    };
  }

  return {
    decorate,
    check,
    checkSession,
    permissionsFor,
    archetypeWebAccess: (archetype: string) => engine.archetypeWebAccess(archetype),
    webOffer: (archetype: string, provider: string) => engine.webOffer(archetype, provider),
    admission,
    turnActivity,
    startedBy,
    startAgentStepExecution,
    /** Resolves once the Turn of a start holds its checkout, or never will. */
    turnAdmitted: async (turnId: string): Promise<void> =>
      dependencies.sessions()?.turnAdmitted(turnId),
    stopAgentStepExecution,
    returnStep,
    takeOver,
    interrupt,
    interruptCheck,
    // The agent's secured work (ADR 0037): Engine operations, passed through.
    secureCheck: (input: Parameters<AgentStepEngine['secureCheck']>[0]) =>
      engine.secureCheck(input),
    securedWork: (subject: WorkflowSubject, options?: { readonly all?: boolean }) =>
      engine.securedWork(subject, options),
    restoreSecuredWork: (input: Parameters<AgentStepEngine['restoreSecuredWork']>[0]) =>
      engine.restoreSecuredWork(input),
    dropSecuredWork: (input: Parameters<AgentStepEngine['dropSecuredWork']>[0]) =>
      engine.dropSecuredWork(input),
    attemptMessaging,
    ownerMessage,
    taskChange,
    answerTaskChange,
  };
}

export type AgentStepExecution = ReturnType<typeof createAgentStepExecution>;
