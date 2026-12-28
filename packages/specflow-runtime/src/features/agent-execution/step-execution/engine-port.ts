import {
  AttributionRefusalError,
  answerTaskChange,
  type AnswerTaskChangeInput,
  type AnswerTaskChangeResult,
  activeAgentAttempt,
  admitAgentTurn,
  agentAttemptBindingOf,
  agentAttemptScope,
  holdsCheckout,
  inspectActionsForRead,
  agentStartProfileProblem,
  inspectWorkspaceExecution,
  listUnsettledWorkspaceExecutions,
  markAgentOwnerMessage,
  recordAgentContinueRefusal,
  recordAgentOwnerMessage,
  readAgentAttemptWork,
  resumeAgentTurnContext,
  restoreBeforeStart,
  readCurrentAgentTurnContext,
  readExecutionSnapshotForRead,
  resolveSpecificationForRead,
  returnDuringAgentAttempt,
  startAgentAttempt,
  takeOverAgentAttempt,
  checkAgentInterrupt,
  interruptAgentAttempt,
  checkHeldSuspensionSecure,
  dropSecuredWork,
  listSecuredWork,
  restoreSecuredWork,
  type SecuredWork,
  type SecuredWorkInput,
  type DropSecuredWorkInput,
  type HeldSuspensionSecureCheckInput,
  type RestoreSecuredWorkResult,
  type WorkSecureOption,
  interruptedAttemptOf,
  interruptOptionOf,
  WorkflowError,
  type ActionProjection,
  type AgentActor,
  type AgentAttemptDependencies,
  type AgentAttemptJournal,
  type AgentOwnerMessage,
  type AgentAttemptWork,
  type RecordAgentOwnerMessageResult,
  type OwnerReturnResult,
  type CheckoutHold,
  type IdentifiedCheckoutHold,
  type AgentWorkLeftBy,
  type ReturnToStepInput,
  type TakeOverAgentAttemptInput,
  type TakeOverAgentAttemptResult,
  type AgentInterruptCheck,
  type AgentInterruptCheckInput,
  type AgentInterruptOption,
  type InterruptAgentAttemptInput,
  type InterruptAgentAttemptResult,
  type InterruptedAttempt,
  type ExpectedPosition,
  type SessionSelection,
  type SpecFlowEngine,
  type StepContext,
  type WorkflowDependencies,
  type WorkflowSubject,
  type AppliedTurnSettings,
} from '@nevo/specflow-engine';

import {
  composeAgentBrief,
  renderBriefSections,
  type BriefSection,
  type InterruptedTurnEnding,
} from '../brief/render';
import { webOfferOf, type WebOffer } from '../../sessions/web-access/offer';
import { turnEndOf, type TurnEndingRecord } from './turn-end';
import { checkoutHoldOf, withKnownOutcome, type ClaimedSessions } from './checkout-hold';
import { workLeftBy } from './left-by';
import type { AgentRuntimeFacts } from './availability';

/** The agent attempt the subject's active step is in, as the Engine recorded it. */
export interface ActiveAgentAttempt {
  readonly attemptId: string;
  readonly workspaceId: string;
  readonly step: string;
  readonly attempt: number;
  readonly launch?: { readonly session: 'fresh' | 'reuse'; readonly effort?: string };
  readonly journal: AgentAttemptJournal;
}

/**
 * An agent attempt without a journal in this Project: it was removed, or the attempt was started in
 * another clone. A start records the journal first, so a crash never leaves one like this. Only an
 * unsettled claim of its Turn (`claim`) says that its agent runs, or may run, in this clone.
 */
export interface UnrecordedAgentAttempt extends Pick<
  ActiveAgentAttempt,
  'attemptId' | 'step' | 'attempt'
> {
  readonly actor: AgentActor;
  readonly startedAt: string;
  /**
   * The unsettled execution claim of its Turn in this clone: the journal was removed while its agent
   * worked. It holds the checkout as every agent's does.
   */
  readonly claim?: { readonly phase: 'working' | 'unknown'; readonly sessionId: string };
}

/**
 * What agent step execution needs from the Engine. Every read but `baseline` and `profileProblem` is
 * free of Git (the projection read path); `baseline` reads the checkout's status, both read the refs of
 * secured work, and they run only for the explicit check and the start.
 */
