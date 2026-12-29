import { Type, type Static, type TSchema } from 'typebox';

import { SpecIdSchema, TaskIdSchema } from '../identifiers';
import {
  AGENT_NOTE_FALLBACK_REASONS,
  AGENT_NOTE_KINDS,
  AgentNoteEventIdSchema,
  AgentNoteIdSchema,
  AttemptWaitActionSchema,
  DecisionCarrierSchema,
  TASK_CONTEXT_KINDS,
  WORKFLOW_NOTES_GATE_SCOPES,
  TaskContextEntrySchema,
  type TaskStatus,
} from '../documents';
import { GitOperationSchema } from '../documents/checkout-git';
import { FindingIdSchema } from '../documents/review-findings';
import { TransitionVerdictSchema } from '../documents/workflow-definition-files';
import { AgentTaskChangeSchema, ProviderLimitSchema } from '../sessions/model';
import { WorkflowActorSchema } from './actor';
import { FindingChangeSchema, FindingSignalSchema, RunFindingsSchema } from './findings';

/**
 * The workflow action projection (`GET .../workflow/actions`): where a Specification or a Task
 * stands in its workflow and what the owner may do now. Clients render exactly what it allows; an
 * action that is absent or `unavailable` is not offered. Every `reason`, `kind` and code is a stable
 * machine value; the only free text is a `message`, which is for display and must not be parsed.
 */

const text = (maxLength = 20_000) => Type.String({ maxLength });
const literals = <const T extends readonly string[]>(values: T) =>
  Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));
/** A list of bounded origin (Tasks, definitions, paths). A list of notes has no bound: use `Type.Array`. */
const array = <T extends TSchema>(item: T) => Type.Array(item, { maxItems: 1000 });

const StepIdSchema = Type.String({ minLength: 1, maxLength: 200 });

export const WorkflowSubjectSchema = Type.Union([
  Type.Object({ kind: Type.Literal('specification'), specId: SpecIdSchema }),
  Type.Object({ kind: Type.Literal('task'), specId: SpecIdSchema, taskId: TaskIdSchema }),
]);
export type WorkflowSubject = Static<typeof WorkflowSubjectSchema>;

export const TERMINAL_OUTCOMES = ['completed', 'abandoned'] as const;
const TerminalOutcomeSchema = literals(TERMINAL_OUTCOMES);

export const WorkflowRunPositionSchema = Type.Union([
  Type.Object({ state: Type.Literal('not-started') }),
  Type.Object({
    state: Type.Literal('active'),
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
  }),
  Type.Object({ state: Type.Literal('ready'), step: StepIdSchema }),
  /** The attempt ended with an agent's result that waits for the owner's Confirm or Reject (D17). */
  Type.Object({
    state: Type.Literal('awaiting-confirmation'),
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
  }),
  Type.Object({ state: Type.Literal('terminal'), outcome: TerminalOutcomeSchema }),
]);
export type WorkflowRunPosition = Static<typeof WorkflowRunPositionSchema>;

const TransitionTargetSchema = Type.Union([
  Type.Object({ kind: Type.Literal('step'), step: StepIdSchema }),
  Type.Object({ kind: Type.Literal('terminal'), outcome: TerminalOutcomeSchema }),
]);

const ExecutorClassSchema = Type.Union([Type.Literal('agent'), Type.Literal('human')]);

/** A step as the owner sees it. `purpose` and `instructions` are display text. */
export const WorkflowStepSchema = Type.Object({
  id: StepIdSchema,
  title: Type.String(),
  kind: Type.Union([Type.Literal('work'), Type.Literal('wait')]),
  purpose: text(),
  instructions: Type.Optional(text()),
  executors: Type.Optional(array(ExecutorClassSchema)),
  interaction: Type.Optional(Type.Union([Type.Literal('interactive'), Type.Literal('autonomous')])),
  produces: Type.Optional(Type.Literal('tasks')),
});
export type WorkflowStep = Static<typeof WorkflowStepSchema>;

/** A result a work step may finish with. */
export const WorkflowTransitionSchema = Type.Object({
  id: Type.String(),
  result: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  target: TransitionTargetSchema,
  /** The title of the target step (a step target only). */
  targetTitle: Type.Optional(Type.String()),
  feedback: Type.Union([Type.Literal('required'), Type.Literal('optional')]),
  /**
   * The finish takes this result when it names none: the step's one transition that does not
   * escalate, however many escalating ones it has. Absent on every result when the step has two or
   * more ordinary results, or only escalating ones: then a finish names its result.
   */
  withoutResult: Type.Optional(Type.Literal(true)),
  /**
   * What this result says about the work the step judged, as the Engine reads the definition: it
   * passes it, or returns it to be corrected. Absent when it says nothing about it.
   */
  verdict: TransitionVerdictSchema,
  /**
   * An escalating Task result: the finish suspends the Task and escalates to its Specification
   * instead of moving on. It is taken only when its result is named.
   */
  escalates: Type.Optional(Type.Literal(true)),
  /** An agent's finish with this result waits for the owner's confirmation. */
  ownerConfirms: Type.Optional(Type.Literal(true)),
  /**
   * An escalating result only: the dispositions of the agent's work SpecFlow applies without the
   * owner (`work.delegated`); the others wait for the owner. `discard` only when named explicitly.
   */
  delegatedWork: Type.Optional(
    Type.Array(
      Type.Union([Type.Literal('commit'), Type.Literal('set-aside'), Type.Literal('discard')]),
    ),
  ),
  /** The delegated disposition SpecFlow applies when the agent names none (never `discard`). */
  implicitWork: Type.Optional(
    Type.Union([Type.Literal('commit'), Type.Literal('set-aside'), Type.Literal('discard')]),
  ),
});

const WorkflowPinSchema = Type.Object({
  id: Type.String(),
  version: Type.Integer(),
  revision: Type.String(),
});

const WorkflowSummaryFields = {
  workflowId: Type.String(),
  version: Type.Integer(),
  revision: Type.String(),
  title: Type.String(),
};
export const WorkflowSummarySchema = Type.Object(WorkflowSummaryFields);
export const PinPreviewSchema = Type.Object({
  ...WorkflowSummaryFields,
  firstStep: StepIdSchema,
  firstStepTitle: Type.String(),
  /**
   * The steps a start would pin, in declared order, with where their transitions lead (step ids;
   * `end` for a terminal target): a client that confirmed an earlier preview can name the change.
   */
  steps: array(Type.Object({ id: StepIdSchema, title: Type.String(), next: array(Type.String()) })),
});

/**
 * Why an agent cannot do the step now. The Engine's reasons come from the definitions:
 * `not-an-executor`, `archetype-missing`, `provider-not-chosen`, `model-missing`,
 * `session-unavailable` (D10). The Runtime adds what it knows (explain before action):
 *
 * - `provider-not-ready`: managed Sessions are off, or the provider the launch names is not enabled
 *   or not ready (`detail` says which and why; `checking` while the Runtime is still checking it);
 * - `dirty-baseline`: the checkout has changes SpecFlow cannot attribute (`paths`, `count`); an agent
 *   starts only from a committed checkout;
 * - `baseline-changed`: Continue only: files changed since the agent's last Turn ended (`paths`);
 * - `owner-work-uncommitted`: Hand to agent only: the checkout has uncommitted changes besides the
 *   owner's workflow state (`paths`, `count`); the agent's attempt would take them as its own, so the
 *   owner commits or undoes them first;
 * - `owner-state-uncommitted`: a new attempt (Run with agent, Hand to agent): SpecFlow's workflow
 *   files of the Specification hold uncommitted changes the start does not commit (`paths`,
 *   `count`): it commits only the owner's own workflow state of the step's subject, so the owner
 *   commits the rest from Repository first;
 * - `git-operation-in-progress`: the checkout is in the middle of a Git operation (`gitOperation`), so
 *   nothing an agent does there could be committed; it passes when the operation ends;
 * - `checkout-busy`: another writer (an agent Turn, a Create or Close) holds the checkout this
 *   subject works in (`detail`): another Task of the Specification, or another Specification that
 *   shares the checkout. Agents in other checkouts (a Specification's own worktree) do not block;
 * - `agent-limit`: as many agents as the project allows at once (`sessions.maxConcurrentAgents`)
 *   are working in other checkouts (`detail`); one can start when another stops;
 * - `profile-missing`: the agent profile the launch's archetype names is not a file the agent can
 *   read in the subject's checkout (`detail`: the Engine's sentence, with what to fix);
 * - `demo`: the demo Runtime runs no agent;
 * - `recommendation-changed`: only the refusal of a start with `asRecommended`: the default the owner
 *   accepted is another one by now. Nothing was started; the option carries the default of now.
 *
 * And, from the Engine with Git on: `attempt-commit-pending` / `attempt-commit-failed`, an agent
 * attempt of the Specification waits for its own commit (`detail`: the failure's code; the
 * projection's `attemptCommit` names it). No agent starts until it is committed.
 * `held-suspension`: an agent's suspension with uncommitted work waits for the owner's Confirm or
 * Reject in this checkout (on the held attempt's own subject the projection's `heldSuspension`
 * names it; elsewhere the start's `unavailable` wait has reason `held-suspension`); no new attempt
 * starts there until the owner decided.
 * `interrupted` (Continue only): the owner interrupted the attempt (ADR 0036); no Turn of it runs
 * again, and the next attempt of the step continues the work.
 */
export const AGENT_UNAVAILABLE_REASONS = [
  'not-an-executor',
  'archetype-missing',
  'provider-not-chosen',
  'model-missing',
  'session-unavailable',
  'provider-not-ready',
  'dirty-baseline',
  'baseline-changed',
  'owner-work-uncommitted',
  'owner-state-uncommitted',
  'git-operation-in-progress',
  'checkout-busy',
  'agent-limit',
  'profile-missing',
  'demo',
  'recommendation-changed',
  'attempt-commit-pending',
  'attempt-commit-failed',
  'held-suspension',
  'interrupted',
] as const;
export type AgentUnavailableReason = (typeof AGENT_UNAVAILABLE_REASONS)[number];

/**
 * The agent a start runs (D18): the agent role, provider, model and effort. On an agent option it is
 * the agent of a new Session (the owner may change provider and model for it); a Session that is
 * continued runs its own (`SessionReuseOption.launch`).
 */
export const AgentLaunchSchema = Type.Object({
  archetype: Type.String(),
  provider: Type.String(),
  model: Type.String(),
  effort: Type.Optional(Type.String()),
});
export type AgentLaunch = Static<typeof AgentLaunchSchema>;

/** Where a new agent attempt works: a new Session, or an existing one it continues. */
export const SessionSelectionSchema = Type.Union([
  Type.Object({ kind: Type.Literal('fresh') }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('reuse'), sessionId: Type.String({ minLength: 1, maxLength: 64 }) },
    { additionalProperties: false },
  ),
]);
export type SessionSelection = Static<typeof SessionSelectionSchema>;

/**
 * Why a Session cannot be continued by this start:
 *
 * - `session-policy`: the agent role's `sessionPolicy` does not allow it (`fresh`, or `own` while
 *   another role's agent worked in that Session in this run);
 * - `session-missing`: the Session no longer exists;
 * - `session-archived`: the Session is archived, so it takes no Turn until it is unarchived;
 * - `session-busy`: a Turn runs in the Session now; it can be continued once the Turn ends;
 * - `session-outcome-unknown`: nobody can tell whether the Session's last Turn still runs. It does not
 *   pass by waiting: its outcome is checked in the Session;
 * - `provider-not-ready`: the Session's provider cannot run now (`detail` says why).
 */
export const SESSION_UNAVAILABLE_REASONS = [
  'session-policy',
  'session-missing',
  'session-archived',
  'session-busy',
  'session-outcome-unknown',
  'provider-not-ready',
] as const;
export type SessionUnavailableReason = (typeof SESSION_UNAVAILABLE_REASONS)[number];

/**
 * An existing Session a new attempt could continue: `current`, the Session of the run's latest
 * agent attempt, or `earlier`, any other Session of the run. Only Sessions of the same run are
 * offered.
 * `available` is resolved by the Engine (the role's policy and providers) and the Runtime (exists,
 * idle, provider ready); a client never derives it.
 */
export const SessionReuseOptionSchema = Type.Object({
  sessionId: Type.String(),
  source: Type.Union([Type.Literal('current'), Type.Literal('earlier')]),
  /** The latest agent attempt that worked in the Session, and when it ended (or started). */
  origin: Type.Object({
    step: StepIdSchema,
    stepTitle: Type.String(),
    attempt: Type.Integer({ minimum: 1 }),
    at: Type.String(),
  }),
  available: Type.Boolean(),
  reason: Type.Optional(literals(SESSION_UNAVAILABLE_REASONS)),
  /** What blocks it, in plain words, when the Runtime knows more than the reason. */
  detail: Type.Optional(Type.String()),
  /**
   * `provider-not-ready` only: its provider stopped a Turn on its own limit, which resets at `until`,
   * or cannot start for a reason the caller may not see (`AGENT_UNAVAILABLE_CAUSES`).
   */
  cause: Type.Optional(
    Type.Union([Type.Literal('provider-limit'), Type.Literal('agent-unavailable')]),
  ),
  until: Type.Optional(Type.String()),
  /** The agent the continued Session runs: its own provider, model and effort. */
  launch: AgentLaunchSchema,
  /** The provider work mode the continued Session runs in, with its title, when known. */
  workMode: Type.Optional(Type.Object({ providerModeId: Type.String(), title: Type.String() })),
  /**
   * How full the Session's context was at its last observation. Only the explicit check carries it,
   * and only when the provider reported both numbers; no provider is asked for it.
   */
  context: Type.Optional(
    Type.Object({
      occupiedTokens: Type.Integer({ minimum: 0 }),
      capacityTokens: Type.Integer({ minimum: 1 }),
    }),
  ),
});
export type SessionReuseOption = Static<typeof SessionReuseOptionSchema>;

/**
 * The Sessions a new agent attempt may work in, resolved for the step (ADR 0030): a new Session
 * (`canStartFresh`), and the run's Sessions the role may continue, newest first (`reuse`; bounded,
 * `omitted` counts the older ones left out). `preferred` is the default: the newest Session of the
 * same role (the step's archetype, or a step of its session group) that is not archived, gone or last
 * interrupted, also while it is busy or its provider waits for a sign-in. When its provider has used
 * its limit or is blocked by it, another Session of the role or a new one may be the default, and
 * after a finding came back a new one is (ADR 0030); `recommendation` on the agent option says what
 * the default is worth. A new Session while the role has none. `canStartFresh`: the
 * definitions let this start work in a new Session; it does not say whether the preselected agent is
 * ready (the owner may start a new Session with another ready agent the role allows, and the start
 * judges the agent chosen). `canReuseCurrent`: the `current` reuse option is available.
 */
export const SessionOptionsSchema = Type.Object({
  preferred: SessionSelectionSchema,
  canStartFresh: Type.Boolean(),
  canReuseCurrent: Type.Boolean(),
  reuse: array(SessionReuseOptionSchema),
  omitted: Type.Optional(Type.Integer({ minimum: 1 })),
});
export type SessionOptions = Static<typeof SessionOptionsSchema>;

/**
 * The agent that holds the checkout this subject works in, working on another subject (the
 * projection's own agent attempt is `agentAttempt`): while its Turn runs (`agent-working`) or
 * SpecFlow cannot tell whether its process still runs (`agent-outcome-unknown`), nothing else can be
 * saved in that checkout. Agents in other checkouts (another Specification's worktree) never hold
 * it. `subject` names what it works on (a Task with `taskId`) and its title; `sessionId` its
 * Session. Read from the execution claims and the attempt's journal, without Git.
 *
 * A Session's own Turn (no agent attempt, `sessionTurn`, #328 S2) holds the checkout the same way,
 * also on the read Specification's own projection. Its claim names only the Session, not the
 * Specification it works on (a checkout may be shared): `subject` is the Specification read, so a
 * client names the Session and never presents `subject` as the Turn's work.
 */
export const CheckoutHoldSchema = Type.Union([
  Type.Object({
    kind: literals(['agent-working', 'agent-outcome-unknown'] as const),
    subject: Type.Object({
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskIdSchema),
      title: Type.String(),
    }),
    sessionId: Type.String(),
    /** A Session's own Turn, not an agent attempt's (#328 S2). */
    sessionTurn: Type.Optional(Type.Literal(true)),
  }),
  Type.Object({
    kind: literals(['agent-working', 'agent-outcome-unknown'] as const),
    /** The caller lacks view rights on the holding Specification or Session (#257). */
    redacted: Type.Literal(true),
  }),
]);
export type CheckoutHold = Static<typeof CheckoutHoldSchema>;

/**
 * The ended agent attempt whose work an unavailable agent option's uncommitted paths are, when its
 * journal says so: every path named is in the dirty set recorded when its last Turn settled. It was
 * `stopped` (its Turn ended without a result and it is still open), `taken-over` by the owner, or
 * `interrupted` by the owner with its work not committed (its commit failed or waits).
 * `subject` names what it worked on and `sessionId` its Session.
 */
export const AgentWorkLeftBySchema = Type.Object({
  ended: literals(['stopped', 'taken-over', 'interrupted'] as const),
  subject: Type.Object({
    specId: SpecIdSchema,
    taskId: Type.Optional(TaskIdSchema),
    title: Type.String(),
  }),
  sessionId: Type.String(),
});
export type AgentWorkLeftBy = Static<typeof AgentWorkLeftBySchema>;

/**
 * What precisely blocks an unavailable agent when the Runtime knows it as a fact rather than a
 * provider's own words, so a client says it in its own words instead of `detail`:
 *
 * - `sessions-disabled` (`provider-not-ready`): managed agent Sessions are off in this Runtime;
 * - `provider-not-enabled` (`provider-not-ready`): the provider the launch names is not enabled;
 * - `provider-limit` (`provider-not-ready`): the provider stopped its last decisive Turn on its own
 *   limit, which resets at `until`; no Turn succeeded and no newer reading shows it free since;
 * - `agent-unavailable` (`provider-not-ready`): the agent cannot start now, and the caller may not
 *   see why (`session.view-provider-limits`);
 * - `attempt-working` (`checkout-busy`): Continue while this attempt's agent still works;
 * - `attempt-outcome-unknown` (`checkout-busy`): Continue while SpecFlow cannot tell whether this
 *   attempt's agent still runs (its own Session is where to check);
 * - `holder-outcome-unknown` (`checkout-busy`): SpecFlow cannot tell whether the agent holding the
 *   checkout still runs, and neither its subject nor its Session is known; (`agent-limit`): that of
 *   every agent that takes a place.
 */
export const AGENT_UNAVAILABLE_CAUSES = [
  'sessions-disabled',
  'provider-not-enabled',
  'provider-limit',
  'agent-unavailable',
  'attempt-working',
  'attempt-outcome-unknown',
  'holder-outcome-unknown',
] as const;
export type AgentUnavailableCause = (typeof AGENT_UNAVAILABLE_CAUSES)[number];

/**
 * What the default of a start (`launch`, `session.preferred`) is worth. It never refuses a start and
 * disables no agent: the owner may always choose another one.
 *
 * - `recommended`: the default can run, and its model and usage limits are known;
 * - `default`: a default without a recommendation: something about it is not known, or it is a
 *   Session kept for its context although its provider has used its limit;
 * - `none`: nothing is preselected, `cause` says why.
 */
export const AGENT_RECOMMENDATION_STATES = ['recommended', 'default', 'none'] as const;
export type AgentRecommendationState = (typeof AGENT_RECOMMENDATION_STATES)[number];

/**
 * What a person cannot see in the choice itself:
 *
 * - `other-than-author`: a new Session with another provider than the ones that did the work this
 *   step judges;
 * - `repeated-finding`: a new Session because a finding came back after it was reported fixed.
 */
export const AGENT_RECOMMENDATION_REASONS = ['other-than-author', 'repeated-finding'] as const;
export type AgentRecommendationReason = (typeof AGENT_RECOMMENDATION_REASONS)[number];

/**
 * - `none-suitable`: only a provider that did the judged work can run now;
 * - `limits-used-up`: every agent that could run has used its limit;
 * - `none-available`: no agent of the role can run now.
 */
export const AGENT_RECOMMENDATION_CAUSES = [
  'none-suitable',
  'limits-used-up',
  'none-available',
] as const;
export type AgentRecommendationCause = (typeof AGENT_RECOMMENDATION_CAUSES)[number];

/**
 * Why a provider is not the default: it did the judged work, its limit is used up or nearly
 * (`limit-used-up`, `limit-near`), it stopped a Turn on its limit (`provider-limit`), or it is not
 * ready.
 */
export const AGENT_EXCLUSION_REASONS = [
  'author',
  'limit-used-up',
  'limit-near',
  'provider-limit',
  'not-ready',
] as const;
export type AgentExclusionReason = (typeof AGENT_EXCLUSION_REASONS)[number];

export const AgentRecommendationSchema = Type.Object({
  state: literals(AGENT_RECOMMENDATION_STATES),
  /** Only with `recommended`. */
  reason: Type.Optional(literals(AGENT_RECOMMENDATION_REASONS)),
  /** Only with `repeated-finding`: the agent runs with more effort than the work before. */
  raisedEffort: Type.Optional(Type.Literal(true)),
  /** Only with `none`. */
  cause: Type.Optional(literals(AGENT_RECOMMENDATION_CAUSES)),
  /** The providers passed over, each once. For diagnostics; `until`: when it ends, when known. */
  excluded: array(
    Type.Object({
      provider: Type.String(),
      reason: literals(AGENT_EXCLUSION_REASONS),
      until: Type.Optional(Type.String()),
    }),
  ),
  /**
   * A new Session is the default although the role has this one: its context is not carried over,
   * which a client says beside the choice.
   */
  insteadOfSession: Type.Optional(Type.String()),
});
export type AgentRecommendation = Static<typeof AgentRecommendationSchema>;

/**
 * A provider that stopped its last decisive Turn on its own limit, which resets at `until`; no Turn
 * succeeded and no newer reading shows it free since. No agent starts on it until then, nor
 * continues (`cause: provider-limit`). A used-up limit alone, without such a stop, refuses nothing.
 * Only for a caller with `session.view-provider-limits`.
 */
export const StoppedProviderSchema = Type.Object({
  provider: Type.String(),
  until: Type.Optional(Type.String()),
});
export type StoppedProvider = Static<typeof StoppedProviderSchema>;

/** An agent that cannot do the step now, with the reason and the facts that explain it. */
export const AgentUnavailableOptionSchema = Type.Object({
  kind: Type.Literal('unavailable'),
  reason: literals(AGENT_UNAVAILABLE_REASONS),
  /** What precisely blocks it, in plain words (the provider's readiness, the holder). */
  detail: Type.Optional(Type.String()),
  cause: Type.Optional(literals(AGENT_UNAVAILABLE_CAUSES)),
  /**
   * `provider-not-ready` only: the Runtime is still checking the provider (it has not finished
   * its first check since the Runtime started). It passes by itself within seconds, with nothing
   * to fix; a client reads the option again by itself instead of asking the owner to fix it.
   */
  checking: Type.Optional(Type.Literal(true)),
  /** `cause: provider-limit`: when the limit resets, as the provider reported it. */
  until: Type.Optional(Type.String()),
  /**
   * `dirty-baseline`, `baseline-changed`, `owner-work-uncommitted`, `owner-state-uncommitted`: the
   * paths (the first of `count`), checkout-relative.
   */
  paths: Type.Optional(array(Type.String())),
  count: Type.Optional(Type.Integer({ minimum: 0 })),
  /** `git-operation-in-progress`: the operation, when the refusal knows it. */
  gitOperation: Type.Optional(GitOperationSchema),
  /** `checkout-busy`: the agent attempt holding the checkout, when one does (what it works on). */
  holder: Type.Optional(CheckoutHoldSchema),
  /** `dirty-baseline`: the ended agent attempt these paths are the work of, when its journal says so. */
  leftBy: Type.Optional(AgentWorkLeftBySchema),
  /** The launch that would be used once the blocker is resolved, when one resolves. */
  launch: Type.Optional(AgentLaunchSchema),
  /** A new attempt's Session choices, as on the available option, when the launch resolves. */
  session: Type.Optional(SessionOptionsSchema),
  /** What the default of a new attempt is worth; absent for Continue and a role without agents. */
  recommendation: Type.Optional(AgentRecommendationSchema),
  /** The providers their own limit stops now, also outside the role's; absent when there is none. */
  stoppedProviders: Type.Optional(array(StoppedProviderSchema)),
  /** As on the available option: what an agent chosen by hand starts from. */
  roleAgents: Type.Optional(array(AgentLaunchSchema)),
  /**
   * What the launch leaves for the owner to choose, as on the available option: a blocker of the
   * start now (a busy checkout, the agent limit, a pending commit) does not change it.
   */
  providerRequired: Type.Optional(Type.Literal(true)),
  modelRequired: Type.Optional(Type.Literal(true)),
});