export interface AgentStepEngine {
  /**
   * Runs `work` as one workflow operation: its Specification lookups and lock sections share one
   * Git proof of the Project Home (each lock admission still proves it again). Absent: no sharing.
   */
  operation?<T>(work: () => Promise<T>): Promise<T>;
  actions(subject: WorkflowSubject): Promise<ActionProjection>;
  activeAttempt(subject: WorkflowSubject): Promise<ActiveAgentAttempt | undefined>;
  /** The active agent attempt `activeAttempt` leaves out, because it has no journal here. */
  unrecordedAttempt(subject: WorkflowSubject): Promise<UnrecordedAgentAttempt | undefined>;
  /** The phase of an execution claim, `undefined` when none exists. */
  claimPhase(
    invocationId: string,
  ): Promise<'admitted' | 'dispatched' | 'unknown' | 'settled' | undefined>;
  /** The Git operation the checkout `workspaceId` is in the middle of. Git-free. */
  unfinishedGitOperation(workspaceId: string): Promise<AgentRuntimeFacts['gitOperation']>;
  /** An unsettled agent claim of the checkout `workspaceId`, worded for the owner. */
  busyWriter(workspaceId: string): Promise<AgentRuntimeFacts['busy']>;
  /**
   * The invocations of the agents that take a slot of the project's limit now (claims `admitted`
   * or `dispatched`, a crashed one awaiting recovery included).
   */
  runningAgents(): Promise<readonly string[]>;
  /**
   * The agent holding the checkout `workspaceId` now: the unsettled execution claim of an agent
   * attempt's Turn there (`unknown` first), with what it works on; else a Session's own Turn there,
   * named as the Specification `specId` held by that Session. Git-free: the claims and the
   * attempt's journal.
   */
  checkoutHold(workspaceId: string, specId: string): Promise<CheckoutHold | undefined>;
  workspaceIdOf(specId: string): Promise<string | undefined>;
  /** The permission rules the archetype lists for a provider (D20); absent when it lists none. */
  archetypeAllowlist(archetype: string, provider: string): Promise<readonly string[] | undefined>;
  /**
   * Whether the archetype may use the web: not when it says `webAccess: false`, and not when it has
   * no readable definition, which could say so. Without an archetype (`''`) nothing forbids it.
   */
  archetypeWebAccess(archetype: string): Promise<boolean>;
  /** What an agent of `archetype` on `provider` has of the web; `undefined`: nothing. */
  webOffer(archetype: string, provider: string): Promise<WebOffer | undefined>;
  /**
   * Why a Turn at `expected` could not use the agent profile of `archetype`, judged as the start
   * does (with the secured work it restores), in the Engine's words; `undefined` when it can or the
   * archetype names none. Read-only.
   */
  profileProblem(
    subject: WorkflowSubject,
    workspaceId: string,
    expected: ExpectedPosition,
    archetype: string,
  ): Promise<string | undefined>;
  /** The baseline refusal of a Turn at `expected` (reads Git). */
  baseline(
    subject: WorkflowSubject,
    workspaceId: string,
    expected: ExpectedPosition,
  ): Promise<AgentRuntimeFacts['baseline']>;
  /**
   * Starts the attempt (or binds Continue's Turn) with the trusted agent actor, and renders the
   * Turn's brief from the context the start read and recorded the digest of.
   */
  start(input: {
    readonly subject: WorkflowSubject;
    readonly actor: AgentActor;
    readonly expected: ExpectedPosition;
    readonly workspaceId: string;
    readonly turn: {
      readonly invocationId: string;
      readonly turnId: string;
      readonly requestDigest: string;
      readonly ownerNote?: string;
      /** The pending owner messages the Turn's request carries, by id (recorded read in it). */
      readonly ownerMessages?: readonly string[];
    };
    readonly launch?: {
      readonly session: SessionSelection;
      readonly effort?: string;
    };
    /** What the Turn is started with here, recorded with the attempt. */
    readonly applied: AppliedTurnSettings;
    /** Asked right before a new attempt is recorded; a rejection refuses the start. */
    readonly stillWanted?: () => Promise<void>;
  }): Promise<{ readonly attemptId: string; readonly brief: AgentBrief }>;
  /**
   * Records an owner message to the open attempt before it reaches the agent: `sent` to the running
   * Turn `live`, else `queued` (`recordAgentOwnerMessage`); refused once the attempt ended.
   */
  recordOwnerMessage(input: {
    readonly subject: WorkflowSubject;
    readonly attemptId: string;
    readonly messageId: string;
    readonly text: string;
    readonly mode?: AgentOwnerMessage['mode'];
    readonly providerModeId?: string;
    readonly live?: { readonly invocationId: string };
  }): Promise<RecordAgentOwnerMessageResult>;
  /** The provider delivered a `sent` message (`delivered`), or its Turn did not take it (`queued`). */
  markOwnerMessage(input: {
    readonly attemptId: string;
    readonly messageId: string;
    readonly state: 'delivered' | 'queued';
  }): Promise<void>;
  /**
   * The owner's answer to a change of its Task the agent proposed (ADR 0026 D24): the text written
   * exactly as proposed when allowed, and the message that tells the agent, recorded together.
   */
  answerTaskChange(input: AnswerTaskChangeInput): Promise<AnswerTaskChangeResult>;
  /** Why the attempt did not continue by itself with its queued messages. */
  recordContinueRefusal(input: {
    readonly attemptId: string;
    readonly reason: string;
    readonly message: string;
  }): Promise<void>;
  /** An attempt's journal, ended or not (`undefined`: none). */
  journalOf(attemptId: string): Promise<AgentAttemptJournal | undefined>;
  /** The journal of the subject's last attempt, when an agent worked on it. */
  lastAttemptJournal(subject: WorkflowSubject): Promise<AgentAttemptJournal | undefined>;
  /** What the attempt left so far (Git-free: its journal, the ledger and the Task manifests). */
  work(subject: WorkflowSubject, active: ActiveAgentAttempt): Promise<AgentAttemptWork>;
  /** The owner's Return (D19, A2): applied now, or recorded on the agent attempt. */
  returnStep(input: ReturnToStepInput): Promise<OwnerReturnResult>;
  /** Take over (F17): the agent attempt ends `taken-over`, the owner's attempt starts. */
  takeOver(input: TakeOverAgentAttemptInput): Promise<TakeOverAgentAttemptResult>;
  /** The owner's interrupt (ADR 0036): the attempt ends `interrupted`, its work is committed. */
  interrupt(input: InterruptAgentAttemptInput): Promise<InterruptAgentAttemptResult>;
  /** Whether the interrupt can run now, the checkout read, and how the next attempt is judged. */
  interruptCheck(input: AgentInterruptCheckInput): Promise<AgentInterruptCheck>;
  /** Whether the attempt can be interrupted now, Git-free (`AgentAttemptView.interrupt`). */
  interruptOption(journal: AgentAttemptJournal): Promise<AgentInterruptOption>;
  /** The attempt the owner interrupted, while the run rests ready at its step. */
  interruptedAttempt(subject: WorkflowSubject): Promise<InterruptedAttempt | undefined>;
  /** Whether the Confirm of a held suspension can set its work aside or discard it now (ADR 0037). */
  secureCheck(input: HeldSuspensionSecureCheckInput): Promise<WorkSecureOption>;
  /** The subject's set-aside and discarded work (ADR 0037), newest first; `all`: every subject's of the Specification. */
  securedWork(
    subject: WorkflowSubject,
    options?: { readonly all?: boolean },
  ): Promise<readonly SecuredWork[]>;
  /** Restore: the secured work comes back at the next start of its step. */
  restoreSecuredWork(input: SecuredWorkInput): Promise<RestoreSecuredWorkResult>;
  /** Drop: the secured work is deleted. */
  dropSecuredWork(
    input: DropSecuredWorkInput,
  ): Promise<{ readonly attemptId: string; readonly sha: string }>;
  /**
   * The brief of a bound Turn whose dispatch is completed later (a retry): rendered from the context
   * now, refused (`WORKFLOW_STATE_CONFLICT`) unless it is the context the Turn was bound with.
   * `applied`: what the Turn is started with now, recorded when the attempt says something else.
   */
  brief(
    subject: WorkflowSubject,
    attemptId: string,
    invocationId: string,
    applied: AppliedTurnSettings,
  ): Promise<AgentBrief>;
}

/** The brief of one Turn: the step it works on and the text the agent is sent. */
export interface AgentBrief {
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  /** The Task subject, with its title. */
  readonly task?: { readonly id: string; readonly title: string };
  /** What the previous step handed over (the brief shows it as text too). */
  readonly handoff?: StepContext['handoff'];
  /** The hand-off's step title and transition label, from the pinned definition. */
  readonly handoffNames?: StepContext['handoffNames'];
  /**
   * The Turns of the step's previous attempt, when all its section tells is what that attempt did:
   * the conversation that wrote it needs no copy. Absent: the section says something its agent does
   * not know (its work was set aside or discarded), or its Turns are not recorded here.
   */
  readonly previousAttemptTurnIds?: readonly string[];
  /** The agent archetype the step runs with, by its id and title. */
  readonly archetype?: { readonly id: string; readonly title: string };
  /** The full brief's sections; a Turn's request may leave out those its conversation holds. */
  readonly sections: readonly BriefSection[];
  /** The full brief as text (`renderBriefSections(sections)`). */
  readonly text: string;
}

/** The baseline refusals of a Turn's start, as the agent option's reason. */
const BASELINE_REASONS: Partial<
  Record<string, NonNullable<AgentRuntimeFacts['baseline']>['reason']>
> = {
  WORKFLOW_DIRTY_BASELINE: 'dirty-baseline',
  WORKFLOW_BASELINE_CHANGED: 'baseline-changed',
  WORKFLOW_OWNER_WORK_UNCOMMITTED: 'owner-work-uncommitted',
  WORKFLOW_OWNER_STATE_UNCOMMITTED: 'owner-state-uncommitted',
};