export type AgentUnavailableOption = Static<typeof AgentUnavailableOptionSchema>;

export const AgentOptionSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('available'),
    /**
     * The agent proposed for a new Session, one of the agent role's (also while `session.preferred`
     * is an existing Session); the owner may change provider and model. For Continue of an active attempt: the attempt's own agent in its own Session.
     */
    launch: AgentLaunchSchema,
    /**
     * A new attempt (Run with agent, Hand to agent): the Sessions it may work in. Absent for
     * Continue of an active attempt, which always works in its own Session.
     */
    session: Type.Optional(SessionOptionsSchema),
    /** What the default of a new attempt is worth; absent for Continue and a role without agents. */
    recommendation: Type.Optional(AgentRecommendationSchema),
    /** The providers their own limit stops now, also outside the role's; absent when there is none. */
    stoppedProviders: Type.Optional(array(StoppedProviderSchema)),
    /**
     * The role's agents in its order, the preferred one first, each with its model as its provider
     * offers it (empty when it does not): what an agent chosen by hand starts from. Absent for
     * Continue and a role without agents.
     */
    roleAgents: Type.Optional(array(AgentLaunchSchema)),
    /**
     * `unchecked`: the projection does not read the checkout (it runs no Git), so a dirty baseline is
     * not known here; `GET .../workflow/agent-execution/check` answers it, and the start judges it.
     */
    baseline: Type.Optional(Type.Literal('unchecked')),
    /**
     * No model is assigned (`launch.model` is empty): the agent settings name the provider of a
     * fresh Session without a model, or a model the provider does not offer. The owner chooses one
     * of the provider's models (`GET /api/session-providers`) before the start; a start without one
     * is refused.
     */
    modelRequired: Type.Optional(Type.Literal(true)),
    /**
     * No agent is preselected, because the agent settings name no preferred one for the role or none
     * of its agents can be proposed now (`recommendation.state` is `none`):
     * `launch.provider` and `launch.model` are empty (with `modelRequired`). The owner chooses an
     * agent and its model before the start; a start without them is refused. When no
     * enabled provider can run, also not one the role does not name, the option is `unavailable`
     * instead (`provider-not-ready`), with this flag kept.
     */
    providerRequired: Type.Optional(Type.Literal(true)),
    /**
     * The provider work mode a fresh Session of this launch runs in, with its title: Claude's `auto`
     * when the provider lists it as ready for the model (`providerModes[].modelIds`), otherwise
     * `acceptEdits`. Absent for a continued Session (it keeps its own) or while no model is assigned.
     * Informational only: the start request has no mode field (the Runtime chooses the mode when it
     * creates the Session), and no work mode approves a product CLI command; the archetype's
     * allowlist does, on the host (ADR 0026, D20).
     */
    workMode: Type.Optional(Type.Object({ providerModeId: Type.String(), title: Type.String() })),
  }),
  AgentUnavailableOptionSchema,
]);
export type AgentOption = Static<typeof AgentOptionSchema>;

/**
 * The agent attempt the active step is in (agent step execution), as the Runtime knows it: its Session, its
 * current Turn, its finish proposal and whether Continue is possible now.
 *
 * - `turn.state`: `working` (the agent runs), `stopping` (the owner stopped it; the step stays
 *   locked until its process is proven ended), `session-missing` (the attempt started but its fresh
 *   Session was never created: Continue creates it and starts the Turn, the "Retry start" action),
 *   `unknown` (its process may still run: every write in
 *   its checkout is blocked until that is known), `ended` (the Turn ended and its claim settled),
 *   `unrecorded` (this Project has no record of the attempt, because it was removed or the attempt
 *   was started in another clone, and no claim shows its agent here: nothing says whether it ran,
 *   `turnId` is empty, and the owner takes the step over; with a claim it reads as every agent);
 * - `proposal`: the agent's finish proposal: `pending` (not finalized yet), `refused` (with the
 *   reasons it was refused when applied), `finalized`.
 */
/** What an agent attempt itself changed, by what it is (see `AgentAttemptWorkSchema`). */
export const AgentAttemptChangesSchema = Type.Object({
  directory: Type.Optional(Type.String()),
  documents: array(Type.String()),
  tasks: array(Type.Object({ id: Type.String(), title: Type.String() })),
  files: array(Type.String()),
  state: array(Type.String()),
  truncated: Type.Optional(Type.Literal(true)),
});
export type AgentAttemptChanges = Static<typeof AgentAttemptChangesSchema>;

/**
 * What an agent attempt left (partial work is never rolled back, D19), Git-free:
 *
 * - `documents`: uncommitted files SpecFlow wrote only for the attempt (documents and Task files),
 *   checkout-relative; `mixed`: those someone else changed too;
 * - `tasks`: the Task drafts the attempt produced;
 * - `declared`: the changed files outside SpecFlow's folders its proposal declared;
 * - `changed`: what was uncommitted in the checkout when its last Turn ended;
 * - `commit`: its attempt commit (D15): `none` (it did not finish with its own result), `pending`,
 *   `committed` or `failed` (with the code; Retry commit is possible). Once `committed` with a
 *   commit: its `sha` (absent when every path already equalled HEAD), how many of its paths SpecFlow
 *   wrote (`documents`: documents, Task files, execution state; with `changes`, the registered
 *   documents only) and how many are the agent's declared files (`files`; with `changes`, every
 *   other file).
 * - `changes`: what the attempt itself changed, committed or not, by what it is: registered
 *   `documents`, the Task drafts it produced (`tasks`, with titles), other `files` and SpecFlow's own
 *   records (`state`: execution state, Task resources, the manifest); `directory` is the
 *   Specification's folder, checkout-relative. Absent where the Specification was not read.
 */
export const AgentAttemptWorkSchema = Type.Object({
  documents: array(Type.String()),
  mixed: array(Type.String()),
  tasks: array(Type.String()),
  declared: array(Type.String()),
  changed: Type.Optional(
    Type.Object({ paths: array(Type.String()), truncated: Type.Optional(Type.Literal(true)) }),
  ),
  commit: Type.Object({
    state: literals(['none', 'pending', 'committed', 'failed'] as const),
    code: Type.Optional(Type.String()),
    /** What Git itself said, cleaned and bounded, when it refused the commit. */
    gitMessage: Type.Optional(Type.String()),
    runs: Type.Optional(Type.Integer({ minimum: 1 })),
    sha: Type.Optional(Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' })),
    documents: Type.Optional(Type.Integer({ minimum: 0 })),
    files: Type.Optional(Type.Integer({ minimum: 0 })),
    /** The owner committed the work in place of the attempt's failed commit (ADR 0029). */
    by: Type.Optional(Type.Literal('owner')),
    /**
     * The attempt ended suspended (#328): its commit is work in progress, never finished work;
     * `work: commit` when it holds the agent's work (absent: only SpecFlow's records).
     */
    suspended: Type.Optional(
      Type.Object({
        work: Type.Optional(literals(['commit', 'set-aside', 'discard'] as const)),
        by: Type.Optional(literals(['owner', 'definition'] as const)),
      }),
    ),
    /**
     * The owner interrupted the attempt (ADR 0036): its commit is work in progress, unfinished and
     * not verified; `work: commit` when it holds the agent's work (absent: only SpecFlow's records).
     */
    interrupted: Type.Optional(
      Type.Object({ work: Type.Optional(literals(['commit', 'set-aside', 'discard'] as const)) }),
    ),
  }),
  changes: Type.Optional(AgentAttemptChangesSchema),
});
export type AgentAttemptWork = Static<typeof AgentAttemptWorkSchema>;

/**
 * Why an agent attempt's last Turn ended, from the Session's structured record of it (never its
 * text): `owner-stopped` (a stop request asked for it: the owner's Stop, Return or Take over),
 * `runtime-interrupted` (the Runtime shut down while it ran), `process-stopped` (its process stopped
 * before SpecFlow recorded how it ended), `interrupted` (it stopped before it finished for a reason
 * SpecFlow cannot attribute, e.g. the provider reported an interruption),
 * `provider-limit` (the provider refused it for a limit; `limit` says which, with when it resets
 * when the provider reported that), `provider-auth` (the provider needs signing in again),
 * `provider-error` (the provider or its process failed without a finer classification),
 * `failed` (it failed for a reason that is not the provider's, its Session says which),
 * `git-operation-in-progress` (its agent never ran: a Git operation began in the checkout while it
 * was starting; `continue` names the operation while it lasts),
 * `no-result` (the agent finished its Turn without proposing a result; not an error),
 * `native-resume-refused` (the provider refused to resume the attempt's native conversation in this
 * Turn, by the phase of its answer: the conversation may be missing or only not resumable now,
 * ADR 0036). A Turn whose outcome is not known has no cause: its state is `unknown`.
 * `stoppedBy` on `process-stopped` and `interrupted`: who ended the process, when the Session
 * recorded that (`specflow`: SpecFlow stopped it itself, `provider`: it ended on its own); the
 * Session says why.
 */
export const AGENT_TURN_END_CAUSES = [
  'owner-stopped',
  'runtime-interrupted',
  'process-stopped',
  'interrupted',
  'provider-limit',
  'provider-auth',
  'provider-error',
  'failed',
  'git-operation-in-progress',
  'no-result',
  'native-resume-refused',
] as const;
export type AgentTurnEndCause = (typeof AGENT_TURN_END_CAUSES)[number];
export const AgentTurnEndSchema = Type.Object(
  {
    cause: literals(AGENT_TURN_END_CAUSES),
    limit: Type.Optional(ProviderLimitSchema),
    stoppedBy: Type.Optional(literals(['specflow', 'provider'] as const)),
  },
  { additionalProperties: false },
);
export type AgentTurnEnd = Static<typeof AgentTurnEndSchema>;

/**
 * Why the owner cannot interrupt an agent attempt now (ADR 0036), with what to do:
 *
 * - `agent-working`: its Turn runs or is stopping (stop it and wait);
 * - `outcome-unknown`: SpecFlow cannot tell whether its process still runs (Check outcome);
 * - `write-in-progress`: a document write of its last Turn is still open (wait);
 * - `held-suspension`: its suspension waits for the owner, or its Confirm is being applied (decide);
 * - `proposal-pending`: its proposed result waits for its finalize (wait);
 * - `return-requested`: a return of it waits to apply (it applies);
 * - `attempt-commit-pending`, `attempt-commit-failed`: an attempt commit of the Specification waits
 *   (Retry commit);
 * - `checkout-busy`: another agent or a Session Turn holds the checkout (wait);
 * - `facts-unreadable`: SpecFlow cannot read what holds the checkout or what the attempt wrote (try
 *   again).
 */
export const AGENT_INTERRUPT_UNAVAILABLE_REASONS = [
  'agent-working',
  'outcome-unknown',
  'write-in-progress',
  'held-suspension',
  'proposal-pending',
  'return-requested',
  'attempt-commit-pending',
  'attempt-commit-failed',
  'checkout-busy',
  'facts-unreadable',
] as const;
export type AgentInterruptUnavailableReason = (typeof AGENT_INTERRUPT_UNAVAILABLE_REASONS)[number];

export const AgentInterruptOptionSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('available'),
    work: literals(['none', 'commit'] as const),
    count: Type.Integer({ minimum: 0 }),
    digest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  }),
  Type.Object({
    kind: Type.Literal('unavailable'),
    reason: literals(AGENT_INTERRUPT_UNAVAILABLE_REASONS),
  }),
]);
export type AgentInterruptOption = Static<typeof AgentInterruptOptionSchema>;