/** Runs `work` as one workflow operation of `attempts` (one Git proof of the Project Home). */
const inOperation = <T>(attempts: AgentAttemptDependencies, work: () => Promise<T>): Promise<T> =>
  (attempts.workflow.operation ?? ((run: () => Promise<T>) => run()))(work);

/** The Turns of the step's previous agent attempt (`AgentBrief.previousAttemptTurnIds`). */
async function previousAttemptTurnsOf(
  attempts: AgentAttemptDependencies,
  context: StepContext,
): Promise<readonly string[] | undefined> {
  const previous = context.previousAttempt;
  if (
    previous?.agentAttemptId === undefined ||
    (previous.commit?.state === 'committed' && previous.commit.secured !== undefined)
  ) {
    return undefined;
  }

  return (await attempts.journal.read(previous.agentAttemptId))?.turns.map((turn) => turn.turnId);
}

function archetypeMayUseWeb(
  catalogue: WorkflowDependencies['catalogue'],
  archetype: string,
): boolean {
  if (archetype === '') {
    return true;
  }

  const role = catalogue.archetype(archetype);

  return role !== undefined && role.webAccess !== false;
}

function webOf(
  catalogue: WorkflowDependencies['catalogue'],
  { archetype = '', provider }: { readonly archetype?: string; readonly provider: string },
  enabled = true,
): WebOffer | undefined {
  return enabled && archetypeMayUseWeb(catalogue, archetype) ? webOfferOf(provider) : undefined;
}

/** What a brief says of the project's own settings. */
export interface BriefProject {
  /** The repository's instructions for agents the project names (the brief points to them). */
  readonly agentInstructions?: string;
  /** Whether agents may use the web (`sessions.web.enabled`); on without it. */
  readonly webEnabled?: boolean;
}

/**
 * The brief of a Turn of the agent attempt `attemptId` from its step context: the full brief, every
 * section, with the scope the Engine derives from the attempt's journal.
 */
async function renderedBrief(
  attempts: AgentAttemptDependencies,
  attemptId: string,
  context: StepContext,
  { agentInstructions, webEnabled }: BriefProject,
  turnEnding?: TurnEndingReader,
): Promise<AgentBrief> {
  const found = await agentAttemptScope(attempts, attemptId);
  if (!found) {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The agent attempt has no journal.');
  }

  const { scope, journal } = found;
  const web = webOf(attempts.workflow.catalogue, journal.actor.details, webEnabled);

  const interruptedTurn = turnEnding
    ? await interruptedTurnEnding(attempts, context, turnEnding)
    : undefined;
  const previousAttemptTurnIds = await previousAttemptTurnsOf(attempts, context);
  const automation = await attempts.workflow.decisionAutomation?.(scope.specId);
  const sections = composeAgentBrief({
    context,
    scope,
    automated:
      scope.taskId !== undefined &&
      automation?.state === 'on' &&
      (automation.tasks ?? []).includes(scope.taskId),
    ...(interruptedTurn ? { interruptedTurn } : {}),
    ...(agentInstructions !== undefined ? { repositoryInstructions: agentInstructions } : {}),
    ...(web ? { web } : {}),
  });

  return {
    step: { id: context.step.id, title: context.step.title },
    attempt: context.attempt,
    ...(context.task ? { task: { id: context.task.id, title: context.task.title } } : {}),
    ...(context.handoff ? { handoff: context.handoff } : {}),
    ...(context.handoffNames ? { handoffNames: context.handoffNames } : {}),
    ...(context.archetype
      ? { archetype: { id: context.archetype.id, title: context.archetype.title } }
      : {}),
    ...(previousAttemptTurnIds ? { previousAttemptTurnIds } : {}),
    sections,
    text: renderBriefSections(sections),
  };
}

/**
 * The full brief of the current Turn of the subject's active agent attempt (`workflow brief`, the
 * agent's recovery read when it lost sections an incremental brief left out): rendered from the step
 * context now, as a Turn briefed again is (the attempt's last Turn), every section, without the
 * owner's messages and answers a Turn's request carried. A Task context that changed since that Turn
 * was bound is not refused: the current brief is rendered and `contextChanged` says so. Refused
 * (`WORKFLOW_POSITION_INVALID`) only when no agent attempt is active. Read-only.
 */
export async function renderCurrentAgentBrief(
  attempts: AgentAttemptDependencies,
  subject: WorkflowSubject,
  project: BriefProject = {},
): Promise<{ readonly brief: AgentBrief; readonly contextChanged: boolean }> {
  return inOperation(attempts, async () => {
    const active = await activeAgentAttempt(attempts.workflow, subject);
    const turn = active ? (await attempts.journal.read(active.attemptId))?.turns.at(-1) : undefined;
    if (!active || !turn) {
      throw new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        'No agent attempt is active for this subject, so there is no Turn brief to print.',
      );
    }

    const { context, contextChanged } = await readCurrentAgentTurnContext(attempts, {
      subject,
      attemptId: active.attemptId,
      invocationId: turn.invocationId,
    });

    return {
      brief: await renderedBrief(attempts, active.attemptId, context, project),
      contextChanged,
    };
  });
}

/** How a Session recorded one of its Turns (`SessionCoordinator.turnEnding`); `undefined`: no store. */
export type TurnEndingReader = (
  sessionId: string,
  turnId: string,
) => Promise<{ readonly session: boolean; readonly ending?: TurnEndingRecord } | undefined>;

/**
 * Why the last Turn of the attempt this one continues (`context.interrupted`, the latest) ended,
 * from its Session's structured record (`turnEndOf`, as the projection's `turn.end`): `undefined`
 * when there is none or its Session recorded no outcome.
 */
export async function interruptedTurnEnding(
  attempts: AgentAttemptDependencies,
  context: StepContext,
  turnEnding: TurnEndingReader,
): Promise<InterruptedTurnEnding | undefined> {
  const attemptId = context.interrupted?.attempts[0]?.agentAttemptId;
  const journal = attemptId !== undefined ? await attempts.journal.read(attemptId) : undefined;
  const turn = journal?.turns.at(-1);
  const sessionId = journal?.actor.details.sessionId;
  if (!journal || !turn || sessionId === undefined) {
    return undefined;
  }

  const ending = (await turnEnding(sessionId, turn.turnId))?.ending;
  if (!ending) {
    return undefined;
  }

  // Only a proposal of that last Turn itself explains its end; an earlier Turn's refused one does not.
  const end = turnEndOf(ending, journal.proposal?.invocationId === turn.invocationId);

  return end ? { end } : {};
}