export const AgentAttemptViewSchema = Type.Object({
  attemptId: Type.String(),
  step: StepIdSchema,
  attempt: Type.Integer({ minimum: 1 }),
  sessionId: Type.String(),
  provider: Type.String(),
  model: Type.Optional(Type.String()),
  turn: Type.Object({
    turnId: Type.String(),
    state: literals([
      'working',
      'stopping',
      'unknown',
      'ended',
      'session-missing',
      'unrecorded',
    ] as const),
    boundAt: Type.String(),
    endedAt: Type.Optional(Type.String()),
    /**
     * Why the `ended` Turn ended, when its Session recorded that; absent when the agent proposed a
     * result in it. The cause of that stop only, never whether the provider is available now
     * (`continue` says that).
     */
    end: Type.Optional(AgentTurnEndSchema),
    /**
     * The working Turn waits for the owner: its Session has a pending question or permission
     * (`interactionId` names it in the Session), so the agent does nothing until it is answered.
     */
    waitingForOwner: Type.Optional(
      Type.Object({
        kind: literals(['question', 'permission'] as const),
        interactionId: Type.String(),
      }),
    ),
  }),
  turns: Type.Integer({ minimum: 1 }),
  /**
   * The change of its own Task the agent asks the owner to allow (ADR 0026 D24), only while it is
   * open. The attempt waits for the owner then, also once its Turn ended: the answer continues it.
   */
  taskChange: Type.Optional(AgentTaskChangeSchema),
  /**
   * The Turn ended and a message of the owner (or the answer to a change of its Task) has not
   * reached the agent: Continue passes it on, so the attempt does not wait for an answer.
   */
  ownerMessageWaits: Type.Optional(Type.Literal(true)),
  proposal: Type.Optional(
    Type.Object({
      transition: Type.String(),
      state: literals(['pending', 'refused', 'held', 'finalized'] as const),
      submittedAt: Type.String(),
      refusal: Type.Optional(
        Type.Object({
          code: Type.String(),
          message: Type.String(),
          paths: Type.Optional(array(Type.String())),
        }),
      ),
    }),
  ),
  /** Whether Continue (a new Turn of the attempt) can start now, and why not. */
  continue: AgentOptionSchema,
  /**
   * The owner's Return during the attempt (D19): `requested` while the agent's Turn may still run
   * (the Runtime stopped it; the return applies once its process is proven stopped), `refused` when
   * applying it was refused (with the reason).
   */
  returnRequest: Type.Optional(
    Type.Object({
      to: StepIdSchema,
      requestedAt: Type.String(),
      state: literals(['requested', 'refused'] as const),
      refusal: Type.Optional(Type.Object({ code: Type.String(), message: Type.String() })),
      /** While `requested`: the Turn is stopping (`sent`) or still runs (`failed`: Stop again). */
      stop: Type.Optional(literals(['sent', 'failed'] as const)),
      /** While `requested` and no Turn runs any more: it applies at the owner's next action. */
      appliesOn: Type.Optional(Type.Literal('next-action')),
    }),
  ),
  /**
   * Whether Take over (F17) is possible now: only once the agent's process is proven ended
   * (`agent-working`: its Turn runs or is stopping; `outcome-unknown`: SpecFlow cannot tell whether
   * it still runs; `return-requested`: the owner's return waits to apply; `interrupting`: the
   * owner's interrupt of the attempt has started, ADR 0036).
   */
  takeOver: Type.Union([
    Type.Object({ kind: Type.Literal('available') }),
    Type.Object({
      kind: Type.Literal('unavailable'),
      reason: literals([
        'agent-working',
        'outcome-unknown',
        'return-requested',
        'interrupting',
      ] as const),
    }),
  ]),
  /**
   * Whether the owner can interrupt the attempt now (ADR 0036: Switch agent), Git-free: `work`
   * `commit` when it left work its interrupt commits as work in progress (`count` paths), `none`
   * when it left nothing of its own; `digest` is what the interrupt names (`interruptsDigest`).
   * Whether the checkout still matches is told by `GET .../agent-execution/interrupt/check` and
   * judged by the interrupt itself.
   */
  interrupt: AgentInterruptOptionSchema,
  /** What the attempt left so far; nothing is rolled back (D19). */
  work: AgentAttemptWorkSchema,
});
export type AgentAttemptView = Static<typeof AgentAttemptViewSchema>;

export const GATE_UNSATISFIED_REASONS = [
  'no-document',
  'file-missing',
  'sections-missing',
  'unreadable',
  /**
   * `content: non-baseline`: a document of the type has every required section but still holds only
   * its initial content, and no other document meets every condition (`documentId` names it).
   */
  'content-baseline',
] as const;

/** The registry a document belongs to: the Specification or one of its Tasks (link to its documents). */
export const GateDocumentScopeSchema = Type.Union([
  Type.Object({ kind: Type.Literal('specification'), specId: SpecIdSchema }),
  Type.Object({ kind: Type.Literal('task'), specId: SpecIdSchema, taskId: TaskIdSchema }),
]);

/**
 * Where a gate looked: the Specification or one of its Tasks (link to its documents), or (`drafts`)
 * each draft Task the step owns (the failing ones are `GateStatus.drafts`).
 */
export const GateScopeSchema = Type.Union([
  Type.Object({ kind: Type.Literal('specification'), specId: SpecIdSchema }),
  Type.Object({ kind: Type.Literal('task'), specId: SpecIdSchema, taskId: TaskIdSchema }),
  Type.Object({ kind: Type.Literal('drafts'), specId: SpecIdSchema }),
]);

/** One draft Task an unsatisfied `drafts` gate refuses, and why (the gate as judged on that Task). */
export const GateDraftSchema = Type.Object({
  taskId: TaskIdSchema,
  /** The Task's title (display text), as the judged state has it: a finish's own new title too. */
  title: Type.String(),
  /** The Task's closest document (`content-baseline`: the first with every section, at its initial content). */
  documentId: Type.Optional(Type.String()),
  reason: literals(GATE_UNSATISFIED_REASONS),
  missingSections: Type.Optional(array(Type.String())),
});

/**
 * A declared `document` entry or exit gate of a step with its status now: a registered document of
 * `documentType` with a file and the `requiredSections` headings. `label` is display text: the
 * definition's own when `labelDeclared`, else derived by the Engine (not to be parsed: the structured
 * facts are `documentType` and `requiredSections`).
 */
export const DocumentGateStatusSchema = Type.Object({
  id: Type.String(),
  type: Type.Literal('document'),
  label: Type.String(),
  /** The definition declared `label`; false: the Engine derived it from the facts below. */
  labelDeclared: Type.Boolean(),
  documentType: Type.String(),
  /** The section headings the document needs, in declared order (empty: any document with a file). */
  requiredSections: array(Type.String()),
  /**
   * `non-baseline`: the document that satisfies the gate must also be past its initial content (one
   * document meets every condition together; the others of the type do not matter).
   */
  content: Type.Optional(Type.Literal('non-baseline')),
  scope: GateScopeSchema,
  status: Type.Union([Type.Literal('satisfied'), Type.Literal('unsatisfied')]),
  /** Satisfied: the document that satisfies it; `sections-missing`: the closest one. */
  documentId: Type.Optional(Type.String()),
  /** A `drafts` gate: the reason of its first failing draft. */
  reason: Type.Optional(literals(GATE_UNSATISFIED_REASONS)),
  missingSections: Type.Optional(array(Type.String())),
  /** A `drafts` gate that is unsatisfied: every draft Task that fails it, in Task id order. */
  drafts: Type.Optional(array(GateDraftSchema)),
});
export type DocumentGateStatus = Static<typeof DocumentGateStatusSchema>;

/** One open agent note an unsatisfied `notes` gate names (oldest first). */
export const GateNoteSchema = Type.Object({
  noteId: Type.String(),
  kind: literals(AGENT_NOTE_KINDS),
  title: Type.String(),
  /** The note's effective target Task; absent: the whole Specification. */
  taskId: Type.Optional(TaskIdSchema),
  /** The note is about a Task that was removed, cancelled or finished: it counts as Specification-level. */
  fallback: Type.Optional(
    Type.Object({
      reason: literals(AGENT_NOTE_FALLBACK_REASONS),
      taskId: TaskIdSchema,
      taskTitle: Type.Optional(Type.String()),
    }),
  ),
});
export type GateNote = Static<typeof GateNoteSchema>;

/**
 * A declared `notes` gate with its status now: satisfied when the Specification has no effectively
 * open agent note in `noteScope` (`specification`: about the whole Specification, a note that fell
 * back from a removed, cancelled or finished Task included; `all`: any open note). Judged on every
 * note. An unsatisfied one counts the open notes (`openCount`) and names the oldest of them (`notes`,
 * at most 20); it is fixed by resolving, rejecting or retargeting them. While note files do not read
 * back it is unsatisfied too (`unreadable`: their paths in the repository), also with none open.
 */
export const NotesGateStatusSchema = Type.Object({
  id: Type.String(),
  type: Type.Literal('notes'),
  label: Type.String(),
  labelDeclared: Type.Boolean(),
  noteScope: literals(WORKFLOW_NOTES_GATE_SCOPES),
  /** Where it looked: always the Specification (its notes). */
  scope: Type.Object({ kind: Type.Literal('specification'), specId: SpecIdSchema }),
  status: Type.Union([Type.Literal('satisfied'), Type.Literal('unsatisfied')]),
  openCount: Type.Optional(Type.Integer({ minimum: 0 })),
  notes: Type.Optional(array(GateNoteSchema)),
  unreadable: Type.Optional(array(Type.String())),
});
export type NotesGateStatus = Static<typeof NotesGateStatusSchema>;

/** A declared entry or exit gate of a step with its status now, by its `type`. */
export const GateStatusSchema = Type.Union([DocumentGateStatusSchema, NotesGateStatusSchema]);
export type GateStatus = Static<typeof GateStatusSchema>;

/** A result of the active step with the exit gates it needs (absent when it needs none). */
export const StepExitSchema = Type.Intersect([
  WorkflowTransitionSchema,
  Type.Object({ gates: Type.Optional(array(GateStatusSchema)) }),
]);
export type StepExit = Static<typeof StepExitSchema>;

export const DOCUMENT_RELATIONS = ['needed-to-finish', 'needed-to-start', 'used'] as const;
export type DocumentRelationKind = (typeof DOCUMENT_RELATIONS)[number];

/**
 * How the workflow uses one document now, from the gates of the step the run is at (its exit gates)
 * and of the step it certainly goes to next (that step's entry gates): `needed-to-finish` (an unmet
 * exit gate of the active step that applies to every result; one conditioned by `when` on only some
 * results relates nothing while unmet), `needed-to-start` (an unmet entry gate of the next step;
 * `blocksNow` says whether it refuses a start now), `used` (a satisfied gate of either). A gate
 * names the document that satisfies it or the closest one; one that found no file names every registered document of its type in its
 * scope. One entry per document: the strongest relation (in that order), then the active step's
 * gate before the next step's, in declared order.
 */
export const DocumentRelationSchema = Type.Object({
  /** The Specification or the Task whose registry holds the document. */
  scope: GateDocumentScopeSchema,
  documentId: Type.String(),
  relation: literals(DOCUMENT_RELATIONS),
  /**
   * The unmet gate refuses the action the run waits for now: the finish of the active step, or the
   * start of the next step when no step is active (`not-started`, `ready`, `blocked`). False for
   * `used`, and for the next step's entry gates while a step is active or waiting.
   */
  blocksNow: Type.Boolean(),
  /** The gate's step; `active`: the step the run is at ("this step"). */
  step: Type.Object({ id: StepIdSchema, title: Type.String(), active: Type.Boolean() }),
  gate: Type.Object({
    id: Type.String(),
    /** Display text (see `GateStatus.label`). */
    label: Type.String(),
    labelDeclared: Type.Boolean(),
    documentType: Type.String(),
    requiredSections: array(Type.String()),
    /** The required sections the document lacks (an unmet gate). */
    missingSections: Type.Optional(array(Type.String())),
  }),
});
export type DocumentRelation = Static<typeof DocumentRelationSchema>;

export const StartableStepSchema = Type.Object({
  step: WorkflowStepSchema,
  human: Type.Boolean(),
  agent: AgentOptionSchema,
  /** The step's entry gates; absent when it declares none. */
  entryGates: Type.Optional(array(GateStatusSchema)),
});

export const START_BLOCKER_KINDS = [
  'status',
  'dependencies',
  'broken',
  'definition-changed',
  'type-not-allowed',
  'definition-missing',
  'not-configured',
  'context-unresolved',
  'context-awaited',
  'gates-unsatisfied',
] as const;
export const BROKEN_REASONS = [
  'missing-folder',
  'missing-manifest',
  'unregistered-run',
  'draft-with-run',
  'cancelled-while-active',
  'position',
] as const;
/**
 * Why a context reference does not resolve. `section-not-found` / `section-ambiguous`: the document
 * exists but its `section` names no section of it, or only a last slug that several sections end in.
 */
export const CONTEXT_ISSUE_REASONS = [
  'not-registered',
  'not-found',
  'section-not-found',
  'section-ambiguous',
] as const;
/** The context entry kinds that can be a process artifact (every reference, not `instructions`). */
const ARTIFACT_CONTEXT_KINDS = TASK_CONTEXT_KINDS.filter(
  (kind): kind is Exclude<(typeof TASK_CONTEXT_KINDS)[number], 'instructions'> =>
    kind !== 'instructions',
);

/** Why the next step cannot start. `message` of the kinds that carry one is display-only. */
export const StartBlockerSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('status'),
    status: literals(['draft', 'on-hold', 'cancelled'] as const satisfies readonly Exclude<
      TaskStatus,
      'ready'
    >[]),
  }),
  Type.Object({
    kind: Type.Literal('dependencies'),
    waitingFor: array(TaskIdSchema),
    unsatisfiable: array(TaskIdSchema),
  }),
  Type.Object({ kind: Type.Literal('broken'), reason: literals(BROKEN_REASONS) }),
  Type.Object({ kind: Type.Literal('definition-changed'), pinned: WorkflowPinSchema }),
  Type.Object({ kind: Type.Literal('type-not-allowed'), message: text() }),
  Type.Object({ kind: Type.Literal('definition-missing'), message: text() }),
  Type.Object({ kind: Type.Literal('not-configured'), message: text() }),
  Type.Object({
    kind: Type.Literal('context-unresolved'),
    entries: array(
      Type.Object({
        index: Type.Integer({ minimum: 0 }),
        kind: literals(TASK_CONTEXT_KINDS),
        reason: literals(CONTEXT_ISSUE_REASONS),
      }),
    ),
  }),
  /** Required process artifacts (`artifact: true`) that do not exist yet: expected, not stale. */
  Type.Object({
    kind: Type.Literal('context-awaited'),
    entries: array(
      Type.Object({
        index: Type.Integer({ minimum: 0 }),
        kind: literals(ARTIFACT_CONTEXT_KINDS),
      }),
    ),
  }),
  /** The unsatisfied entry gates of the step a start would activate. */
  Type.Object({ kind: Type.Literal('gates-unsatisfied'), gates: array(GateStatusSchema) }),
]);

/** A continuation decision's launch: the agent and the Session the workflow prefers for it. */
export const LaunchSchema = Type.Object({
  archetype: Type.String(),
  provider: Type.String(),
  model: Type.String(),
  effort: Type.Optional(Type.String()),
  session: SessionSelectionSchema,
});

export const ATTENTION_REASONS = [
  'owner-action',
  'human-step',
  'archetype-missing',
  'provider-not-chosen',
  'model-missing',
  'session-unavailable',
  'tasks-stuck',
  'task-escalated',
] as const;
export const LAUNCH_BLOCKERS = [
  'archetype-missing',
  'provider-not-chosen',
  'model-missing',
  'session-unavailable',
] as const;

/** Why an open Task keeps a stuck Specification from finishing (`tasks-stuck`). */
export const BLOCKING_TASK_CAUSES = [
  'draft',
  'on-hold',
  'broken',
  'dependency-unsatisfiable',
] as const;
export const BlockingTaskSchema = Type.Object({
  taskId: TaskIdSchema,
  cause: literals(BLOCKING_TASK_CAUSES),
});

/**
 * Why a Task is open: the blocking causes, and `active` (an attempt runs), `waiting` (ready, waits
 * for open dependencies) and `ready` (can start or continue now). Mirrors the Engine's list.
 */
export const OPEN_TASK_CAUSES = [...BLOCKING_TASK_CAUSES, 'active', 'waiting', 'ready'] as const;
export const OpenTaskSchema = Type.Object({
  taskId: TaskIdSchema,
  cause: literals(OPEN_TASK_CAUSES),
});
export type OpenTask = Static<typeof OpenTaskSchema>;

/**
 * An open decision request (#328 S2) a completion of the Specification waits for
 * (`decisions-open`, `WORKFLOW_DECISIONS_OPEN`): the note, its title and its phase.
 */
export const OpenDecisionSchema = Type.Object({
  noteId: Type.String({ minLength: 1, maxLength: 64 }),
  title: text(200),
  phase: Type.Union([Type.Literal('awaiting-owner'), Type.Literal('awaiting-execution')]),
});
export type OpenDecision = Static<typeof OpenDecisionSchema>;

/**
 * An open note nobody accounted for, which a completion of the Specification waits for
 * (`notes-open`, `WORKFLOW_NOTES_OPEN`) unless the workflow allows open notes
 * (`openNotesAtCompletion`); one postponed for later too.
 */
export const OpenNoteSchema = Type.Object({
  noteId: Type.String({ minLength: 1, maxLength: 64 }),
  title: text(200),
});
export type OpenNote = Static<typeof OpenNoteSchema>;

/**
 * Why a note file that reads by itself cannot be used, for a client's own words: the file of its
 * note is missing, changes it follows are missing (`files` names them), or the changes of the note
 * follow each other in a circle.
 */
export const NoteFileCauseSchema = Type.Object(
  {
    code: Type.Union([
      Type.Literal('note-missing'),
      Type.Literal('changes-missing'),
      Type.Literal('circle'),
    ]),
    files: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false },
);
export type NoteFileCause = Static<typeof NoteFileCauseSchema>;

/**
 * An agent note file that does not read back: its note, its path in the repository, and why. Without
 * `cause`, `reason` holds the technical detail of the parser or the schema.
 */
export const NoteFileProblemSchema = Type.Object({
  noteId: Type.String({ minLength: 1, maxLength: 64 }),
  path: Type.String(),
  reason: Type.String(),
  cause: Type.Optional(NoteFileCauseSchema),
});
export type NoteFileProblem = Static<typeof NoteFileProblemSchema>;

/**
 * A checkpoint the owner's decision may return the Specification to (#328 S2): a declared return of
 * its pinned workflow that its run reached (the rule of a return), with the step's title, the
 * return's label and whether it needs a reason.
 */
export const DecisionReturnSchema = Type.Object({
  step: StepIdSchema,
  title: Type.String(),
  label: Type.Optional(Type.String()),
});
export type DecisionReturn = Static<typeof DecisionReturnSchema>;

/**
 * The decision-request facts of the Specification (#328 S2), for every subject of it while its run
 * has not ended and its pinned workflow is unchanged: the checkpoints a decision may return to
 * (`returns`, also what an agent may recommend), who would carry out a decision in place made now
 * (`carrier`) and the decided requests with who carries each out (`requests`, oldest first).
 */
export const DecisionFactsSchema = Type.Object({
  returns: array(DecisionReturnSchema),
  carrier: DecisionCarrierSchema,
  requests: Type.Array(
    Type.Object({
      noteId: AgentNoteIdSchema,
      title: Type.String(),
      decisionId: AgentNoteEventIdSchema,
      carrier: DecisionCarrierSchema,
    }),
  ),
});
export type DecisionFacts = Static<typeof DecisionFactsSchema>;

/**
 * How a finish's own input closes an open Task: `left-out` (a draft of the producing step its Task
 * list leaves out) or `decision` (a `taskDecisions` entry cancels it). Mirrors the Engine's list.
 */
export const FINISH_CLOSURES = ['left-out', 'decision'] as const;
export const ClosableTaskSchema = Type.Object({
  taskId: TaskIdSchema,
  by: literals(FINISH_CLOSURES),
});
export type ClosableTask = Static<typeof ClosableTaskSchema>;

/**
 * A Task that keeps the Specification out of a wait step: a `draft`, or `escalated` (on hold by its
 * own escalation), after the transition's own effects. `settledBy` is what decides it: the owner
 * approves or cancels a draft and resumes or cancels an escalated Task (a Specification step's
 * finish may carry the same decisions as `taskDecisions`), and `leave-out` is a draft of the
 * finished step its Task list leaves out. Empty while a change of the Task's documents is pending.
 * Mirrors the Engine's lists.
 */
export const UNDECIDED_TASK_CAUSES = ['draft', 'escalated'] as const;
export const TASK_SETTLEMENTS = ['approve', 'resume', 'cancel', 'leave-out'] as const;
export const UndecidedTaskSchema = Type.Object({
  taskId: TaskIdSchema,
  cause: literals(UNDECIDED_TASK_CAUSES),
  settledBy: array(literals(TASK_SETTLEMENTS)),
});
export type UndecidedTask = Static<typeof UndecidedTaskSchema>;

/**
 * A Task decision of a result that waits for Confirm, refused by the Task as it is now: `status` is
 * what the result proposes, `current` the Task's status. `status`: the Task cannot go from one to the
 * other (it was cancelled, for example); `ended`: its work ended; `active-attempt`: a step of it is
 * being worked on; `held-again`: the Task was put on hold again after the result, which decides an
 * earlier hold; `missing`: the Task cannot be read (no `current`). Mirrors the Engine's lists.
 */
export const CONFLICTING_DECISION_CAUSES = [
  'status',
  'ended',
  'active-attempt',
  'held-again',
  'missing',
] as const;
export const ConflictingDecisionSchema = Type.Object({
  taskId: TaskIdSchema,
  status: literals(['ready', 'on-hold', 'cancelled'] as const),
  current: Type.Optional(literals(['draft', 'ready', 'on-hold', 'cancelled'] as const)),
  cause: literals(CONFLICTING_DECISION_CAUSES),
});
export type ConflictingDecision = Static<typeof ConflictingDecisionSchema>;

/**
 * Why a subject needs a person: the continuation reasons, then `task-broken`,
 * `definition-changed`, `on-hold-blocking` (a Task on hold that holds up progress now: `blocks`)
 * and the start blockers of an approved Task that has not started that a person fixes.
 * `task-escalated` is on the Specification (its wait step) or, when no Specification item names
 * the escalated Task and no Specification work step decides it, on the Task itself. It is on the Task
 * at such a step too once the owner answered the decision request of the attempt that escalated and
 * no agent works on the step, and never while a result that waits for Confirm decides the Task. Never inferred from a status name.
 */
export const ATTENTION_ITEM_REASONS = [
  ...ATTENTION_REASONS,
  'task-broken',
  'wait-ready-to-settle',
  'wait-transition-missing',
  'definition-changed',
  'on-hold-blocking',
  'context-unresolved',
  'dependency-unsatisfiable',
  'type-not-allowed',
  'definition-missing',
  'entry-gate-unsatisfied',
  /** An agent's result waits for the owner's Confirm or Reject (D17): `confirmationAttempt`. */
  'awaiting-confirmation',
  /**
   * Decision requests wait for the owner (#328 S2): `notes`, oldest first. At most one decision item
   * per Specification, beside its workflow item; non-blocking.
   */
  'decision-required',
  /**
   * Nothing waits for the owner, but carrying a decision out is left to them (its `carrier` is
   * `owner`): `notes`, oldest first.
   */
  'decision-unexecuted',
  /**
   * The step the Specification is at completes it, and open notes nobody accounted for hold that
   * (`WORKFLOW_NOTES_OPEN`): `notes`, oldest first. Beside its workflow item.
   */
  'notes-open',
  /**
   * Files of the Specification's agent notes do not read back (`noteFiles`), at any step. They hold
   * its completion only (`WORKFLOW_STATE_CORRUPT`). At most one, beside its workflow item.
   */
  'notes-unreadable',
  /**
   * The findings of the run repeat (`findingSignals`, ADR 0040). At most one per run, beside its
   * workflow item; non-blocking.
   */
  'findings-repeat',
] as const;
/** The one action an item offers; a client maps it to its command or page. */
export const ATTENTION_ACTIONS = [
  'start-step',
  'return-to-step',
  'reevaluate-wait',
  'configure-archetype',
  'review-tasks',
  'restore-task',
  'confirm-definition',
  'edit-context',
  'edit-dependencies',
  'open-project-settings',
  'cancel-task',
  /** Resume the Task on hold the item is about (`on-hold → ready`). */
  'resume-task',
  'satisfy-gate',
  /** Confirm, or reject, the agent's result that waits for the owner (`awaiting-confirmation`). */
  'confirm-result',
  'reject-result',
  /** Open the decision request the item names first (decide it there). */
  'open-decision',
  /** Start an agent that carries the decision out. */
  'carry-out-decision',
  /** Read the findings that repeat and decide how to go on. */
  'review-findings',
  /** Read the result that sent the work back; the run has no findings to open. */
  'view-result',
  /** Open the Specification's notes that need the owner. */
  'review-notes',
] as const;