/** The production port over an opened Engine. */
export function createAgentStepEngine(
  dependencies: BriefProject & {
    readonly engine: SpecFlowEngine;
    readonly openWorkflow: () => Promise<WorkflowDependencies>;
    readonly openAttempts: () => Promise<AgentAttemptDependencies>;
    /** Applies the owner's saved answers in a checkout: none is left when an attempt starts there. */
    readonly applySavedAnswers: (workspaceId: string) => Promise<void>;
    /** The Sessions' record of a Turn's end, for the brief of a continuation (ADR 0036). */
    readonly turnEnding?: TurnEndingReader;
    /** What tells whether the outcome of a claimed Turn is known; absent: only the claim does. */
    readonly sessions?: () => ClaimedSessions | undefined;
  },
): AgentStepEngine {
  const { engine } = dependencies;

  /** The title of a subject: a Task's from the execution store, a Specification's from its manifest. */
  async function titleOf(
    attempts: AgentAttemptDependencies,
    subject: WorkflowSubject,
  ): Promise<string> {
    if (subject.kind === 'task') {
      const snapshot = await readExecutionSnapshotForRead(attempts.workflow, subject.specId);

      return (
        snapshot.manifests.find((entry) => entry.value.id === subject.taskId)?.value.title ??
        subject.taskId
      );
    }

    const found = await resolveSpecificationForRead(engine, subject.specId);

    return found.status === 'available' ? found.specification.title : subject.specId;
  }

  const rendered = (
    attempts: AgentAttemptDependencies,
    attemptId: string,
    context: StepContext,
  ): Promise<AgentBrief> =>
    renderedBrief(attempts, attemptId, context, dependencies, dependencies.turnEnding);

  /** Every unsettled execution claim of the project (a page holds more than any limit allows). */
  async function unsettled() {
    const page = await listUnsettledWorkspaceExecutions(engine, { limit: 100 });

    return page.items.filter((record) => record.phase !== 'settled');
  }

  /** {@link withKnownOutcome} of the unsettled claims `take` picks. */
  async function claimsWhere(
    take: (record: Awaited<ReturnType<typeof unsettled>>[number]) => boolean,
  ) {
    const claims = (await unsettled()).filter(take);

    return claims.length === 0
      ? []
      : withKnownOutcome(
          claims,
          async (attemptId) => (await dependencies.openAttempts()).journal.read(attemptId),
          dependencies.sessions?.(),
        );
  }

  /** The subject of the Specification whose run has this agent attempt. */
  async function subjectOfAttempt(
    attempts: AgentAttemptDependencies,
    specId: string,
    attemptId: string,
  ): Promise<WorkflowSubject | undefined> {
    const { specification, runs } = await readExecutionSnapshotForRead(attempts.workflow, specId);
    const has = (run: (typeof runs)[number]['value']['run'] | undefined) =>
      run?.attempts.some((record) => agentAttemptBindingOf(record)?.attemptId === attemptId);
    if (has(specification?.value.run)) {
      return { kind: 'specification', specId };
    }

    const task = runs.find((entry) => has(entry.value.run));

    return task && { kind: 'task', specId, taskId: task.value.taskId };
  }

  /** The agent attempt holding a checkout, from that checkout's unsettled claims. */
  async function holdOf(
    claims: Awaited<ReturnType<typeof unsettled>>,
    specId?: string,
  ): Promise<IdentifiedCheckoutHold | undefined> {
    if (specId === undefined && !claims.some((record) => record.intent.attempt)) {
      return undefined;
    }

    const attempts = await dependencies.openAttempts();

    return (await checkoutHoldOf(claims, {
      journal: (attemptId) => attempts.journal.read(attemptId),
      title: (subject) => titleOf(attempts, subject),
      ...(specId !== undefined
        ? {
            recorded: (attemptId: string) => subjectOfAttempt(attempts, specId, attemptId),
            turnSubject: { kind: 'specification' as const, specId },
          }
        : {}),
    })) as IdentifiedCheckoutHold | undefined;
  }

  /**
   * The ended agent attempt of the Specification whose work the dirty paths are (the last agent
   * attempt of each of its subjects), when its journal says so and the files still hold the bytes it
   * left (the checkout's status is read again for their hashes).
   */
  async function leftByOf(
    specId: string,
    workspaceId: string,
    dirty: { readonly paths: readonly string[]; readonly count: number },
  ): Promise<AgentWorkLeftBy | undefined> {
    const attempts = await dependencies.openAttempts();
    const current = await attempts.boundary.facts(workspaceId);
    if (!current || current.incomplete) {
      return undefined;
    }

    const snapshot = await readExecutionSnapshotForRead(attempts.workflow, specId);
    const runs = [
      snapshot.specification?.value.run,
      ...snapshot.runs.map((entry) => entry.value.run),
    ];
    const candidates = runs.flatMap((run) => {
      const binding = [...(run?.attempts ?? [])]
        .reverse()
        .map((record) => agentAttemptBindingOf(record))
        .find((found) => found !== undefined);

      return binding ? [binding.attemptId] : [];
    });

    return workLeftBy(dirty, current.paths, workspaceId, candidates, {
      journal: (attemptId) => attempts.journal.read(attemptId),
      title: (subject) => titleOf(attempts, subject),
    });
  }

  return {
    actions: async (subject) => inspectActionsForRead(await dependencies.openWorkflow(), subject),
    async activeAttempt(subject) {
      const active = await activeAgentAttempt(await dependencies.openWorkflow(), subject);
      const journal = active
        ? await (await dependencies.openAttempts()).journal.read(active.attemptId)
        : undefined;

      return active && journal ? { ...active, journal } : undefined;
    },
    async unrecordedAttempt(subject) {
      const active = await activeAgentAttempt(await dependencies.openWorkflow(), subject);

      if (!active || (await (await dependencies.openAttempts()).journal.read(active.attemptId))) {
        return undefined;
      }

      const [claim] = await claimsWhere(
        (record) => record.intent.attempt?.attemptId === active.attemptId,
      );

      return claim
        ? {
            ...active,
            claim: {
              phase: claim.phase === 'unknown' ? 'unknown' : 'working',
              sessionId: claim.intent.ownerId,
            },
          }
        : active;
    },
    claimPhase: async (invocationId) =>
      (await inspectWorkspaceExecution(engine, invocationId))?.phase,
    async unfinishedGitOperation(workspaceId) {
      const { boundary } = await dependencies.openAttempts();
      const operation = await boundary.unfinishedGitOperation(workspaceId);

      return operation && { kind: operation.kind, startedBy: operation.startedBy };
    },
    async busyWriter(workspaceId) {
      const claims = await claimsWhere((record) => holdsCheckout(record, workspaceId));
      const held = claims[0];
      if (!held) {
        return undefined;
      }

      // Named by what its agent works on (the attempt's subject; its Session names the step), never
      // by a bare Session id.
      const holder = await holdOf(claims);
      const unknown = holder ? holder.kind === 'agent-outcome-unknown' : held.phase === 'unknown';
      const agent = holder ? `the agent working on ${holder.subject.title}` : 'an agent';

      return {
        detail: unknown
          ? `SpecFlow cannot tell whether ${agent} is still running; nothing can be saved in this checkout until that is known.`
          : `${agent.charAt(0).toUpperCase()}${agent.slice(1)} is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.`,
        ...(holder
          ? { holder }
          : { ...(unknown ? { cause: 'holder-outcome-unknown' as const } : {}) }),
      };
    },
    async runningAgents() {
      return (await unsettled())
        .filter((record) => record.phase === 'admitted' || record.phase === 'dispatched')
        .map((record) => record.intent.operationId);
    },
    async checkoutHold(workspaceId, specId) {
      return holdOf(await claimsWhere((record) => holdsCheckout(record, workspaceId)), specId);
    },
    async profileProblem(subject, workspaceId, expected, archetype) {
      return agentStartProfileProblem(await dependencies.openAttempts(), {
        subject,
        workspaceId,
        expected,
        archetype,
      });
    },
    async archetypeAllowlist(archetype, provider) {
      return (await dependencies.openWorkflow()).catalogue
        .archetype(archetype)
        ?.providers.find((entry) => entry.provider === provider)?.permissions?.allow;
    },
    async archetypeWebAccess(archetype) {
      return archetypeMayUseWeb((await dependencies.openWorkflow()).catalogue, archetype);
    },
    async webOffer(archetype, provider) {
      const { catalogue } = await dependencies.openWorkflow();

      return webOf(catalogue, { archetype, provider }, dependencies.webEnabled);
    },
    async workspaceIdOf(specId) {
      const found = await resolveSpecificationForRead(engine, specId);

      return found.status === 'available' ? found.workspaceId : undefined;
    },
    async baseline(subject, workspaceId, expected) {
      try {
        const attempts = await dependencies.openAttempts();
        const start = { subject, workspaceId, expected };
        // The files a start cut short brought back already are the ones the next start restores.
        const restoring = await restoreBeforeStart(attempts, start);
        await admitAgentTurn(attempts, {
          ...start,
          ...(restoring ? { inherited: restoring.manifest.paths } : {}),
        });

        return undefined;
      } catch (error) {
        const reason =
          error instanceof AttributionRefusalError ? BASELINE_REASONS[error.code] : undefined;
        if (error instanceof AttributionRefusalError && reason !== undefined) {
          const dirty = { paths: error.attribution.paths, count: error.attribution.count };
          // The work an ended agent attempt left, when its journal says so (not "changed outside").
          const leftBy =
            reason === 'dirty-baseline'
              ? await leftByOf(subject.specId, workspaceId, dirty)
              : undefined;

          return {
            reason,
            // The Engine's sentence: which files and what to do about them.
            detail: error.message,
            paths: [...dirty.paths],
            count: dirty.count,
            ...(leftBy ? { leftBy } : {}),
          };
        }

        throw error;
      }
    },
    operation: async (work) => inOperation(await dependencies.openAttempts(), work),
    async start(input) {
      await dependencies.applySavedAnswers(input.workspaceId);
      const workflow = await dependencies.openWorkflow();
      const attempts = await dependencies.openAttempts();

      // The archetype lookup, the start and the brief's scope read are one workflow operation: the
      // Project Home is proved with Git once for all of them, not once per Specification lookup.
      return inOperation(attempts, async () => {
        const started = await startAgentAttempt(attempts, {
          ...input,
          ...(input.subject.kind === 'specification'
            ? { archetype: await workflow.references.archetype(input.subject.specId) }
            : {}),
        });
        const { attemptId } = started.binding;

        return { attemptId, brief: await rendered(attempts, attemptId, started.context) };
      });
    },
    async work(_subject, active) {
      const attempts = await dependencies.openAttempts();

      return readAgentAttemptWork(attempts.workflow, attempts, active.journal);
    },
    returnStep: async (input) => returnDuringAgentAttempt(await dependencies.openAttempts(), input),
    recordOwnerMessage: async (input) =>
      recordAgentOwnerMessage(await dependencies.openAttempts(), input),
    answerTaskChange: async (input) => answerTaskChange(await dependencies.openAttempts(), input),
    async markOwnerMessage(input) {
      await markAgentOwnerMessage(await dependencies.openAttempts(), input);
    },
    recordContinueRefusal: async (input) =>
      recordAgentContinueRefusal(await dependencies.openAttempts(), input),
    journalOf: async (attemptId) => (await dependencies.openAttempts()).journal.read(attemptId),
    async lastAttemptJournal(subject) {
      const attempts = await dependencies.openAttempts();
      const snapshot = await readExecutionSnapshotForRead(attempts.workflow, subject.specId);
      const run =
        subject.kind === 'task'
          ? snapshot.runs.find((entry) => entry.value.taskId === subject.taskId)?.value.run
          : snapshot.specification?.value.run;
      const record = run?.attempts.at(-1);
      const binding = record ? agentAttemptBindingOf(record) : undefined;

      return binding ? attempts.journal.read(binding.attemptId) : undefined;
    },
    takeOver: async (input) => takeOverAgentAttempt(await dependencies.openAttempts(), input),
    interrupt: async (input) => interruptAgentAttempt(await dependencies.openAttempts(), input),
    secureCheck: async (input) =>
      checkHeldSuspensionSecure(await dependencies.openAttempts(), input),
    async securedWork(subject, options) {
      const all = await listSecuredWork(await dependencies.openAttempts(), subject.specId);
      if (options?.all === true) {
        return all;
      }

      return all.filter(
        (entry) =>
          entry.subject.kind === subject.kind &&
          (subject.kind !== 'task' ||
            (entry.subject.kind === 'task' && entry.subject.taskId === subject.taskId)),
      );
    },
    restoreSecuredWork: async (input) =>
      restoreSecuredWork(await dependencies.openAttempts(), input),
    dropSecuredWork: async (input) => dropSecuredWork(await dependencies.openAttempts(), input),
    interruptCheck: async (input) => checkAgentInterrupt(await dependencies.openAttempts(), input),
    interruptOption: async (journal) =>
      interruptOptionOf(await dependencies.openAttempts(), journal),
    interruptedAttempt: async (subject) =>
      interruptedAttemptOf(await dependencies.openAttempts(), subject),
    async brief(subject, attemptId, invocationId, applied) {
      const attempts = await dependencies.openAttempts();

      return inOperation(attempts, async () =>
        rendered(
          attempts,
          attemptId,
          await resumeAgentTurnContext(attempts, { subject, attemptId, invocationId, applied }),
        ),
      );
    },
  };
}