/**
 * `on-hold-blocking`: what the held Task holds up now; at least one is set. `taskIds`: the open
 * Tasks that wait on it directly (their `dependencyWait.waitingFor` names it), in id order.
 * `finish`: the Specification's active step whose finish to `completed` it refuses (`tasks-open`),
 * which Close needs. Mirrors the Engine's `HeldTaskBlocks`.
 */
export const HeldTaskBlocksSchema = Type.Union([
  Type.Object({
    taskIds: Type.Array(TaskIdSchema, { minItems: 1, maxItems: 1000 }),
    finish: Type.Optional(StepIdSchema),
  }),
  Type.Object({ finish: StepIdSchema }),
]);

/**
 * A subject a person has to act on, derived on every read and never stored: the reason (a stable
 * code), who has to act, the one action it offers and a display-only English `message`.
 */
export const WorkflowAttemptRefSchema = Type.Object(
  { step: StepIdSchema, attempt: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);

export const WorkflowAttentionItemSchema = Type.Object({
  subject: WorkflowSubjectSchema,
  /** Absent when no step resolves (a broken Task, an unknown task type). */
  step: Type.Optional(StepIdSchema),
  stepTitle: Type.Optional(Type.String()),
  waitAttempt: Type.Optional(WorkflowAttemptRefSchema),
  /** `awaiting-confirmation`: the attempt whose result waits for the owner. */
  confirmationAttempt: Type.Optional(WorkflowAttemptRefSchema),
  /** `awaiting-confirmation`: the owner answered, and the answer could not be applied. */
  answer: Type.Optional(Type.Literal('needs-review')),
  reason: literals(ATTENTION_ITEM_REASONS),
  actor: literals(['owner', 'agent'] as const),
  action: literals(ATTENTION_ACTIONS),
  /** An alternative to `action` (for example `cancel-task`). */
  secondaryAction: Type.Optional(literals(ATTENTION_ACTIONS)),
  message: text(4000),
  /**
   * `task-escalated` on the Specification, `tasks-stuck` (the Tasks to resolve),
   * `dependency-unsatisfiable`.
   */
  taskIds: Type.Optional(array(TaskIdSchema)),
  /** `dependency-unsatisfiable` with `restore-task`: the broken Tasks among `taskIds`. */
  brokenTaskIds: Type.Optional(array(TaskIdSchema)),
  /** `tasks-stuck`: why each Task of `taskIds` blocks. */
  blocking: Type.Optional(array(BlockingTaskSchema)),
  /** `on-hold-blocking`: what the held Task holds up (`step` is then the finish step, if any). */
  blocks: Type.Optional(HeldTaskBlocksSchema),
  /**
   * `decision-required`, `decision-unexecuted`: the decision requests, oldest first;
   * `notes-open`: the open notes that hold the completion, oldest first.
   */
  notes: Type.Optional(
    Type.Array(
      Type.Object({ noteId: Type.String({ minLength: 1, maxLength: 64 }), title: text(200) }),
    ),
  ),
  /** `notes-unreadable`: the files (paths in the repository) and why each does not read back. */
  noteFiles: Type.Optional(Type.Array(NoteFileProblemSchema)),
  /** `findings-repeat`: the patterns that repeat. */
  findingSignals: Type.Optional(Type.Array(FindingSignalSchema)),
  archetype: Type.Optional(Type.String()),
  provider: Type.Optional(Type.String()),
  blocker: Type.Optional(literals(LAUNCH_BLOCKERS)),
  suggestion: Type.Optional(LaunchSchema),
});
export type WorkflowAttentionItem = Static<typeof WorkflowAttentionItemSchema>;

/**
 * What a saved answer to an agent's result waits for: the Turn of the agent that works in the checkout
 * (`agent-turn-unknown`: whether it still works is not known), the end of an unfinished Git operation,
 * or the commit of a finished attempt of the Specification, which has not run or failed.
 */
export const RESULT_ANSWER_WAITS = [
  'agent-turn',
  'agent-turn-unknown',
  'git-operation',
  'attempt-commit',
] as const;

const ANSWER_FACTS = {
  decision: literals(['confirm', 'reject'] as const),
  /** The request that gave the answer; its withdrawal names it. */
  requestId: Type.String({ minLength: 1, maxLength: 100 }),
  savedAt: Type.String(),
  /** A Reject: what the owner wrote. */
  feedback: Type.Optional(Type.String({ maxLength: 20_000 })),
};

/** What refused an answer: its code and the Engine's sentence. */
export const AnswerRefusalSchema = Type.Object({ code: text(100), message: text(4000) });

/**
 * It is applied by itself. Without `waitsFor` it is applied next; `reason`: what refused it when it was
 * tried last (another SpecFlow operation, such as a commit of its Task's documents that failed).
 */
export const SavedAnswerSchema = Type.Object({
  ...ANSWER_FACTS,
  state: Type.Literal('saved'),
  waitsFor: Type.Optional(literals(RESULT_ANSWER_WAITS)),
  reason: Type.Optional(AnswerRefusalSchema),
});
export type SavedAnswer = Static<typeof SavedAnswerSchema>;

/**
 * The owner's answer to an agent's result while it is not applied (ADR 0049): given while an agent
 * worked in the checkout and `saved`, or it could not be applied and the result waits for the owner
 * again (`needs-review`, `reason`: the refusal). An answer that was applied is not here: the subject
 * moved on. A client that offers the `feedback` again after a withdrawal takes it from here before it
 * sends the withdrawal: the response may be lost, and a second withdrawal does not return it.
 */
export const ResultAnswerSchema = Type.Union([
  SavedAnswerSchema,
  Type.Object({
    ...ANSWER_FACTS,
    state: Type.Literal('needs-review'),
    reason: AnswerRefusalSchema,
  }),
]);
export type ResultAnswer = Static<typeof ResultAnswerSchema>;

export const WORKFLOW_ATTENTION_REASONS = ['tasks-stuck', 'task-escalated'] as const;

export const WorkflowPositionSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('not-started'),
    preview: PinPreviewSchema,
    next: StartableStepSchema,
  }),
  Type.Object({ kind: Type.Literal('ready'), next: StartableStepSchema }),
  Type.Object({
    kind: Type.Literal('active'),
    step: WorkflowStepSchema,
    attempt: Type.Object({
      number: Type.Integer({ minimum: 1 }),
      startedAt: Type.String(),
      actor: WorkflowActorSchema,
      /** The owner's attempt started by taking over the step's previous agent attempt (Take over). */
      takenOverFrom: Type.Optional(Type.Object({ attempt: Type.Integer({ minimum: 1 }) })),
      /** The agent's attempt started by the owner handing their attempt to it (Hand to agent). */
      handedOverFrom: Type.Optional(Type.Object({ attempt: Type.Integer({ minimum: 1 }) })),
      /**
       * The attempt continues the step's previous attempt, which the owner interrupted (ADR 0036):
       * derived from the run's records (the record just before it).
       */
      continuesFrom: Type.Optional(Type.Object({ attempt: Type.Integer({ minimum: 1 }) })),
    }),
    /**
     * What finishes the step, for everyone whoever runs the attempt: each result with where it
     * goes and the exit gates it needs (a gate's `when` names its results), evaluated now. Who may
     * finish, and whether a result can be taken now, is `actions.finish`.
     */
    exits: array(StepExitSchema),
  }),
  /**
   * An agent's result waits for the owner's Confirm or Reject (D17, `actions.confirm`,
   * `actions.reject`): the attempt that ended, the agent's proposal (its result with where it goes
   * and the exit gates it needs now, its feedback and artifacts), and what Confirm applies besides
   * taking the transition: `approvesDrafts`, the drafts `approve-draft-tasks` approves (as they are
   * now, in id order), and the agent's `taskDecisions`; `confirmsDigest` pins exactly that.
   */
  Type.Object({
    kind: Type.Literal('awaiting-confirmation'),
    step: WorkflowStepSchema,
    attempt: Type.Object({
      number: Type.Integer({ minimum: 1 }),
      startedAt: Type.String(),
      endedAt: Type.Optional(Type.String()),
      actor: WorkflowActorSchema,
    }),
    proposal: Type.Object({
      transition: StepExitSchema,
      feedback: Type.Optional(text()),
      artifacts: array(Type.String()),
    }),
    confirms: Type.Object({
      approvesDrafts: Type.Optional(array(TaskIdSchema)),
      taskDecisions: Type.Optional(
        array(
          Type.Object({
            taskId: TaskIdSchema,
            status: literals(['ready', 'on-hold', 'cancelled'] as const),
            reason: Type.Optional(Type.String()),
          }),
        ),
      ),
    }),
    /**
     * The digest of `confirms` with the content revision of each draft's manifest and documents as read: the Confirm request names
     * it (`confirmsDigest`), and is refused `WORKFLOW_CONFIRMATION_CHANGED` when it changed since.
     */
    confirmsDigest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
    /**
     * The owner's answer that is not applied. While it is `saved` nothing waits for the owner: there
     * is no attention item and `actions.withdrawAnswer` is offered in place of `confirm` and `reject`.
     */
    answer: Type.Optional(ResultAnswerSchema),
    /**
     * The owner's messages to the agent of the attempt that were never delivered before it finished
     * (ADR 0026, D23), in the order sent; added by the Runtime. A client lists them before the owner
     * decides and offers to send them back with Reject (the step's next attempt gets them).
     */
    notDelivered: Type.Optional(array(Type.String({ maxLength: 4000 }))),
  }),
  Type.Object({
    kind: Type.Literal('waiting'),
    step: WorkflowStepSchema,
    blockingTasks: Type.Object({ count: Type.Integer({ minimum: 0 }), ids: array(TaskIdSchema) }),
    totalTasks: Type.Integer({ minimum: 0 }),
    attention: Type.Optional(
      Type.Object({
        reason: literals(WORKFLOW_ATTENTION_REASONS),
        taskIds: Type.Optional(array(TaskIdSchema)),
        /** `tasks-stuck`: why each Task of `taskIds` blocks (Now's explanation). */
        blocking: Type.Optional(array(BlockingTaskSchema)),
      }),
    ),
  }),
  Type.Object({
    kind: Type.Literal('blocked'),
    blockers: array(StartBlockerSchema),
    preview: Type.Optional(PinPreviewSchema),
    next: Type.Optional(StartableStepSchema),
  }),
  Type.Object({
    kind: Type.Literal('terminal'),
    outcome: TerminalOutcomeSchema,
    /** An abandoned run: who ended it, when and why (the reason is the owner's text). */
    abandonment: Type.Optional(
      Type.Object({ at: Type.String(), reason: text(2000), actor: WorkflowActorSchema }),
    ),
  }),
]);

export const HandoffSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('transition'),
    from: Type.Object({
      step: StepIdSchema,
      attempt: Type.Integer({ minimum: 1 }),
      /** The step's title (display text). */
      title: Type.String(),
      /** When the attempt ended and who finished it, where recorded. */
      at: Type.Optional(Type.String()),
      actor: Type.Optional(WorkflowActorSchema),
    }),
    transition: Type.String(),
    /** The display label of the transition taken, when the definition gives one. */
    label: Type.Optional(Type.String()),
    result: Type.Optional(Type.String()),
    /** What the result said about the work the step judged; absent when it said nothing. */
    verdict: TransitionVerdictSchema,
    feedback: Type.Optional(text()),
    artifacts: array(Type.String()),
  }),
  Type.Object({ kind: Type.Literal('return'), at: Type.String(), feedback: Type.Optional(text()) }),
]);

const ATTEMPT_COMMIT_WAIT_REASON = Type.Union([
  Type.Literal('attempt-commit-pending'),
  Type.Literal('attempt-commit-failed'),
  /**
   * An agent's suspension with uncommitted work waits for the owner (#328): on a start (no new
   * attempt in that checkout) and on the held attempt's Return. Never on Confirm or Reject.
   */
  Type.Literal('held-suspension'),
]);

/**
 * With Git on, an agent attempt of the Specification waits for its own commit: it has not run yet
 * (`attempt-commit-pending`) or failed (`attempt-commit-failed`, with its `code`). Every workflow
 * write of the Specification is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` until it ran, so every
 * action that writes carries it as `unavailable`; the projection's `attemptCommit` names the attempt.
 */
const AttemptCommitWaitSchema = Type.Object(
  { reason: ATTEMPT_COMMIT_WAIT_REASON, code: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

/** The attempt whose commit waits, for the subject's notice and Retry commit. */
export const AttemptCommitHoldSchema = Type.Object(
  {
    reason: ATTEMPT_COMMIT_WAIT_REASON,
    code: Type.Optional(Type.String()),
    /** What Git itself said, cleaned and bounded, when it refused the commit. */
    gitMessage: Type.Optional(Type.String()),
    attemptId: Type.String(),
    /** The attempt's subject: Retry commit is its `.../workflow/attempt-commit/retry`. */
    subject: Type.Object(
      { specId: SpecIdSchema, taskId: Type.Optional(TaskIdSchema) },
      { additionalProperties: false },
    ),
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
    /** The step's title when the attempt finished (display text). */
    stepTitle: Type.String(),
    /**
     * The post action that waits: a discard's `work-snapshot` (ADR 0037; Retry discard) before the
     * `attempt-commit` (Retry commit).
     */
    action: Type.Optional(AttemptWaitActionSchema),
  },
  { additionalProperties: false },
);
export type AttemptCommitHold = Static<typeof AttemptCommitHoldSchema>;

/** Most paths a {@link HeldSuspensionSchema} names (`count` is their total). */
export const HELD_SUSPENSION_PATHS_MAX = 50;

/**
 * The agent's suspension of the step with uncommitted work, held for the owner inside its open
 * attempt (#328): the escalating transition it proposed (`transition`, its `feedback` the reason),
 * the work its Confirm commits as work in progress (`paths`, sorted, at most
 * {@link HELD_SUSPENSION_PATHS_MAX}; `count` in all) and `confirmsDigest`, which a Confirm names so
 * it decides exactly what the owner was shown. Reject refuses it and the same attempt continues.
 */
export const HeldSuspensionSchema = Type.Object(
  {
    attemptId: Type.String(),
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
    stepTitle: Type.String(),
    transition: StepExitSchema,
    feedback: Type.Optional(Type.String()),
    heldAt: Type.String(),
    paths: Type.Array(Type.String({ minLength: 1 }), { maxItems: HELD_SUSPENSION_PATHS_MAX }),
    count: Type.Integer({ minimum: 0 }),
    confirmsDigest: Type.String({ minLength: 1 }),
    /**
     * What the agent proposed for its work (`workflow finish --work`): the owner's Confirm starts
     * from it and the owner may choose another. Absent: the agent proposed none (commit).
     */
    proposedWork: Type.Optional(
      Type.Union([Type.Literal('commit'), Type.Literal('set-aside'), Type.Literal('discard')]),
    ),
    /**
     * What Confirm also changes in the findings of the run (ADR 0040), in the shape of
     * `findings.pending`: new findings with the id they get, and changes of findings still open. Until
     * then none of it is in effect, and Reject drops it. Absent: Confirm changes no finding.
     */
    findings: Type.Optional(Type.Array(FindingChangeSchema, { minItems: 1 })),
  },
  { additionalProperties: false },
);
export type HeldSuspension = Static<typeof HeldSuspensionSchema>;

/**
 * Confirm or Reject of an agent's result waiting for the owner, naming the attempt. `unavailable`
 * (Git on): an agent attempt's commit waits (the decision is refused
 * `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` until it ran).
 */
const AgentResultRejectSchema = Type.Object(
  {
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
    unavailable: Type.Optional(AttemptCommitWaitSchema),
  },
  { additionalProperties: false },
);

/**
 * As {@link AgentResultRejectSchema}; Confirm alone also waits (`tasks-undecided`) when the result
 * enters a wait step and Tasks would stay undecided there: refused `WORKFLOW_TASKS_UNDECIDED` until
 * the owner decided them. `task-decisions-conflict` comes first: a Task changed since and refuses the
 * result's decision about it (a decision already in effect is no conflict). Reject stays possible.
 */
const AgentResultConfirmSchema = Type.Object(
  {
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
    unavailable: Type.Optional(
      Type.Union([
        AttemptCommitWaitSchema,
        Type.Object(
          {
            reason: Type.Literal('tasks-undecided'),
            undecidedTasks: array(UndecidedTaskSchema),
          },
          { additionalProperties: false },
        ),
        Type.Object(
          {
            reason: Type.Literal('task-decisions-conflict'),
            conflictingDecisions: array(ConflictingDecisionSchema),
          },
          { additionalProperties: false },
        ),
      ]),
    ),
  },
  { additionalProperties: false },
);

export const WorkflowActionsSchema = Type.Object({
  start: Type.Optional(
    Type.Object({
      step: StepIdSchema,
      firstStart: Type.Boolean(),
      /** First Task start: send it back with the start so a changed workflow is refused. */
      expectedWorkflowRevision: Type.Optional(Type.String()),
      /** An agent attempt's commit waits: refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` until it ran. */
      unavailable: Type.Optional(AttemptCommitWaitSchema),
    }),
  ),
  finish: Type.Optional(
    Type.Object({
      step: StepIdSchema,
      attempt: Type.Integer({ minimum: 1 }),
      transitions: array(
        Type.Intersect([
          WorkflowTransitionSchema,
          Type.Object({
            /**
             * Refused now: a Task document change is pending, Tasks are open (`tasks-open`: a
             * Specification transition to `terminal completed`, `openTasks` names them), Tasks are
             * undecided (`tasks-undecided`: a Specification transition into a wait step,
             * `undecidedTasks` names them), an exit gate does not hold, or the transition passes the
             * judged work while blocking findings the step raised are open (`findings-open`,
             * `openFindings` names them), or agent note files do not read back (`notes-unreadable`: a
             * Specification transition to `terminal completed`; the attention item of that name has
             * the files).
             */
            unavailable: Type.Optional(
              Type.Union([
                Type.Literal('task-document-change'),
                Type.Literal('tasks-open'),
                Type.Literal('decisions-open'),
                Type.Literal('notes-unreadable'),
                Type.Literal('notes-open'),
                Type.Literal('tasks-undecided'),
                Type.Literal('gate-unsatisfied'),
                Type.Literal('findings-open'),
              ]),
            ),
            /** For `tasks-open`: every open Task and why it is open, in id order. */
            openTasks: Type.Optional(array(OpenTaskSchema)),
            /**
             * A transition to `terminal completed` while decision requests are open (#328 S2):
             * every one of them, in the Notes page's order (waiting for the owner first, oldest
             * first). Set with `unavailable: decisions-open` (or with `tasks-open`, which wins).
             */
            openDecisions: Type.Optional(Type.Array(OpenDecisionSchema)),
            /**
             * A transition to `terminal completed` while notes nobody accounted for are open: every
             * one of them, oldest first. Set with `unavailable: notes-open` (or with
             * `tasks-open`, `decisions-open` or `notes-unreadable`, which win). Without it, the workflow allows them
             * (`openNotesAtCompletion`) and they stay open.
             */
            openNotes: Type.Optional(Type.Array(OpenNoteSchema)),
            /** For `tasks-undecided`: every undecided Task and what decides it, in id order. */
            undecidedTasks: Type.Optional(array(UndecidedTaskSchema)),
            /**
             * For `tasks-open` and `tasks-undecided`: the finish's own input (its Task list,
             * `taskDecisions`, effects) can close every open Task, or decide every undecided one, so
             * it may still be accepted; absent when a Task stays so whatever the finish sends.
             */
            resolvableByFinish: Type.Optional(Type.Literal(true)),
            /** With `tasks-open` and `resolvableByFinish`: how the finish closes each open Task. */
            closableTasks: Type.Optional(array(ClosableTaskSchema)),
            /**
             * For `tasks-open` and `tasks-undecided`: those Tasks with a pending document change, in
             * id order. No finish closes or decides them until the change is saved (`WORKFLOW_TASK_BUSY`).
             */
            documentChangePending: Type.Optional(array(TaskIdSchema)),
            /**
             * A transition that passes the judged work: the open blocking findings the step raised,
             * by id. The finish's own `findings` may settle them (ADR 0040).
             */
            openFindings: Type.Optional(Type.Array(FindingIdSchema)),
            /** The exit gates that apply to the transition; absent when none do. */
            gates: Type.Optional(array(GateStatusSchema)),
          }),
        ]),
      ),
      /**
       * A step that produces Tasks: the drafts it owns (any earlier attempt of this step) as
       * unchanged proposals. A finish lists the ones to keep; an owned draft left out is cancelled.
       * Drafts created by hand or by another step are never affected.
       */
      drafts: Type.Optional(
        array(
          Type.Object({
            id: TaskIdSchema,
            title: Type.String(),
            summary: Type.Optional(Type.String()),
            type: Type.String(),
            dependsOn: Type.Optional(array(TaskIdSchema)),
          }),
        ),
      ),
      /** As `start.unavailable`. */
      unavailable: Type.Optional(AttemptCommitWaitSchema),
    }),
  ),
  /**
   * The agent's result that waits for the owner (`awaiting-confirmation`): Confirm applies it.
   * `unavailable` (Git on): the attempt's own commit has not run yet (`attempt-commit-pending`) or
   * failed (`attempt-commit-failed`, with its `code`; retry the commit first); Confirm is refused
   * `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` until it ran.
   */
  confirm: Type.Optional(AgentResultConfirmSchema),
  /**
   * Reject returns the run to that step with the owner's feedback as its handoff; `unavailable`
   * exactly as for `confirm` (Reject is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` meanwhile).
   */
  reject: Type.Optional(AgentResultRejectSchema),
  /** While the owner's answer is saved, in place of `confirm` and `reject`: take it back. */
  withdrawAnswer: Type.Optional(
    Type.Object(
      {
        step: StepIdSchema,
        attempt: Type.Integer({ minimum: 1 }),
        requestId: Type.String({ minLength: 1, maxLength: 100 }),
      },
      { additionalProperties: false },
    ),
  ),
  /**
   * Hand to agent: the active attempt is the owner's and the step's executors include an agent.
   * `POST .../workflow/agent-execution` with `expected: { step, attempt, handOver: true }` ends the
   * owner's attempt and starts the agent's next attempt of the step. `agent` is the agent that would
   * run, or why none can, as for a start (`baseline: unchecked`: the owner's uncommitted work,
   * `owner-work-uncommitted`, is answered by `GET .../agent-execution/check`).
   */
  handToAgent: Type.Optional(
    Type.Object(
      { step: StepIdSchema, attempt: Type.Integer({ minimum: 1 }), agent: AgentOptionSchema },
      { additionalProperties: false },
    ),
  ),
  return: Type.Optional(
    Type.Object({
      targets: array(
        Type.Object({
          step: StepIdSchema,
          title: Type.String(),
          label: Type.Optional(Type.String()),
          feedback: Type.Union([Type.Literal('required'), Type.Literal('optional')]),
          /** The step drafts Tasks (`produces: tasks`) and an agent may do it: new Tasks are added by returning to it. */
          producesTasks: Type.Optional(Type.Literal(true)),
        }),
      ),
      /** As `start.unavailable`. */
      unavailable: Type.Optional(AttemptCommitWaitSchema),
    }),
  ),
});

export const TASK_ACTION_UNAVAILABLE_REASONS = [
  'status',
  'ended',
  'cancelled',
  'active-attempt',
  'started',
  'has-dependents',
  'task-document-change',
  'unregistered-files',
  'broken',
  'specification-ended',
  /** An agent attempt of the Specification waits for its own commit (`attemptCommit`). */
  'attempt-commit',
] as const;

const availability = <Reason extends TSchema>(reason: Reason) =>
  Type.Union([
    Type.Object({ kind: Type.Literal('allowed') }),
    Type.Object({
      kind: Type.Literal('unavailable'),
      reason,
      /** `has-dependents`: the Tasks that depend on this one. */
      taskIds: Type.Optional(array(TaskIdSchema)),
      /** `unregistered-files`: the files of the Task folder it does not register. */
      files: Type.Optional(array(Type.String())),
    }),
  ]);

const TaskAvailabilitySchema = availability(literals(TASK_ACTION_UNAVAILABLE_REASONS));

export const TaskLifecycleActionsSchema = Type.Object({
  revision: Type.Optional(Type.String()),
  approve: TaskAvailabilitySchema,
  hold: TaskAvailabilitySchema,
  resume: TaskAvailabilitySchema,
  cancel: TaskAvailabilitySchema,
  remove: TaskAvailabilitySchema,
  editDetails: TaskAvailabilitySchema,
  editContext: TaskAvailabilitySchema,
  editDependencies: TaskAvailabilitySchema,
});

export const EXIT_BLOCKER_KINDS = [
  'specification-run',
  'draft-tasks',
  'on-hold-tasks',
  'unfinished-tasks',
  'broken-tasks',
  'pending-execution-change',
  'pending-task-documents',
  'operation-in-progress',
  'execution-state-unreadable',
] as const;

/** One group of what keeps a Specification from ending; `subjectIds` are Task ids or the Specification id. */
export const ExitBlockerSchema = Type.Object({
  kind: literals(EXIT_BLOCKER_KINDS),
  subjectIds: array(Type.String()),
  /** Display-only. */
  message: text(),
});
export type ExitBlocker = Static<typeof ExitBlockerSchema>;

export const SpecificationExitSchema = Type.Object({
  /** As far as the workflow is concerned; Close still checks Git and the workspace itself. */
  close: Type.Union([
    Type.Object({ kind: Type.Literal('allowed') }),
    Type.Object({ kind: Type.Literal('blocked'), blockers: array(ExitBlockerSchema) }),
    /** `no-repository`: the Runtime has no checkout to archive in (the demo); never closable there. */
    Type.Object({ kind: Type.Literal('unavailable'), reason: Type.Literal('no-repository') }),
  ]),
  abandon: Type.Union([
    Type.Object({ kind: Type.Literal('allowed') }),
    Type.Object({ kind: Type.Literal('blocked'), blockers: array(ExitBlockerSchema) }),
    Type.Object({
      kind: Type.Literal('unavailable'),
      reason: Type.Union([Type.Literal('ended'), Type.Literal('not-configured')]),
    }),
  ]),
});

/**
 * A task type the owner may choose for a new Task: its texts (display only) and the work steps of
 * the Task workflow it runs, in declared order (a workflow may loop or branch; this is no order).
 */
export const TaskTypeOptionSchema = Type.Object({
  id: Type.String(),
  title: Type.String(),
  description: text(),
  useWhen: text(),
  workflow: Type.Object({
    id: Type.String(),
    title: Type.String(),
    steps: array(Type.Object({ id: StepIdSchema, title: Type.String() })),
  }),
});
export type TaskTypeOption = Static<typeof TaskTypeOptionSchema>;

export const DEPENDENCY_INELIGIBILITIES = [
  'dependency',
  'would-create-cycle',
  'cancelled',
  'broken',
] as const;

/**
 * What the owner edits on a Task, as the Engine reads it: the effective context (the explicit list,
 * or the Engine's default one) with each entry's state, and the other Tasks a dependency may name.
 */
export const TaskAuthoringSchema = Type.Object({
  context: Type.Object({
    /** No explicit list: the default context; an edit sends these entries as the explicit list. */
    isDefault: Type.Boolean(),
    entries: array(
      Type.Union([
        Type.Object({ entry: TaskContextEntrySchema, state: Type.Literal('resolved') }),
        Type.Object({
          entry: TaskContextEntrySchema,
          state: Type.Literal('unresolved'),
          reason: literals(CONTEXT_ISSUE_REASONS),
        }),
        /** A missing process artifact: expected, not stale. */
        Type.Object({ entry: TaskContextEntrySchema, state: Type.Literal('awaited') }),
      ]),
    ),
    /**
     * The default context as the Engine reads it now (read-only): `entries` while `isDefault`,
     * else the list `context: null` returns to. A client never derives it.
     */
    defaultEntries: array(TaskContextEntrySchema),
  }),
  /** The other Tasks in list order; empty once the dependencies cannot change. */
  dependencyCandidates: array(
    Type.Object({
      taskId: TaskIdSchema,
      /** Absent: it may be added. */
      unavailable: Type.Optional(literals(DEPENDENCY_INELIGIBILITIES)),
    }),
  ),
});
export type TaskAuthoring = Static<typeof TaskAuthoringSchema>;

const OutlineStepSchema = Type.Object({
  step: StepIdSchema,
  title: Type.String(),
  /** 1-based, in the definition's declared order ("Step 2 of 7"), not progress. */
  position: Type.Integer({ minimum: 1 }),
});

/**
 * A declared step of the outline: its id, title, 1-based declared position and kind (`work`: an
 * agent or a person works on it; `wait`: the run waits for the Specification's Tasks). What the
 * steps mean for a client (for example a phase) is its presentation, never a field here.
 */
const OutlineDeclaredStepSchema = Type.Object({
  ...OutlineStepSchema.properties,
  kind: Type.Union([Type.Literal('work'), Type.Literal('wait')]),
});

/**
 * Where a run stands among its workflow's steps, in declared order (display facts; a workflow may
 * loop or branch, so this is no execution order). `steps`: every declared step in declared order,
 * with its kind. `current`: the step the run is at (absent before
 * the first start and once it ended); `next`: the one step every transition of `current` leads
 * to, absent when one of them ends the run or they lead to several steps (the entry step before the
 * first start); `tasksStep`: the first step that declares `produces: tasks`, only while following
 * `next` from `current` (or the entry step) arrives at it, so no step on the way can end the run.
 */
export const WorkflowOutlineSchema = Type.Object({
  stepCount: Type.Integer({ minimum: 0 }),
  steps: array(OutlineDeclaredStepSchema),
  current: Type.Optional(OutlineStepSchema),
  next: Type.Optional(OutlineStepSchema),
  tasksStep: Type.Optional(OutlineStepSchema),
});
export type WorkflowOutline = Static<typeof WorkflowOutlineSchema>;

/**
 * A refused agent start of the first step Create was asked to run (`firstStep`): the step, the
 * refusal's stable `code`, the agent option that explains it when the refusal is about the agent or
 * the checkout, and always `detail`, the reason in the Runtime's words (a record written before the
 * reason was kept has none). `at` is when the start was settled. The Specification exists either
 * way; Run with agent (a new request) is the way on.
 */
export const FirstStepNotStartedSchema = Type.Object(
  {
    status: Type.Literal('not-started'),
    step: Type.Object(
      { id: Type.String({ minLength: 1 }), title: Type.String() },
      { additionalProperties: false },
    ),
    code: Type.String({ minLength: 1 }),
    agent: Type.Optional(AgentOptionSchema),
    detail: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
    at: Type.Optional(Type.String({ format: 'date-time' })),
  },
  { additionalProperties: false },
);
export type FirstStepNotStarted = Static<typeof FirstStepNotStartedSchema>;

/**
 * The agent attempt the owner interrupted (ADR 0036), while the run rests ready at its step and the
 * next attempt of that step would continue it: who worked on it, when it was interrupted and where
 * the commit of its work stands (`none`: Git off; `pending`, `committed` with its `sha` and how many
 * of its `files` are the agent's, or `failed` with its `code`: Retry commit, or Retry discard while
 * the `action` that waits is a discard's `work-snapshot`). `by: owner`: the owner
 * committed its work during recovery after its own commit failed (ADR 0029, never automatic).
 */
export const InterruptedAttemptSchema = Type.Object(
  {
    attemptId: Type.String(),
    step: StepIdSchema,
    attempt: Type.Integer({ minimum: 1 }),
    provider: Type.String(),
    model: Type.Optional(Type.String()),
    at: Type.String(),
    work: literals(['none', 'commit', 'set-aside', 'discard'] as const),
    commit: Type.Object({
      state: literals(['none', 'pending', 'committed', 'failed'] as const),
      sha: Type.Optional(Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' })),
      files: Type.Optional(Type.Integer({ minimum: 0 })),
      code: Type.Optional(Type.String()),
      /** What Git itself said, cleaned and bounded, when it refused the commit. */
      gitMessage: Type.Optional(Type.String()),
      by: Type.Optional(Type.Literal('owner')),
      /**
       * `pending` or `failed`: the post action that waits: a discard's `work-snapshot` (its retry
       * discards again) before the `attempt-commit`.
       */
      action: Type.Optional(AttemptWaitActionSchema),
    }),
  },
  { additionalProperties: false },
);
export type InterruptedAttempt = Static<typeof InterruptedAttemptSchema>;

export const WorkflowActionProjectionSchema = Type.Object(
  {
    subject: WorkflowSubjectSchema,
    workflow: Type.Optional(WorkflowSummarySchema),
    position: WorkflowPositionSchema,
    handoff: Type.Optional(HandoffSchema),
    /** The findings of the subject's run ({@link RunFindingsSchema}); absent while it has none. */
    findings: Type.Optional(RunFindingsSchema),
    actions: WorkflowActionsSchema,
    /** For a Task subject. */
    task: Type.Optional(TaskLifecycleActionsSchema),
    /** For a Task subject that is not broken. */
    taskAuthoring: Type.Optional(TaskAuthoringSchema),
    /** What a person has to do about the subject now, if anything. */
    attention: Type.Optional(WorkflowAttentionItemSchema),
    /** For a Specification subject. */
    specification: Type.Optional(
      Type.Object({
        createTask: availability(
          Type.Union([
            Type.Literal('task-limit'),
            Type.Literal('specification-ended'),
            Type.Literal('attempt-commit'),
          ]),
        ),
        /** The task types a new Task may have now (the effective policy), in catalogue order. */
        taskTypes: array(TaskTypeOptionSchema),
        exit: Type.Optional(SpecificationExitSchema),
      }),
    ),
    /** For a Specification subject whose workflow resolves. */
    outline: Type.Optional(WorkflowOutlineSchema),
    /**
     * The Specification's decision-request facts ({@link DecisionFactsSchema}) for any subject of
     * it, while its run has not ended and its pinned workflow is unchanged.
     */
    decisions: Type.Optional(DecisionFactsSchema),
    /**
     * The documents the gates of the active and the next step name, one entry each. On the
     * Specification projection and on one Task's own projection whenever the workflow resolves and
     * is unchanged (empty when no gate names a document, for example once the run ended); absent
     * otherwise and from reads of several Tasks.
     */
    documentRelations: Type.Optional(array(DocumentRelationSchema)),
    /** The agent attempt of the active step (agent step execution), when the active attempt is one. */
    agentAttempt: Type.Optional(AgentAttemptViewSchema),
    /** An agent working on another subject holds this subject's checkout ({@link CheckoutHoldSchema}). */
    checkoutHold: Type.Optional(CheckoutHoldSchema),
    /**
     * With Git on, the finished agent attempt of the Specification (of this subject or another of
     * its subjects) whose own commit waits: every action that writes is `unavailable` until it ran.
     */
    attemptCommit: Type.Optional(AttemptCommitHoldSchema),
    /**
     * The subject's agent attempt holds its suspension for the owner's Confirm or Reject
     * ({@link HeldSuspensionSchema}); while it is held no attempt starts in the checkout.
     */
    heldSuspension: Type.Optional(HeldSuspensionSchema),
    /**
     * The subject's run rests ready at a step whose last attempt the owner interrupted (ADR 0036):
     * the next attempt of that step continues it ({@link InterruptedAttemptSchema}).
     */
    interrupted: Type.Optional(InterruptedAttemptSchema),
    /**
     * For a Specification whose run has not started: Create was asked to start its first step with
     * an agent and that start was refused ({@link FirstStepNotStartedSchema}). Run with agent is the
     * way on; the field goes once the run started.
     */
    firstStepNotStarted: Type.Optional(FirstStepNotStartedSchema),
  },
  {
    $id: 'WorkflowActionProjection',
    description:
      'The Engine-owned subject-specific workflow and available human actions. Stable codes and reasons are machine-readable; labels/messages are display-only. No client-side derivation of permissions or gates.',
  },
);
export type WorkflowActionProjection = Static<typeof WorkflowActionProjectionSchema>;
