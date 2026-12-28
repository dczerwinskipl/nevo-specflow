import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import {
  activeAttempt,
  awaitingAttempt,
  findStep,
  handoffOf,
  newRun,
  type Handoff,
  type TerminalOutcome,
} from '@nevo/workflow';
import {
  resolveAgentLaunch,
  reuseLaunch,
  stepSessionCandidates,
  type AttentionReason,
  type AgentLaunch,
  type LaunchBlocker,
} from '../continuation/resolve';
import {
  recommendationFacts,
  type AgentRecommendation,
  type RecommendationFacts,
} from '../continuation/recommend';
import {
  chooseSessions,
  type SessionCandidate,
  type SessionSelection,
} from '../continuation/sessions';
import type { SpecificationLifecycleActions } from '../close/blockers';
import { resolveSpecificationExecution, type ExecutionCatalogue } from '../definitions/catalogue';
import type {
  AgentArchetype,
  TaskTypes,
  WorkflowDefinition,
  WorkflowStep,
  WorkStep,
} from '../definitions/model';
import { transitionVerdict } from '../definitions/finish-result';
import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import { WorkflowError } from '../errors';
import { blockingOf, proposedFindingChanges } from '../findings/apply';
import type { FindingChange } from '../findings/model';
import { findingDecisionsOf, foldFindings } from '../findings/fold';
import { runFindings, type RunFindings } from '../findings/read';
import type { TaskProposal } from '../tasks/tasks';
import type { TaskResourceIssue } from '../../tasks/resource/validate';
import type {
  ExecutionTask,
  PendingOwnerDecisions,
  WorkflowActor,
  WorkflowRun,
  WorkflowSubject,
} from '../state/model';
import type { UnfinishedGitOperation } from '../../version-control/git/unfinished-operation';
import type { ExecutionSnapshot } from '../state/store';
import {
  applyTaskEffects,
  finishClosingOpenTasks,
  isTaskClosed,
  isTaskTypeAllowed,
  ownsDraft,
  pendingTaskDecisions,
  resolveTaskType,
  taskReadiness,
  tasksOpenAtCompletion,
  undecidedTasks,
  unsatisfiableDependencies,
  type ClosableTask,
  type ConflictingDecision,
  type OpenTask,
  type UndecidedTask,
} from '../tasks/tasks';
import { enteredWaitStep, waitDecision } from './advance';
import { confirmsDigestOf, resultConfirmsOf } from './confirms';
import {
  presentedDecisionFacts,
  specificationCompletionNotes,
  type DecisionFacts,
} from './decision-facts';
import { deriveAttention, startBlockerAttention } from './attention';
import type { AttentionItem } from '../attention/model';
import type { BlockingTask } from '../tasks/tasks';
import {
  loadSubject,
  executionTasks,
  loadTask,
  pinnedDefinitionIfUnchanged,
  type ExecutionHolds,
  type ExecutionTasks,
  type WorkflowDependencies,
} from './loaded-execution';
import type {
  AttemptCommitWait,
  AttemptCommitPathHold,
  SpecificationAttemptCommitWait,
} from '../../specs/uncommitted/attempts';
import {
  describeStep,
  describeTransitions,
  type StepDescription,
  type TransitionDescription,
} from './step-context';
import type { ResultAnswer } from '../state/result-answer';
import { answerOf, readResultAnswers, type ResultAnswers } from './result-answers';
import { effectiveTaskTypesOf, isAwaited, unresolvedContext } from './task-policy';
import {
  createTaskAvailability,
  taskAuthoringOf,
  taskLifecycleOf,
  unavailable,
  type Availability,
  type TaskActionUnavailableReason,
  type TaskAuthoringFacts,
  type TaskLifecycleActions,
} from './task-authoring';
import { entryGatesOf, exitGatesFor, type GateStatus } from '../gates/evaluate';
import { gateDraftsOf } from '../gates/drafts';
import { gateNotesOf, type GateNotes } from '../gates/notes';
import { openNotesOf, type CompletionNotes, type OpenNote } from '../state/completion-notes';
import { openDecisionsOf, type OpenDecision } from '../state/decision-requests';
import { evaluateGates, type GateDocuments, type GateDrafts } from '../gates/read';
import type { StartBlocker } from './start-blockers';
import {
  documentRelationsOf,
  type DocumentRelation,
  type RelationSteps,
} from '../gates/document-relations';
import { onlyTarget, outlineOf, type OutlinePosition, type WorkflowOutline } from './outline';
import { forOneRead, type TaskReferences } from './task-references';

export type { StartBlocker } from './start-blockers';
export type {
  Availability,
  TaskActionUnavailableReason,
  TaskLifecycleActions,
} from './task-authoring';

/**
 * The read-only action projection (E4a): where a Specification or a Task stands and what the owner
 * may do now. Surfaces (HTTP, CLI, UI) render only what it allows; it never mutates to find out (no
 * store write, no attempt activation). It asks the rules the commands apply (`taskReadiness`,
 * `resolveTaskType`, `taskDecisionRefusal`, the continuation of a ready run), so a projected action
 * is refused only when the state changed in between.
 *
 * A pending Task document change (D03) refuses every change that writes the Task's folder: the
 * status decisions, the edits, the removal and an escalating finish. A start writes only the run
 * record, so it is not refused.
 */

/** The workflow a run is pinned to, or the one a first start would pin. */
export interface WorkflowSummary {
  readonly workflowId: string;
  readonly version: number;
  readonly revision: string;
  readonly title: string;
}

/** What a first start would pin, from the live definitions (D04): confirm it, then start. */
export interface PinPreview extends WorkflowSummary {
  readonly firstStep: string;
  readonly firstStepTitle: string;
  /**
   * The steps a start would pin, in declared order, each with where its transitions lead (step ids;
   * `end` for a terminal target). A client that confirmed an earlier preview names what changed.
   */
  readonly steps: readonly PreviewStep[];
}

export interface PreviewStep {
  readonly id: string;
  readonly title: string;
  readonly next: readonly string[];
}

export const AGENT_UNAVAILABLE_REASONS = [
  /** The step is done by a person only. */
  'not-an-executor',
  'archetype-missing',
  'provider-not-chosen',
  'model-missing',
  /**
   * The Session a start would work in cannot be continued: for Continue its own Session is gone, for
   * a new attempt the Session the owner chose (Runtime reasons in `session.reuse`).
   */
  'session-unavailable',
] as const satisfies readonly (LaunchBlocker | 'not-an-executor')[];

/**
 * The reasons only the Runtime knows, which it adds to the projection it serves (explain before
 * action; the contracts' `AGENT_UNAVAILABLE_REASONS` documents each). The Engine never reports them.
 */
export const RUNTIME_AGENT_UNAVAILABLE_REASONS = [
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
  /** The start accepted the default it was shown, and the default is another one by now. */
  'recommendation-changed',
  /** Continue only: the owner interrupted the attempt (ADR 0036); no Turn of it runs again. */
  'interrupted',
] as const;
/**
 * With Git on, an agent attempt of the Specification waits for its own commit (D15): a new agent
 * start is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` meanwhile (`detail`: the failure's code).
 */
export const ATTEMPT_COMMIT_AGENT_UNAVAILABLE_REASONS = [
  'attempt-commit-pending',
  'attempt-commit-failed',
  /** An agent's suspension waits for the owner in this checkout (#328): no new attempt starts. */
  'held-suspension',
] as const;
export type AgentUnavailableReason =
  | (typeof AGENT_UNAVAILABLE_REASONS)[number]
  | (typeof RUNTIME_AGENT_UNAVAILABLE_REASONS)[number]
  | (typeof ATTEMPT_COMMIT_AGENT_UNAVAILABLE_REASONS)[number];

/** Why an existing Session cannot be continued by a new attempt (the contracts document each). */
export type SessionUnavailableReason =
  | 'session-policy'
  | 'session-missing'
  | 'session-archived'
  | 'session-busy'
  | 'session-outcome-unknown'
  | 'provider-not-ready';

/**
 * An existing Session of the run a new attempt could continue (`current`: the run's latest agent
 * attempt's; `earlier`: any other), whether it can be now, and the agent it runs. The Engine judges
 * the definitions (`session-policy`); the Runtime adds what only it knows
 * (missing, archived, busy, outcome unknown, provider not ready, how full its context is).
 */
export interface SessionReuseOption {
  readonly sessionId: string;
  readonly source: 'current' | 'earlier';
  readonly origin: {
    readonly step: string;
    readonly stepTitle: string;
    readonly attempt: number;
    readonly at: string;
  };
  readonly available: boolean;
  readonly reason?: SessionUnavailableReason;
  readonly detail?: string;
  /**
   * `provider-not-ready` (Runtime): its provider stopped a Turn on its limit, until `until`, or
   * cannot start for a reason the caller may not see.
   */
  readonly cause?: 'provider-limit' | 'agent-unavailable';
  readonly until?: string;
  readonly launch: AgentLaunch;
  readonly workMode?: { readonly providerModeId: string; readonly title: string };
  readonly context?: { readonly occupiedTokens: number; readonly capacityTokens: number };
}

/** A Session of the run as the choice reads it, with what a client would get of it. */
export type SessionOptionCandidate = Pick<
  SessionCandidate,
  'sessionId' | 'refusal' | 'roleOrder' | 'provider'
> & { readonly option: SessionReuseOption };

/** The Sessions a new agent attempt may work in (ADR 0030), resolved for clients. */
export interface SessionOptions {
  readonly preferred: SessionSelection;
  readonly canStartFresh: boolean;
  readonly canReuseCurrent: boolean;
  readonly reuse: readonly SessionReuseOption[];
  readonly omitted?: number;
  /**
   * Only in the Runtime's own read (`inspectActionsForRead`), never in `inspectActions` or on the
   * wire: every Session of the run, so that the Runtime can choose the default (`recommendAgent`)
   * without those it knows are gone, and judge one a start names beyond the list.
   */
  readonly candidates?: readonly SessionOptionCandidate[];
  /**
   * With `candidates`, only in the Runtime's own read: what the definitions and the run's history say
   * about the agent of the attempt, which the Runtime judges with what it knows (`recommendAgent`).
   */
  readonly facts?: RecommendationFacts;
}

/**
 * Whether an agent could do the step, and how agent step execution would launch it (D18): the agent
 * of a new Session from the agent role's settings (`launch`; the owner may change provider and
 * model), and the Sessions a new attempt may work in (`session`), resolved from the role's session
 * policy, the step's session group and the run's history (ADR 0030). Never dispatched by the Engine
 * itself.
 */
export type AgentOption =
  | {
      readonly kind: 'available';
      readonly launch: AgentLaunch;
      /** A new attempt's Session choices; absent for Continue (its own Session). */
      readonly session?: SessionOptions;
      /** What the default of a new attempt is worth. Only the Runtime sets it. */
      readonly recommendation?: AgentRecommendation;
      /** The providers their own limit stops now. Only the Runtime sets it. */
      readonly stoppedProviders?: readonly { readonly provider: string; readonly until?: string }[];
      /** The role's agents as their providers offer them. Only the Runtime sets it. */
      readonly roleAgents?: readonly AgentLaunch[];
      /**
       * The Runtime did not read the checkout for this answer (`unchecked`: the projection never runs
       * Git); its explicit check and the start judge the baseline.
       */
      readonly baseline?: 'unchecked';
      /**
       * No model is assigned (`launch.model` is empty): the owner chooses one of the provider's
       * models before the start. The Engine sets it when the archetype names no model for the
       * provider of a fresh Session; the Runtime when the provider does not offer the configured
       * model.
       */
      readonly modelRequired?: true;
      /**
       * No agent is preselected (`launch.provider` and `launch.model` are empty, with
       * `modelRequired`): the owner chooses the agent and its model before the start. The Engine sets
       * it when the archetype names no preferred provider; the Runtime when no agent of the archetype
       * can be proposed now (`recommendation.cause`).
       */
      readonly providerRequired?: true;
      /**
       * The provider work mode a fresh Session would run in (Claude: `auto` when the model has
       * it, else `acceptEdits`), with its title. Only the Runtime sets it.
       */
      readonly workMode?: { readonly providerModeId: string; readonly title: string };
    }
  | {
      readonly kind: 'unavailable';
      readonly reason: AgentUnavailableReason;
      /** Runtime reasons: what precisely blocks it (the provider's readiness, the holder). */
      readonly detail?: string;
      /**
       * Runtime reasons: what blocks it when the Runtime knows it as a fact, so a client says it
       * in its own words (the contracts' `AGENT_UNAVAILABLE_CAUSES` documents each).
       */
      readonly cause?:
        | 'sessions-disabled'
        | 'provider-not-enabled'
        | 'provider-limit'
        | 'agent-unavailable'
        | 'attempt-working'
        | 'attempt-outcome-unknown'
        | 'holder-outcome-unknown';
      /** `provider-not-ready`: the Runtime is still checking the provider (it passes by itself). */
      readonly checking?: true;
      /** `provider-limit`: when the limit resets, as the provider reported it. */
      readonly until?: string;
      /**
       * `dirty-baseline`, `baseline-changed`, `owner-work-uncommitted`, `owner-state-uncommitted`:
       * the first paths of `count`.
       */
      readonly paths?: readonly string[];
      readonly count?: number;
      /** `git-operation-in-progress` (Runtime): the operation the checkout is in the middle of. */
      readonly gitOperation?: Pick<UnfinishedGitOperation, 'kind' | 'startedBy'>;
      /** `checkout-busy` (Runtime): the agent attempt holding the checkout, when one does. */
      readonly holder?: CheckoutHold;
      /** `dirty-baseline` (Runtime): the ended agent attempt these paths are the work of. */
      readonly leftBy?: AgentWorkLeftBy;
      /** The launch once the blocker is resolved (a Runtime reason over a resolved launch). */
      readonly launch?: AgentLaunch;
      readonly session?: SessionOptions;
      /** As on the available option: what the default is worth once the blocker is resolved. */
      readonly recommendation?: AgentRecommendation;
      /** The providers their own limit stops now. Only the Runtime sets it. */
      readonly stoppedProviders?: readonly { readonly provider: string; readonly until?: string }[];
      /** The role's agents as their providers offer them. Only the Runtime sets it. */
      readonly roleAgents?: readonly AgentLaunch[];
      /**
       * What the launch leaves for the owner to choose (as on the available option); a blocker of
       * the start now does not change it.
       */
      readonly providerRequired?: true;
      readonly modelRequired?: true;
    };

/**
 * What an agent attempt left (partial work is never rolled back, D19): what SpecFlow wrote for it
 * and has not committed, the Task drafts it produced, the files it declared and what was changed in
 * the checkout when its last Turn ended, and whether its own commit ran. Git-free: read from the
 * attempt's journal, the uncommitted-changes ledger and the Task manifests.
 *
 * - `documents`: uncommitted files SpecFlow wrote only for the attempt's Turns (documents and Task
 *   files), checkout-relative and sorted; `mixed`: those someone else changed too;
 * - `tasks`: the Task drafts the attempt's step produced in this attempt, in id order;
 * - `declared`: the changed files outside SpecFlow's folders its proposal declared;
 * - `changed`: what was uncommitted in the checkout when its last Turn's claim settled;
 * - `commit`: its attempt commit (D15): `none` (it did not finish with its own result: returned,
 *   taken over or still active), `pending`, `committed` or `failed` (with the code, retry possible);
 * - `changes`: everything the attempt itself changed, committed or not, by what it is
 *   ({@link AgentAttemptChanges}); absent where the Specification's registry was not read.
 */
export interface AgentAttemptWork {
  readonly documents: readonly string[];
  readonly mixed: readonly string[];
  readonly tasks: readonly string[];
  readonly declared: readonly string[];
  readonly changed?: { readonly paths: readonly string[]; readonly truncated?: true };
  readonly commit: {
    readonly state: 'none' | 'pending' | 'committed' | 'failed';
    readonly code?: string;
    /** `failed`: what Git itself said (cleaned and bounded) when it refused the commit. */
    readonly gitMessage?: string;
    /** How many times it ran (a retry is a run). */
    readonly runs?: number;
    /**
     * `committed` with a commit: its sha (absent when every path already equalled HEAD), and how many
     * of its paths are SpecFlow's (`documents`) and the agent's declared files (`files`).
     */
    readonly sha?: string;
    readonly documents?: number;
    readonly files?: number;
    /** The owner committed the work in place of the attempt's failed commit (ADR 0029). */
    readonly by?: 'owner';
    /**
     * The attempt ended suspended (#328): its commit holds unfinished, unverified work in progress,
     * never a finished step. `by`: who chose to commit it (the owner's Confirm of a held suspension,
     * or the definition's `work.delegated`); absent when the attempt left no work to commit.
     */
    readonly suspended?: {
      readonly work?: 'commit' | 'set-aside' | 'discard';
      readonly by?: 'owner' | 'definition';
    };
    /**
     * The owner interrupted the attempt (ADR 0036): its commit holds work in progress, unfinished
     * and unverified; `work: commit` when it holds the agent's work (absent: only SpecFlow's records).
     */
    readonly interrupted?: { readonly work?: 'commit' | 'set-aside' | 'discard' };
  };
  readonly changes?: AgentAttemptChanges;
}

/**
 * What one agent attempt changed, committed or still uncommitted: the files SpecFlow wrote for its
 * Turns (the ledger, else what its commit held) and the files its proposal declared, never the rest
 * of the checkout. Each path is in one group, checkout-relative and sorted:
 *
 * - `documents`: registered documents of the Specification (and, for a Task, of that Task);
 * - `tasks`: the Task drafts the attempt produced, with their titles (their files are `state`);
 * - `files`: any other file: the agent's declared files, an unregistered file of the Specification;
 * - `state`: SpecFlow's own records: execution state (`.execution/**`), Task resources (`tasks/**`
 *   but a Task's registered documents) and the Specification manifest.
 *
 * `directory`: the Specification's folder, checkout-relative (paths read relative to it);
 * `truncated`: the commit held more paths than its journal names.
 */
export interface AgentAttemptChanges {
  readonly directory?: string;
  readonly documents: readonly string[];
  readonly tasks: readonly { readonly id: string; readonly title: string }[];
  readonly files: readonly string[];
  readonly state: readonly string[];
  readonly truncated?: true;
}

/** A change of its own Task an agent asked the owner for (ADR 0026 D24), without its texts. */
export interface AgentTaskChange {
  readonly proposalId: string;
  readonly taskId: string;
  readonly reason: string;
  readonly proposedAt: string;
  readonly turnId?: string;
  /** `closed`: the attempt ended without an answer; `noteId` names the note that keeps the change. */
  readonly state: 'open' | 'allowed' | 'denied' | 'outdated' | 'replaced' | 'closed';
  readonly closedAt?: string;
  /** The owner message that told the agent the answer. */
  readonly messageId?: string;
  readonly noteId?: string;
}

/**
 * The agent attempt of the active step (agent step execution), as the Runtime serves it: the Engine journal of
 * the attempt and the state of its current Turn's claim. Only the Runtime adds it.
 */
export interface AgentAttemptView {
  readonly attemptId: string;
  readonly step: string;
  readonly attempt: number;
  readonly sessionId: string;
  readonly provider: string;
  readonly model?: string;
  readonly turn: {
    readonly turnId: string;
    readonly state: 'working' | 'stopping' | 'unknown' | 'ended' | 'session-missing' | 'unrecorded';
    readonly boundAt: string;
    readonly endedAt?: string;
    /**
     * Why the ended Turn ended, as the Runtime reads it from the Session's record (never from the
     * Engine journal); absent when the agent proposed a result in it or the Session recorded none.
     */
    readonly end?: {
      readonly cause:
        | 'owner-stopped'
        | 'runtime-interrupted'
        | 'process-stopped'
        | 'interrupted'
        | 'provider-limit'
        | 'provider-auth'
        | 'provider-error'
        | 'failed'
        | 'git-operation-in-progress'
        | 'no-result'
        | 'native-resume-refused';
      readonly limit?: {
        readonly kind: 'usage' | 'rate' | 'budget' | 'unspecified';
        readonly resetsAt?: string;
      };
      readonly stoppedBy?: 'specflow' | 'provider';
    };
    /**
     * The working Turn waits for the owner: a question or a permission of its Session is pending
     * (the Session's `interaction`), so nothing moves until the owner answers it.
     */
    readonly waitingForOwner?: {
      readonly kind: 'question' | 'permission';
      readonly interactionId: string;
    };
  };
  readonly turns: number;
  readonly proposal?: {
    readonly transition: string;
    readonly state: 'pending' | 'held' | 'refused' | 'finalized';
    readonly submittedAt: string;
    readonly refusal?: {
      readonly code: string;
      readonly message: string;
      readonly paths?: readonly string[];
    };
  };
  /** The change of its Task the agent waits for the owner to allow or deny (ADR 0026 D24). */
  readonly taskChange?: AgentTaskChange;
  /** The Turn ended before the agent got a message of the owner: Continue passes it on. */
  readonly ownerMessageWaits?: true;
  /** Whether Continue can start now. */
  readonly continue: AgentOption;
  /**
   * The owner's return during the attempt (D19, A2): `requested` while the Turn may still run (it is
   * applied once the agent's process is proven stopped), `refused` when applying it was refused.
   */
  readonly returnRequest?: {
    readonly to: string;
    readonly requestedAt: string;
    readonly state: 'requested' | 'refused';
    readonly refusal?: { readonly code: string; readonly message: string };
    /**
     * While `requested`: the Turn is stopping (`sent`), or it still runs or cannot be told
     * (`failed`: the owner can Stop again).
     */
    readonly stop?: 'sent' | 'failed';
    /**
     * While `requested` and no Turn runs any more (it was abandoned before it ran): the return
     * applies at the owner's next action on the attempt (Return, Take over); nothing is written on
     * a read.
     */
    readonly appliesOn?: 'next-action';
  };
  /**
   * Whether Take over (F17) is possible now: only once the agent's process is proven ended
   * (`agent-working`: its Turn runs or is stopping; `outcome-unknown`: SpecFlow cannot tell whether
   * it still runs; `return-requested`: the owner's return waits to apply).
   */
  readonly takeOver:
    | { readonly kind: 'available' }
    | {
        readonly kind: 'unavailable';
        readonly reason: 'agent-working' | 'outcome-unknown' | 'return-requested' | 'interrupting';
      };
  /** What the attempt left so far (nothing is rolled back). */
  readonly work: AgentAttemptWork;
  /**
   * Whether the owner can interrupt the attempt now (ADR 0036: Switch agent), Git-free; the
   * interrupt itself judges the checkout again.
   */
  readonly interrupt: AgentInterruptOption;
}

/**
 * Why the owner cannot interrupt an agent attempt now (ADR 0036); the contracts'
 * `AGENT_INTERRUPT_UNAVAILABLE_REASONS` documents each.
 */
export type AgentInterruptUnavailableReason =
  | 'agent-working'
  | 'outcome-unknown'
  | 'write-in-progress'
  | 'held-suspension'
  | 'proposal-pending'
  | 'return-requested'
  | 'attempt-commit-pending'
  | 'attempt-commit-failed'
  | 'checkout-busy'
  | 'facts-unreadable';

/**
 * The interrupt of an agent attempt: `available` with what it commits (`work`, `count` paths) and the
 * digest it names, else why not.
 */
export type AgentInterruptOption =
  | {
      readonly kind: 'available';
      readonly work: 'none' | 'commit';
      readonly count: number;
      readonly digest: string;
    }
  | { readonly kind: 'unavailable'; readonly reason: AgentInterruptUnavailableReason };

/**
 * The agent attempt the owner interrupted (ADR 0036), while the run rests ready at its step and the
 * next attempt of the step continues it: who worked on it, when it was interrupted, whether its work
 * was committed and where that commit stands (`by: owner`: the owner committed it during recovery
 * after its own commit failed, ADR 0029).
 */
export interface InterruptedAttempt {
  readonly attemptId: string;
  readonly step: string;
  readonly attempt: number;
  readonly provider: string;
  readonly model?: string;
  readonly at: string;
  readonly work: 'none' | 'commit' | 'set-aside' | 'discard';
  readonly commit: {
    readonly state: 'none' | 'pending' | 'committed' | 'failed';
    readonly sha?: string;
    readonly files?: number;
    readonly code?: string;
    readonly gitMessage?: string;
    readonly by?: 'owner';
  };
}

/** The step a start would activate, with who may do it. */
export interface StartableStep {
  readonly step: StepDescription;
  /** A person may do the step (the owner's start). */
  readonly human: boolean;
  readonly agent: AgentOption;
  /** The step's entry gates with their status now; absent when it declares none. */
  readonly entryGates?: readonly GateStatus[];
}

export type ActionPosition =
  | { readonly kind: 'not-started'; readonly preview: PinPreview; readonly next: StartableStep }
  | { readonly kind: 'ready'; readonly next: StartableStep }
  | {
      readonly kind: 'active';
      readonly step: StepDescription;
      readonly attempt: {
        readonly number: number;
        readonly startedAt: string;
        readonly actor: WorkflowActor;
        /** The owner's attempt started by taking over the step's previous agent attempt (Take over, F17). */
        readonly takenOverFrom?: { readonly attempt: number };
        /** The agent's attempt started by the owner handing their attempt to it (Hand to agent). */
        readonly handedOverFrom?: { readonly attempt: number };
        /** The attempt continues the step's previous attempt, which the owner interrupted (ADR 0036). */
        readonly continuesFrom?: { readonly attempt: number };
      };
      /**
       * What finishes the step, read for everyone whoever runs the attempt: each result with where
       * it goes and the exit gates it needs, evaluated now. Who may finish is `actions.finish`.
       */
      readonly exits: readonly StepExit[];
    }
  | {
      readonly kind: 'waiting';
      readonly step: StepDescription;
      /** The Tasks the wait needs closed: open ones and broken ones, in id order. */
      readonly blockingTasks: { readonly count: number; readonly ids: readonly string[] };
      /** Every Task of the Specification, broken ones included ("5 of 6"). */
      readonly totalTasks: number;
      /** The wait cannot complete without the owner. */
      readonly attention?: {
        readonly reason: Extract<AttentionReason, 'tasks-stuck' | 'task-escalated'>;
        readonly taskIds?: readonly string[];
        /** For `tasks-stuck`: why each Task of `taskIds` blocks. */
        readonly blocking?: readonly BlockingTask[];
      };
    }
  /**
   * An agent's result waits for the owner's Confirm or Reject (D17): the attempt ended (who did it,
   * when), the agent's proposal, and what Confirm applies besides taking the transition.
   */
  | {
      readonly kind: 'awaiting-confirmation';
      readonly step: StepDescription;
      readonly attempt: {
        readonly number: number;
        readonly startedAt: string;
        readonly endedAt?: string;
        readonly actor: WorkflowActor;
      };
      readonly proposal: {
        /** The result the agent chose: where it goes and the exit gates it needs, evaluated now. */
        readonly transition: StepExit;
        readonly feedback?: string;
        readonly artifacts: readonly string[];
      };
      readonly confirms: {
        /** `approve-draft-tasks`: the drafts it approves, as they are now, in id order. */
        readonly approvesDrafts?: readonly string[];
        /** The agent's Task status decisions, applied on Confirm. */
        readonly taskDecisions?: PendingOwnerDecisions['taskDecisions'];
      };
      /**
       * The digest of `confirms` with the content revisions of each draft's manifest and documents: Confirm names it, and is
       * refused (`WORKFLOW_CONFIRMATION_CHANGED`) when what it would apply changed since.
       */
      readonly confirmsDigest: string;
      /**
       * The owner's messages the attempt never delivered before it finished (ADR 0026, D23); the
       * Runtime adds them from the attempt's journal.
       */
      readonly notDelivered?: readonly string[];
      /**
       * The owner answered and the answer is not applied (ADR 0049): `saved`, it waits; `needs-review`,
       * the owner has to look again. Absent: the result waits for the owner's decision.
       */
      readonly answer?: ResultAnswer;
    }
  /** The subject has not started or is ready, but its next step cannot start. */
  | {
      readonly kind: 'blocked';
      readonly blockers: readonly StartBlocker[];
      /** First start: what it would pin, when the live definitions resolve. */
      readonly preview?: PinPreview;
      /** The step a start would activate once unblocked, when known. */
      readonly next?: StartableStep;
    }
  | {
      readonly kind: 'terminal';
      readonly outcome: TerminalOutcome;
      /** An abandoned run: who ended it, when and why. */
      readonly abandonment?: {
        readonly at: string;
        readonly reason: string;
        readonly actor: WorkflowActor;
      };
    };

/**
 * The hand-off as the owner reads it: the core hand-off plus, for a finished attempt, the title of
 * its step, who finished it and when.
 */
export type PresentedHandoff =
  | (Extract<Handoff, { kind: 'transition' }> & {
      /** The display label of the transition taken, when the definition gives one. */
      readonly label?: string;
      /** What the result said about the work the step judged; absent when it said nothing. */
      readonly verdict?: TransitionVerdict;
      readonly from: {
        readonly step: string;
        readonly attempt: number;
        readonly title: string;
        readonly at?: string;
        readonly actor?: WorkflowActor;
      };
    })
  | Extract<Handoff, { kind: 'return' }>;

/** The workflow actions the owner may take now; an absent action is not allowed. */
/** A result of the active step with the exit gates it needs (absent when it needs none). */
export type StepExit = TransitionDescription & { readonly gates?: readonly GateStatus[] };

/** Confirm waits for the owner's decision on Tasks (`undecidedTasks`). */
export interface TasksUndecided {
  readonly reason: 'tasks-undecided';
  readonly undecidedTasks: readonly UndecidedTask[];
}

/** Tasks changed since the result was proposed, and no longer allow its Task decisions. */
export interface TaskDecisionsConflict {
  readonly reason: 'task-decisions-conflict';
  readonly conflictingDecisions: readonly ConflictingDecision[];
}

export interface WorkflowActions {
  readonly start?: {
    readonly step: string;
    /** The start creates the run (a Task confirms the pin preview first). */
    readonly firstStart: boolean;
    /** First Task start: send it with the start (`StartTaskInput.expectedWorkflowRevision`). */
    readonly expectedWorkflowRevision?: string;
    /**
     * With Git on, an agent attempt of the Specification waits for its own commit (D15): every
     * workflow write of the Specification is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` until it
     * ran (`ActionProjection.attemptCommit` names the attempt). The same on `finish`, `return`,
     * `confirm` and `reject`.
     */
    readonly unavailable?: AttemptCommitWait;
  };
  /** The active attempt is the owner's: finish it with one of these results. */
  readonly finish?: {
    readonly step: string;
    readonly attempt: number;
    readonly transitions: readonly (TransitionDescription & {
      /**
       * Taking it now is refused: an escalating Task transition writes the Task's `task.yaml`
       * while one of its documents has a pending change (`WORKFLOW_TASK_BUSY`), a Specification
       * transition to `terminal completed` while Tasks are open (`tasks-open`, `WORKFLOW_TASKS_OPEN`)
       * or decision requests are (`decisions-open`, `WORKFLOW_DECISIONS_OPEN`, #328 S2)
       * or note files do not read back (`notes-unreadable`, `WORKFLOW_STATE_CORRUPT`)
       * or notes nobody accounted for (`notes-open`, `WORKFLOW_NOTES_OPEN`), a
       * Specification transition into a wait step while a Task is a draft or escalated
       * (`tasks-undecided`, `WORKFLOW_TASKS_UNDECIDED`), one of its exit gates does not hold
       * (`WORKFLOW_GATE_UNSATISFIED`), or it passes the judged work while blocking findings of the
       * step are open (`findings-open`, `WORKFLOW_FINDINGS_OPEN`). In that order of precedence.
       */
      readonly unavailable?:
        | 'task-document-change'
        | 'tasks-open'
        | 'decisions-open'
        | 'notes-unreadable'
        | 'notes-open'
        | 'tasks-undecided'
        | 'gate-unsatisfied'
        | 'findings-open';
      /**
       * A transition that passes the judged work: the ids of the open blocking findings of the step,
       * which the finish's own `findings` may settle. Absent when there are none.
       */
      readonly openFindings?: readonly string[];
      /**
       * For `tasks-undecided`: the Tasks that stay undecided after the transition's own effects,
       * with what decides each, in id order. With `resolvableByFinish` the finish's own Task list
       * and `taskDecisions` can decide all of them.
       */
      readonly undecidedTasks?: readonly UndecidedTask[];
      /** For `tasks-open`: every open Task and why it is open, in id order. */
      readonly openTasks?: readonly OpenTask[];
      /**
       * A Specification transition to `terminal completed` while decision requests are open: every
       * one of them, waiting for the owner first (`openDecisionsOf`). With `decisions-open`, or with
       * `tasks-open`, which wins.
       */
      readonly openDecisions?: readonly OpenDecision[];
      /**
       * A Specification transition to `terminal completed` while notes nobody accounted for are open:
       * every one of them, oldest first. With `notes-open`, or with a reason that wins over it;
       * without either, the workflow allows them (`openNotesAtCompletion`).
       */
      readonly openNotes?: readonly OpenNote[];
      /**
       * For `tasks-open`: the finish's own input can close every open Task (it judges the state
       * after its Task list, `taskDecisions` and effects, `finishClosingOpenTasks`), so it may
       * still be accepted. Absent when a Task stays open whatever the finish sends (an active
       * attempt, a broken Task): the transition is plainly unavailable then.
       */
      readonly resolvableByFinish?: true;
      /** With `resolvableByFinish`: how the finish closes each open Task, in id order. */
      readonly closableTasks?: readonly ClosableTask[];
      /**
       * For `tasks-open`: the open Tasks, in id order, with a pending document change (D03). A
       * finish cannot close them (it would write their folder: `WORKFLOW_TASK_BUSY`), so a
       * transition that needs them closed is not `resolvableByFinish` until the change is saved.
       */
      readonly documentChangePending?: readonly string[];
      /** The exit gates that apply to it (`when`), with their status now; absent when none do. */
      readonly gates?: readonly GateStatus[];
    })[];
    /**
     * A step that produces Tasks: the drafts it owns (produced by this step in any attempt, D06) as
     * unchanged proposals. A finish lists those to keep; an owned draft it leaves out is cancelled.
     */
    readonly drafts?: readonly TaskProposal[];
    /** As `start.unavailable`. */
    readonly unavailable?: AttemptCommitWait;
  };
  /**
   * An agent's result waits for the owner (`awaiting-confirmation`): Confirm applies it, Reject
   * returns to its step with the owner's feedback. Both name the attempt.
   */
  readonly confirm?: {
    readonly step: string;
    readonly attempt: number;
    /**
     * With Git on, the attempt's own commit (D15) still waits: not run yet, or failed (`code`;
     * retry the commit first). Confirm is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` meanwhile.
     * Or the result enters a wait step and Tasks stay undecided after its decisions and effects
     * (`WORKFLOW_TASKS_UNDECIDED`): the owner decides them first, or rejects the result.
     * Or a Task changed since and refuses the result's decision about it: that comes first, and
     * the owner changes the Task or rejects the result.
     */
    readonly unavailable?: AttemptCommitWait | TasksUndecided | TaskDecisionsConflict;
  };
  /** As `confirm`: Reject is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` while the commit waits. */
  readonly reject?: {
    readonly step: string;
    readonly attempt: number;
    readonly unavailable?: AttemptCommitWait;
  };
  /** In place of `confirm` and `reject` while the owner's answer is saved: take it back. */
  readonly withdrawAnswer?: {
    readonly step: string;
    readonly attempt: number;
    /** The answer (`answer.requestId` of the position), which the withdrawal names. */
    readonly requestId: string;
  };
  /**
   * Hand to agent: the active attempt is the owner's and the step's executors include an agent. It
   * ends the owner's attempt and starts the agent's next attempt of the step (agent step execution,
   * `expected.handOver`). `agent` is the agent that would run, or why none can, as for a start; the
   * projection never reads the checkout (`baseline: unchecked`), so the owner's uncommitted work
   * (`owner-work-uncommitted`) is known from the explicit check and the hand itself.
   */
  readonly handToAgent?: {
    readonly step: string;
    readonly attempt: number;
    readonly agent: AgentOption;
  };
  /** Declared returns to steps the run reached. */
  readonly return?: {
    readonly targets: readonly {
      readonly step: string;
      /** The title of the step returned to. */
      readonly title: string;
      readonly label?: string;
      /** Whether the return needs a reason (its feedback). */
      readonly feedback: 'required' | 'optional';
      /** The step drafts Tasks (`produces: tasks`) and an agent may do it. */
      readonly producesTasks?: true;
    }[];
    /** As `start.unavailable`. */
    readonly unavailable?: AttemptCommitWait;
  };
}

/** Close and Abandon of a Specification (T6, D07), with the blockers that refuse them. */
export type SpecificationExitActions = SpecificationLifecycleActions;

/** The port T6 provides: Close/Abandon availability from the snapshot the projection read. */
export interface SpecificationExitPort {
  exitActions(snapshot: ExecutionSnapshot): Promise<SpecificationExitActions>;
}

/**
 * A task type a Task of the Specification may have now (the effective policy, D04), as the owner
 * chooses it when creating a Task: its texts and the workflow it runs with its work steps in
 * declared order (display only; the workflow may loop or branch).
 */
export interface TaskTypeOption {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly useWhen: string;
  readonly workflow: {
    readonly id: string;
    readonly title: string;
    readonly steps: readonly { readonly id: string; readonly title: string }[];
  };
}

export interface SpecificationLevelActions {
  /** `specification-ended`: the Specification's workflow completed or was abandoned. */
  readonly createTask: Availability<'task-limit' | 'specification-ended' | 'attempt-commit'>;
  /**
   * The task types a new Task may have, in catalogue order; empty when none is allowed or defined.
   * A type whose workflow is not a defined Task workflow is left out (its creation is refused).
   */
  readonly taskTypes: readonly TaskTypeOption[];
  /** Absent when no Close/Abandon port is given (`openWorkflow` wires it). */
  readonly exit?: SpecificationExitActions;
}

/**
 * The agent holding the checkout the subject works in, working on another subject
 * (`ActionProjection.checkoutHold`). `sessionTurn` marks a Session's own Turn without an attempt,
 * named on the Specification's projection, its own included. When the caller lacks view rights on
 * the holder (#257), Runtime replaces the identifying fields with `{ kind, redacted: true }`.
 */
export type CheckoutHold =
  | {
      readonly kind: 'agent-working' | 'agent-outcome-unknown';
      readonly subject: {
        readonly specId: string;
        readonly taskId?: string;
        readonly title: string;
      };
      readonly sessionId: string;
      readonly sessionTurn?: true;
    }
  | {
      readonly kind: 'agent-working' | 'agent-outcome-unknown';
      readonly redacted: true;
    };

/** A `CheckoutHold` whose holding subject and Session have not been redacted. */
export type IdentifiedCheckoutHold = Extract<CheckoutHold, { readonly subject: unknown }>;

/**
 * The ended agent attempt whose work a dirty checkout's paths are, by its journal's dirty set:
 * `stopped` (still open, its Turn ended without a result) or `taken-over` by the owner.
 */
export interface AgentWorkLeftBy {
  readonly ended: 'stopped' | 'taken-over' | 'interrupted';
  readonly subject: { readonly specId: string; readonly taskId?: string; readonly title: string };
  readonly sessionId: string;
}

export interface ActionProjection {
  readonly subject: WorkflowSubject;
  /** The pinned workflow, or the one a first start would pin; absent when neither resolves. */
  readonly workflow?: WorkflowSummary;
  readonly position: ActionPosition;
  /** What the last finished attempt or return handed over. */
  readonly handoff?: PresentedHandoff;
  readonly actions: WorkflowActions;
  /** For a Task subject. */
  readonly task?: TaskLifecycleActions;
  /** For a Specification subject. */
  readonly specification?: SpecificationLevelActions;
  /**
   * For a Specification subject whose workflow resolves: where the run stands among the declared
   * steps, the next step and the step that produces Tasks (display facts).
   */
  readonly outline?: WorkflowOutline;
  /**
   * The Specification's decision-request facts (#328 S2, `decisionFactsOf`) for any subject of it,
   * while its run has not ended and its pinned workflow is unchanged: the checkpoints a decision may
   * return to (also what an agent may recommend) and who carries out a decision decided in place.
   */
  readonly decisions?: DecisionFacts;
  /**
   * The documents the gates of the active and the next step name, one relation each
   * (`documentRelationsOf`). On the Specification projection and on one Task's own projection
   * (`inspectActions`) whenever the subject's workflow resolves and is unchanged; empty once the run
   * ended. A read of several Tasks never computes it.
   */
  readonly documentRelations?: readonly DocumentRelation[];
  /**
   * The findings of the subject's run (ADR 0040): the open ones, the closed ones counted, and what a
   * result waiting for confirmation says about them. Absent while the run has none, and while its
   * pinned workflow changed.
   */
  readonly findings?: RunFindings;
  /** The agent attempt of the active step; only the Runtime adds it (agent step execution). */
  readonly agentAttempt?: AgentAttemptView;
  /**
   * With Git on, the finished agent attempt of the Specification (of the subject or of another
   * subject of it) whose own commit (D15) still waits: every action that writes is `unavailable`
   * until it ran (`withAttemptCommitWait`); Retry commit names its `subject` and `step#attempt`.
   */
  readonly attemptCommit?: SpecificationAttemptCommitWait;
  /**
   * The subject's active agent attempt proposed to suspend the step with uncommitted work, and
   * that waits for the owner (#328 S3a): `actions.confirm` and `actions.reject` decide it
   * (`withHeldSuspensions`).
   */
  readonly heldSuspension?: HeldSuspensionView;
  /**
   * The run rests ready at a step whose last attempt the owner interrupted (ADR 0036); only the
   * Runtime adds it (`interruptedAttemptOf`).
   */
  readonly interrupted?: InterruptedAttempt;
  /**
   * An agent working on another subject holds the checkout this subject works in (its Turn runs, or
   * SpecFlow cannot tell whether its process still runs); only the Runtime adds it. Agents in other
   * checkouts never hold it.
   */
  readonly checkoutHold?: CheckoutHold;
  /**
   * For a Task subject that is not broken, in the projection of that one Task (`inspectActions`):
   * its effective context and dependency candidates. A read of several Tasks (`readExecution`,
   * `inspectExecution`) never computes it.
   */
  readonly taskAuthoring?: TaskAuthoringFacts;
  /**
   * What a person has to do about the subject now, if anything: the item `deriveAttention` derives
   * for it (a held Task's included, `heldTaskAttention`), or for a Task that has not started, its
   * start blockers that need a person (`startBlockerAttention`).
   */
  readonly attention?: AttentionItem;
}

export type ActionDependencies = Pick<
  WorkflowDependencies,
  'store' | 'serialize' | 'catalogue' | 'references' | 'decisionAutomation'
> & {
  readonly specificationExit?: SpecificationExitPort;
  /** Whether an agent attempt of the Specification waits for its commit; absent: none waits. */
  readonly holds?: Pick<ExecutionHolds, 'attemptCommit' | 'heldSuspensions' | 'resultAnswer'>;
};

/**
 * A suspension held for the owner (#328 S3a), as the held subject's projection shows it: the
 * attempt, the escalating result the agent proposed (`transition`, as the step's exits describe
 * it) with its reason (`feedback`), the uncommitted work Confirm commits as work in progress
 * (`paths`: the agent's declared files and the documents SpecFlow wrote for it, checkout-relative,
 * sorted, at most {@link HELD_SUSPENSION_PATHS_MAX}; `count` in all) and the digest a Confirm names.
 */
export interface HeldSuspensionView {
  readonly attemptId: string;
  readonly step: string;
  readonly attempt: number;
  readonly stepTitle: string;
  readonly transition: StepExit;
  readonly feedback?: string;
  readonly heldAt: string;
  readonly paths: readonly string[];
  readonly count: number;
  readonly confirmsDigest: string;
  /** What the agent proposed for its work; the owner's Confirm starts from it. */
  readonly proposedWork?: 'commit' | 'set-aside' | 'discard';
  /** What Confirm also changes in the run's findings; absent when nothing. */
  readonly findings?: readonly FindingChange[];
}

/** Most paths a {@link HeldSuspensionView} names (`count` is their total); the same as the contract's. */
export const HELD_SUSPENSION_PATHS_MAX = 50;

/**
 * The projection while agent suspensions are held for the owner in the subject's checkout (#328
 * S3a): no new attempt starts there (`start`, Hand to agent and the next step's agent are
 * `unavailable`, `held-suspension`); on the held attempt's own subject Confirm and Reject decide it
 * (`actions.confirm`, `actions.reject`, `heldSuspension`) and its Return waits for that decision. The
 * Specification's other workflow writes stay available. Pure.
 */
export function withHeldSuspensions<P extends ActionProjection>(
  projection: P,
  held: readonly AttemptCommitPathHold[],
  changesOf: (entries: readonly FindingEntry[]) => readonly FindingChange[],
): P {
  if (held.length === 0) {
    return projection;
  }

  const waiting: AttemptCommitWait = { reason: 'held-suspension' };
  const { actions, position, subject } = projection;
  const unavailableAgent = (agent: AgentOption): AgentOption =>
    agent.kind === 'available'
      ? {
          kind: 'unavailable',
          reason: 'held-suspension',
          launch: agent.launch,
          ...(agent.session ? { session: agent.session } : {}),
          ...(agent.providerRequired ? { providerRequired: true as const } : {}),
          ...(agent.modelRequired ? { modelRequired: true as const } : {}),
        }
      : agent;
  const heldNext = (next: StartableStep): StartableStep => ({
    ...next,
    agent: unavailableAgent(next.agent),
  });
  const own =
    position.kind === 'active'
      ? held.find(
          ({ wait }) =>
            wait.subject.specId === subject.specId &&
            wait.subject.taskId === (subject.kind === 'task' ? subject.taskId : undefined) &&
            wait.step === position.step.id &&
            wait.attempt === position.attempt.number,
        )
      : undefined;
  const decision = own ? { step: own.wait.step, attempt: own.wait.attempt } : undefined;
  const transition =
    own && position.kind === 'active'
      ? position.exits.find((exit) => exit.id === own.wait.suspension?.transition)
      : undefined;
  const findings = changesOf(own?.wait.suspension?.findings ?? []);

  return {
    ...projection,
    position:
      position.kind === 'not-started' || position.kind === 'ready'
        ? { ...position, next: heldNext(position.next) }
        : position.kind === 'blocked' && position.next
          ? { ...position, next: heldNext(position.next) }
          : position,
    actions: {
      ...actions,
      ...(actions.start && actions.start.unavailable === undefined
        ? { start: { ...actions.start, unavailable: waiting } }
        : {}),
      ...(actions.handToAgent
        ? {
            handToAgent: {
              ...actions.handToAgent,
              agent: unavailableAgent(actions.handToAgent.agent),
            },
          }
        : {}),
      ...(decision ? { confirm: decision, reject: decision } : {}),
      ...(decision && actions.return && actions.return.unavailable === undefined
        ? { return: { ...actions.return, unavailable: waiting } }
        : {}),
    },
    ...(own?.wait.suspension && transition
      ? {
          heldSuspension: {
            attemptId: own.wait.attemptId,
            step: own.wait.step,
            attempt: own.wait.attempt,
            stepTitle: own.wait.stepTitle,
            transition,
            ...(own.wait.suspension.feedback !== undefined
              ? { feedback: own.wait.suspension.feedback }
              : {}),
            heldAt: own.wait.suspension.heldAt,
            paths: own.paths.slice(0, HELD_SUSPENSION_PATHS_MAX),
            count: own.paths.length,
            confirmsDigest: own.wait.suspension.digest,
            ...(own.wait.suspension.work !== undefined
              ? { proposedWork: own.wait.suspension.work }
              : {}),
            ...(findings.length > 0 ? { findings } : {}),
          },
        }
      : {}),
  };
}

/**
 * The projection while an agent attempt of the Specification waits for its own commit (D15, Git
 * on): every workflow write of the Specification is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`
 * (`attempt-commit-admission.ts`), so each action that writes says so before the click: `start`,
 * `finish`, `return`, `confirm` and `reject` carry `unavailable` (the wait's reason and code), the
 * next step's agent option is unavailable with that reason, the Task actions and New task are
 * unavailable (`attempt-commit`), and `attemptCommit` names the attempt (Retry commit).
 */
export function withAttemptCommitWait<P extends ActionProjection>(
  projection: P,
  wait: SpecificationAttemptCommitWait | undefined,
): P {
  if (wait === undefined) {
    return projection;
  }

  const waiting: AttemptCommitWait = {
    reason: wait.reason,
    ...(wait.code !== undefined ? { code: wait.code } : {}),
  };
  const { actions, position } = projection;
  const held = <T extends object>(action: T): T => ({ ...action, unavailable: waiting });
  // An available agent waits for the commit too: a start and a hand to the agent are refused.
  const heldOption = (agent: AgentOption): AgentOption =>
    agent.kind === 'available'
      ? {
          kind: 'unavailable',
          reason: waiting.reason,
          ...(waiting.code !== undefined ? { detail: waiting.code } : {}),
          launch: agent.launch,
          ...(agent.session ? { session: agent.session } : {}),
          ...(agent.providerRequired ? { providerRequired: true as const } : {}),
          ...(agent.modelRequired ? { modelRequired: true as const } : {}),
        }
      : agent;
  const heldActions: WorkflowActions = {
    ...(actions.start ? { start: held(actions.start) } : {}),
    ...(actions.finish ? { finish: held(actions.finish) } : {}),
    ...(actions.confirm ? { confirm: held(actions.confirm) } : {}),
    ...(actions.reject ? { reject: held(actions.reject) } : {}),
    // It writes only the attempt's journal: a saved answer can be taken back meanwhile.
    ...(actions.withdrawAnswer ? { withdrawAnswer: actions.withdrawAnswer } : {}),
    ...(actions.return ? { return: held(actions.return) } : {}),
    ...(actions.handToAgent
      ? { handToAgent: { ...actions.handToAgent, agent: heldOption(actions.handToAgent.agent) } }
      : {}),
  };
  const heldAgent = (next: StartableStep): StartableStep => ({
    ...next,
    agent: heldOption(next.agent),
  });
  const heldPosition: ActionPosition =
    position.kind === 'not-started' || position.kind === 'ready'
      ? { ...position, next: heldAgent(position.next) }
      : position.kind === 'blocked' && position.next
        ? { ...position, next: heldAgent(position.next) }
        : position;
  const blocked = unavailable('attempt-commit' as const);
  const task = projection.task;
  const heldTask: TaskLifecycleActions | undefined = task && {
    ...task,
    approve: task.approve.kind === 'allowed' ? blocked : task.approve,
    hold: task.hold.kind === 'allowed' ? blocked : task.hold,
    resume: task.resume.kind === 'allowed' ? blocked : task.resume,
    cancel: task.cancel.kind === 'allowed' ? blocked : task.cancel,
    remove: task.remove.kind === 'allowed' ? blocked : task.remove,
    editDetails: task.editDetails.kind === 'allowed' ? blocked : task.editDetails,
    editContext: task.editContext.kind === 'allowed' ? blocked : task.editContext,
    editDependencies: task.editDependencies.kind === 'allowed' ? blocked : task.editDependencies,
  };
  const specification = projection.specification;

  return {
    ...projection,
    position: heldPosition,
    actions: heldActions,
    ...(heldTask ? { task: heldTask } : {}),
    ...(specification
      ? {
          specification: {
            ...specification,
            createTask:
              specification.createTask.kind === 'allowed' ? blocked : specification.createTask,
          },
        }
      : {}),
    attemptCommit: wait,
  };
}

/**
 * The action projection of a subject. Strictly read-only: it reads one snapshot inside `serialize`,
 * so it never sees a mutation half-applied, and writes nothing. An unknown Task fails with
 * `WORKFLOW_SUBJECT_NOT_FOUND`; a Specification position that does not follow from its history
 * fails with `WORKFLOW_STATE_CORRUPT`, as in `inspectExecution`.
 */
export function inspectActions(
  outer: ActionDependencies,
  subject: WorkflowSubject,
): Promise<ActionProjection> {
  return readActions(outer, subject, (projection) => projection);
}

/**
 * {@link inspectActions} for the Runtime, which judges the default itself: each agent option also
 * carries every Session of the run (`SessionOptions.candidates`) and what the definitions and the
 * run's history say about the agent (`SessionOptions.facts`).
 */
export function inspectActionsWithCandidates(
  outer: ActionDependencies,
  subject: WorkflowSubject,
): Promise<ActionProjection> {
  return readActions(outer, subject, (projection, snapshot) =>
    withRecommendationFacts(projection, snapshot, outer.catalogue),
  );
}

/** The dependencies of ONE read whose attention and `notes` gates judge the same read of the notes. */
export function withNotesReadOnce(dependencies: ActionDependencies): ActionDependencies {
  const { store } = dependencies;
  let files: ReturnType<typeof store.readNotes> | undefined;

  // The read is about one Specification.
  return {
    ...dependencies,
    store: { ...store, readNotes: (specId) => (files ??= store.readNotes(specId)) },
  };
}

function readActions(
  outer: ActionDependencies,
  subject: WorkflowSubject,
  extend: (projection: ActionProjection, snapshot: ExecutionSnapshot) => ActionProjection,
): Promise<ActionProjection> {
  return outer.serialize(async () => {
    // One read: every reference lookup is asked once (`readScopedReferences`), and the notes too.
    const dependencies = withNotesReadOnce(forOneRead(outer));
    const snapshot = await dependencies.store.read(subject.specId);
    const wait = await outer.holds?.attemptCommit?.(subject.specId);
    const held = (await outer.holds?.heldSuspensions?.(subject.specId)) ?? [];
    const read = taskProjectionRead(dependencies, snapshot, { detail: true });
    const derived = deriveAttention(
      dependencies.catalogue,
      snapshot,
      await read.completionNotes(),
      held.map((hold) => hold.wait),
      await read.answers(),
    );
    const settled = (projection: ActionProjection): ActionProjection =>
      extend(
        withHeldSuspensions(withAttemptCommitWait(projection, wait), held, (entries) =>
          entries.length === 0
            ? []
            : proposedFindingChanges(
                loadSubject(dependencies.catalogue, snapshot, subject).run,
                findingDecisionsOf(snapshot, subject),
                entries,
              ),
        ),
        snapshot,
      );
    if (subject.kind === 'specification') {
      return settled(await specificationProjection(dependencies, snapshot, subject, derived, read));
    }

    // The Task detail: the projection every read makes, plus the authoring facts of this Task.
    const projection = await taskProjection(dependencies, snapshot, subject, derived, read);
    const task = read.tasks.tasks.find((candidate) => candidate.taskId === subject.taskId);
    if (!task) {
      return settled(projection);
    }

    return settled({
      ...projection,
      taskAuthoring: await taskAuthoringOf(
        dependencies,
        snapshot,
        read.tasks,
        task,
        projection.task?.editDependencies.kind === 'allowed',
      ),
    });
  });
}

function summaryOf(definition: WorkflowDefinition): WorkflowSummary {
  // The pin a first start gives its run (a value; nothing is stored).
  const pin = newRun(definition).workflow;

  return {
    workflowId: pin.id,
    version: pin.version,
    revision: pin.revision,
    title: definition.title,
  };
}

function previewOf(definition: WorkflowDefinition): PinPreview {
  return {
    ...summaryOf(definition),
    firstStep: definition.entryStep,
    firstStepTitle: stepOf(definition, definition.entryStep).title,
    steps: definition.steps.map((step) => ({
      id: step.id,
      title: step.title,
      next: step.transitions.map((transition) =>
        transition.target.kind === 'step' ? transition.target.step : 'end',
      ),
    })),
  };
}

/** The drafts a producing step owns (D06), as the proposals that keep them unchanged. */
function ownedDrafts(tasks: ExecutionTasks, stepId: string): TaskProposal[] {
  return tasks.tasks
    .filter((task) => ownsDraft({ step: stepId }, task))
    .map((task) => ({
      id: task.taskId,
      title: task.title,
      ...(task.summary !== undefined ? { summary: task.summary } : {}),
      type: task.type,
      ...(task.dependsOn.length > 0 ? { dependsOn: task.dependsOn } : {}),
    }));
}

export function presentHandoff(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  handoff: Handoff | undefined,
): PresentedHandoff | undefined {
  if (handoff?.kind !== 'transition') {
    return handoff;
  }

  const record = run.attempts.find(
    (attempt) => attempt.step === handoff.from.step && attempt.attempt === handoff.from.attempt,
  );
  const by = record?.finishedBy ?? record?.actor;
  const step = findStep(definition, handoff.from.step);
  const label =
    step?.kind === 'work'
      ? step.transitions.find((transition) => transition.id === handoff.transition)?.label
      : undefined;
  const verdict = step ? transitionVerdict(step, { id: handoff.transition }) : undefined;

  return {
    ...handoff,
    ...(label !== undefined ? { label } : {}),
    ...(verdict !== undefined ? { verdict } : {}),
    from: {
      ...handoff.from,
      title: step?.title ?? handoff.from.step,
      ...(record?.endedAt ? { at: record.endedAt } : {}),
      ...(by ? { actor: by } : {}),
    },
  };
}

function stepOf(definition: WorkflowDefinition, id: string): WorkflowStep {
  const step = findStep(definition, id);
  if (!step) {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The run refers to an unknown step "${id}".`);
  }

  return step;
}

/** The run (absent before a first start) and definition a step's Session choices are read from. */
interface SessionHistory {
  readonly run?: WorkflowRun;
  readonly definition: WorkflowDefinition;
}

/** The Sessions a new attempt of `step` is judged against, each with what a client would get. */
function sessionOptionCandidates(
  history: SessionHistory,
  step: WorkStep,
  archetype: AgentArchetype,
): SessionOptionCandidate[] {
  const { definition } = history;
  const optionOf = (candidate: SessionCandidate): SessionReuseOption => ({
    sessionId: candidate.sessionId,
    source: candidate.source,
    origin: {
      step: candidate.origin.step,
      stepTitle: findStep(definition, candidate.origin.step)?.title ?? candidate.origin.step,
      attempt: candidate.origin.attempt,
      at: candidate.origin.at,
    },
    available: candidate.refusal === undefined,
    ...(candidate.refusal !== undefined ? { reason: candidate.refusal } : {}),
    launch: reuseLaunch(archetype, candidate),
  });

  return stepSessionCandidates(history, step, archetype).map((candidate) => ({
    sessionId: candidate.sessionId,
    provider: candidate.provider,
    ...(candidate.refusal !== undefined ? { refusal: candidate.refusal } : {}),
    ...(candidate.roleOrder !== undefined ? { roleOrder: candidate.roleOrder } : {}),
    option: optionOf(candidate),
  }));
}

/** The Session options of the candidates, as the definitions and the run's history decide them. */
function sessionOptionsOf(candidates: readonly SessionOptionCandidate[]): SessionOptions {
  const choices = chooseSessions(candidates);
  const reuse = choices.reuse.map((candidate) => candidate.option);

  return {
    preferred: choices.preferred,
    canStartFresh: true,
    canReuseCurrent: reuse.some((entry) => entry.source === 'current' && entry.available),
    reuse,
    ...(choices.omitted !== undefined ? { omitted: choices.omitted } : {}),
  };
}

/**
 * The projection with what the Runtime chooses the default from on the agent options a new attempt
 * would start from: every Session of the run and the recommendation facts.
 */
function withRecommendationFacts(
  projection: ActionProjection,
  snapshot: ExecutionSnapshot,
  catalogue: ExecutionCatalogue,
): ActionProjection {
  const { subject, position, actions } = projection;
  const run =
    subject.kind === 'specification'
      ? snapshot.specification?.value.run
      : snapshot.runs.find(({ value }) => value.taskId === subject.taskId)?.value.run;
  // Before a first start: the definition the run would pin, as the projection resolved it.
  const definition = run
    ? pinnedDefinitionIfUnchanged(catalogue, run)
    : projection.workflow && catalogue.workflow(projection.workflow.workflowId);
  if (!definition) {
    return projection;
  }

  const signals = run
    ? runFindings(definition, run, findingDecisionsOf(snapshot, subject))?.signals
    : undefined;
  const history = { ...(run ? { run } : {}), definition };

  const extended = (option: AgentOption, stepId: string): AgentOption => {
    const step = findStep(definition, stepId);
    const archetype =
      step?.kind === 'work' ? catalogue.archetype(step.annotations.archetype ?? '') : undefined;
    if (!option.session || step?.kind !== 'work' || !archetype) {
      return option;
    }

    const candidates = sessionOptionCandidates(history, step, archetype);
    const facts = recommendationFacts({
      ...history,
      step,
      archetype,
      ...(signals ? { signals } : {}),
    });

    return { ...option, session: { ...option.session, candidates, facts } };
  };

  const hand = actions.handToAgent;

  return {
    ...projection,
    position:
      'next' in position && position.next
        ? {
            ...position,
            next: {
              ...position.next,
              agent: extended(position.next.agent, position.next.step.id),
            },
          }
        : position,
    ...(hand
      ? {
          actions: { ...actions, handToAgent: { ...hand, agent: extended(hand.agent, hand.step) } },
        }
      : {}),
  };
}

/**
 * The agent option of a step a new attempt would start (D10, ADR 0030): the agent of a new Session
 * from the archetype's settings (what it leaves empty the owner chooses at the start), and the
 * Sessions the attempt may work in, from the same resolution the start checks.
 */
function agentOptionOf(
  step: WorkflowStep,
  catalogue: Pick<ExecutionCatalogue, 'archetype'>,
  history: SessionHistory,
): AgentOption {
  if (step.kind !== 'work') {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'The next step of the run is not a work step.',
    );
  }

  if (!step.executors.includes('agent')) {
    return { kind: 'unavailable', reason: 'not-an-executor' };
  }

  const archetypeId = step.annotations.archetype ?? '';
  const archetype = catalogue.archetype(archetypeId);
  const fresh = resolveAgentLaunch(archetypeId, archetype);
  if (!archetype) {
    return { kind: 'unavailable', reason: 'archetype-missing' };
  }

  const session = sessionOptionsOf(sessionOptionCandidates(history, step, archetype));
  if (fresh.kind === 'launch') {
    return { kind: 'available', launch: fresh.launch, session };
  }

  // The archetype's agent is a suggestion: where it leaves the provider or the model of a new
  // Session empty, the owner chooses them for this start instead of being told no agent is chosen
  // (#317).
  if (fresh.unassigned) {
    return {
      kind: 'available',
      launch: fresh.unassigned,
      ...(fresh.unassigned.provider === '' ? { providerRequired: true as const } : {}),
      modelRequired: true,
      session,
    };
  }

  return { kind: 'unavailable', reason: fresh.reason, session };
}

export function startable(
  step: WorkflowStep,
  catalogue: Pick<ExecutionCatalogue, 'archetype'>,
  history: SessionHistory,
): StartableStep {
  return {
    step: describeStep(step),
    human: step.kind === 'work' && step.executors.includes('human'),
    agent: agentOptionOf(step, catalogue, history),
  };
}

/** Where the gates of a subject's steps are evaluated (read-only). */
interface GateReading {
  readonly subject: WorkflowSubject;
  readonly documents: GateDocuments;
  /**
   * A Specification's Tasks now: a `drafts` gate of a step that produces Tasks judges the step's
   * drafts among them. Read on first use.
   */
  readonly tasks?: () => readonly ExecutionTask[];
  /** The Specification's agent notes now, for a `notes` gate (read on first use). */
  readonly notes: GateNotes;
}

/** The notes of `notes`, read once however many gates of the projection judge them. */
function onceGateNotes(notes: GateNotes): GateNotes {
  let read: Promise<CompletionNotes> | undefined;

  return { read: () => (read ??= notes.read()) };
}

/** The drafts a `drafts` gate of `step` judges now; none for a step that produces no Tasks. */
function gateDraftsFor(gates: GateReading, step: WorkflowStep): GateDrafts | undefined {
  return step.kind === 'work' && step.annotations.produces === 'tasks' && gates.tasks
    ? gateDraftsOf({
        documents: gates.documents,
        specId: gates.subject.specId,
        step: step.id,
        tasks: gates.tasks(),
      })
    : undefined;
}

/** The startable step with the status of its entry gates, when it declares any. */
async function withEntryGates(
  gates: GateReading,
  step: WorkflowStep,
  next: StartableStep,
): Promise<StartableStep> {
  const declared = step.kind === 'work' ? entryGatesOf(step) : [];
  if (declared.length === 0) {
    return next;
  }

  return {
    ...next,
    entryGates: await evaluateGates(gates.documents, gates.subject, declared, {
      notes: gates.notes,
    }),
  };
}

/** The unsatisfied entry gates of the next step, as a start blocker. */
function entryGateBlockers(next: StartableStep): StartBlocker[] {
  const unsatisfied = (next.entryGates ?? []).filter((gate) => gate.status === 'unsatisfied');

  return unsatisfied.length > 0 ? [{ kind: 'gates-unsatisfied', gates: unsatisfied }] : [];
}

/**
 * The steps whose gates relate to documents at `position` (`documentRelationsOf`): before a start
 * the step a start would activate (it starts now); at a step, that step and the one every transition
 * of it leads to (it starts later).
 */
export function relationStepsOf(
  definition: WorkflowDefinition,
  position: ActionPosition,
): RelationSteps {
  switch (position.kind) {
    case 'not-started':
    case 'ready':
      return { next: { step: stepOf(definition, position.next.step.id), startsNow: true } };
    case 'blocked':
      return position.next
        ? { next: { step: stepOf(definition, position.next.step.id), startsNow: true } }
        : {};
    // The confirmation of a held result judges the step's exit gates again.
    case 'active':
    case 'awaiting-confirmation':
    case 'waiting': {
      const step = stepOf(definition, position.step.id);
      const target = onlyTarget(step);

      return {
        ...(position.kind !== 'waiting' ? { active: step } : {}),
        ...(target !== undefined
          ? { next: { step: stepOf(definition, target), startsNow: false } }
          : {}),
      };
    }

    case 'terminal':
      return {};
  }
}

/** The projection with the relations of the documents its gates name. */
async function withDocumentRelations<P extends Pick<ActionProjection, 'position'>>(
  gates: GateReading,
  definition: WorkflowDefinition,
  projection: P,
): Promise<P & Pick<ActionProjection, 'documentRelations'>> {
  return {
    ...projection,
    documentRelations: await documentRelationsOf(
      gates.documents,
      gates.subject,
      relationStepsOf(definition, projection.position),
      (step) => gateDraftsFor(gates, step),
    ),
  };
}

/** The entry step of a run that does not exist yet: an agent would start it in a fresh Session. */
function firstStepOf(
  definition: WorkflowDefinition,
  catalogue: ExecutionCatalogue,
  gates: GateReading,
): Promise<StartableStep> {
  const entry = stepOf(definition, definition.entryStep);

  return withEntryGates(gates, entry, startable(entry, catalogue, { definition }));
}

/** A first start: `not-started` with its preview, or `blocked` with the preview. */
async function firstStart(
  definition: WorkflowDefinition,
  catalogue: ExecutionCatalogue,
  gates: GateReading,
  checks: readonly StartBlocker[],
  expectedRevision: boolean,
): Promise<Pick<ActionProjection, 'workflow' | 'position' | 'actions'>> {
  const preview = previewOf(definition);
  const next = await firstStepOf(definition, catalogue, gates);
  const blockers = [...checks, ...entryGateBlockers(next)];

  return {
    workflow: summaryOf(definition),
    position:
      blockers.length > 0
        ? { kind: 'blocked', blockers, preview, next }
        : { kind: 'not-started', preview, next },
    actions:
      blockers.length === 0 && next.human
        ? {
            start: {
              step: next.step.id,
              firstStart: true,
              ...(expectedRevision ? { expectedWorkflowRevision: preview.revision } : {}),
            },
          }
        : {},
  };
}

interface RunInput {
  readonly definition: WorkflowDefinition;
  readonly run: WorkflowRun;
  readonly catalogue: ExecutionCatalogue;
  /** Why the next step cannot start, asked only when the run is ready. */
  readonly startBlockers: () => Promise<readonly StartBlocker[]>;
  /** The owner may return the run: always a Specification, a Task only while its status is `ready`. */
  readonly returnable: boolean;
  /** A Task with a pending document change (D03): a finish that writes its folder is refused. */
  readonly documentChangePending: boolean;
  /** Whether a change of one of a Task's documents is pending (D03). */
  readonly taskDocumentChangePending: (specId: string, taskId: string) => Promise<boolean>;
  readonly tasks: ExecutionTasks;
  /** The snapshot read: the content revisions of what a Confirm applies (`confirmsDigest`). */
  readonly snapshot: ExecutionSnapshot;
  /** The document files of a draft a Confirm approves (`confirmsDigest`). */
  readonly references: Pick<TaskReferences, 'taskDocumentRevisions'>;
  readonly gates: GateReading;
  readonly answers: () => Promise<ResultAnswers>;
}

/**
 * The results of an active work step, each with the exit gates that apply to it (a gate `when`
 * names its results). Every gate is read once, whichever results it applies to.
 */
async function stepExits(
  input: RunInput,
  step: Extract<WorkflowStep, { kind: 'work' }>,
): Promise<StepExit[]> {
  const statuses = new Map(
    (
      await evaluateGates(
        input.gates.documents,
        input.gates.subject,
        step.annotations.exitGates ?? [],
        { drafts: gateDraftsFor(input.gates, step), notes: input.gates.notes },
      )
    ).map((status) => [status.id, status] as const),
  );

  return describeTransitions(input.definition, step).map((transition) => {
    const gates = exitGatesFor(step, transition.result).flatMap(
      (gate) => statuses.get(gate.id) ?? [],
    );

    return { ...transition, ...(gates.length > 0 ? { gates } : {}) };
  });
}

/**
 * The finish transitions of an active work step: its results (`stepExits`) with whether each can
 * be taken now.
 */
async function finishTransitions(
  input: RunInput,
  step: Extract<WorkflowStep, { kind: 'work' }>,
  exits: readonly StepExit[],
): Promise<NonNullable<WorkflowActions['finish']>['transitions']> {
  // The open Tasks whose document change is pending (D03): a finish cannot close them, since that
  // writes their folder. Asked once, only when a transition waits for open or undecided Tasks.
  const anyOpen = describeTransitions(input.definition, step).some(
    (transition) =>
      enteredWaitStep(input.definition, input.gates.subject, transition.target) !== undefined ||
      tasksOpenAtCompletion(
        input.gates.subject,
        transition.target,
        input.tasks.tasks,
        input.tasks.broken,
      ).length > 0,
  );
  const busy = new Set<string>();
  if (anyOpen) {
    for (const task of input.tasks.tasks) {
      if (
        !isTaskClosed(task) &&
        (await input.taskDocumentChangePending(input.gates.subject.specId, task.taskId))
      ) {
        busy.add(task.taskId);
      }
    }
  }

  // The notes a Specification completion waits for, read once when one may complete.
  const completing = (target: StepExit['target']) =>
    input.gates.subject.kind === 'specification' &&
    target.kind === 'terminal' &&
    target.outcome === 'completed';
  const notes = exits.some((transition) => completing(transition.target))
    ? await input.gates.notes.read()
    : undefined;
  const decisions = openDecisionsOf(notes?.entries ?? []);
  const unaccounted = openNotesOf(notes?.entries ?? []);
  const allowed = input.definition.annotations.openNotesAtCompletion === 'allow';

  const blocking = blockingOf(
    foldFindings(input.run, findingDecisionsOf(input.snapshot, input.gates.subject)),
    step.id,
  ).map((finding) => finding.id);

  return exits.map((transition, index) => {
    const declared = step.transitions[index];
    const openFindings = transitionVerdict(step, transition) === 'passes' ? blocking : [];
    const gates = transition.gates ?? [];
    const openDecisions = completing(transition.target) ? decisions : [];
    const openNotes = completing(transition.target) ? unaccounted : [];
    // The finish asks the same rule (`advance`) on the state after its own input, so a finish
    // whose own Task list, decisions or effects can close every open Task may still complete.
    const open = tasksOpenAtCompletion(
      input.gates.subject,
      transition.target,
      input.tasks.tasks,
      input.tasks.broken,
    );
    const closable =
      open.length > 0
        ? finishClosingOpenTasks({
            subject: input.gates.subject,
            target: transition.target,
            tasks: input.tasks.tasks,
            broken: input.tasks.broken,
            ...(step.annotations.produces === 'tasks' ? { producingStep: step.id } : {}),
            decisions: input.gates.subject.kind === 'specification',
            effects: declared?.annotations.effects ?? [],
            documentChangePending: busy,
          })
        : undefined;
    const undecided = enteredWaitStep(input.definition, input.gates.subject, transition.target)
      ? undecidedTasks(afterEffects(input.tasks.tasks, declared?.annotations.effects ?? []), {
          ...(step.annotations.produces === 'tasks' ? { producingStep: step.id } : {}),
          documentChangePending: busy,
        })
      : [];
    const resolvable =
      closable !== undefined ||
      (undecided.length > 0 && undecided.every((task) => task.settledBy.length > 0));
    const pendingOpen = [...open, ...undecided]
      .filter((task) => busy.has(task.taskId))
      .map((task) => task.taskId);
    const unavailable =
      input.documentChangePending && declared?.annotations.escalate
        ? ('task-document-change' as const)
        : open.length > 0
          ? ('tasks-open' as const)
          : openDecisions.length > 0
            ? ('decisions-open' as const)
            : completing(transition.target) && (notes?.unreadable.length ?? 0) > 0
              ? ('notes-unreadable' as const)
              : openNotes.length > 0 && !allowed
                ? ('notes-open' as const)
                : undecided.length > 0
                  ? ('tasks-undecided' as const)
                  : gates.some((gate) => gate.status === 'unsatisfied')
                    ? ('gate-unsatisfied' as const)
                    : openFindings.length > 0
                      ? ('findings-open' as const)
                      : undefined;

    return {
      ...transition,
      ...(unavailable ? { unavailable } : {}),
      ...(open.length > 0 ? { openTasks: open } : {}),
      ...(openDecisions.length > 0 ? { openDecisions } : {}),
      ...(openNotes.length > 0 ? { openNotes } : {}),
      ...(openFindings.length > 0 ? { openFindings } : {}),
      ...(undecided.length > 0 ? { undecidedTasks: undecided } : {}),
      ...(resolvable ? { resolvableByFinish: true as const } : {}),
      ...(closable ? { closableTasks: closable } : {}),
      ...(pendingOpen.length > 0 ? { documentChangePending: pendingOpen } : {}),
    };
  });
}

/** The Tasks as a transition's declared effects leave them. */
function afterEffects(
  tasks: readonly ExecutionTask[],
  effects: Parameters<typeof applyTaskEffects>[1],
): ExecutionTask[] {
  const changed = new Map(applyTaskEffects(tasks, effects).map((task) => [task.taskId, task]));

  return tasks.map((task) => changed.get(task.taskId) ?? task);
}

/**
 * The Tasks a Confirm would leave undecided at the wait step its result enters, after the result's
 * Task decisions and effects; none when it enters no wait step.
 */
async function undecidedAtConfirm(
  input: RunInput,
  declared: { readonly annotations: { readonly effects: Parameters<typeof applyTaskEffects>[1] } },
  target: StepExit['target'],
  decisions: readonly { readonly taskId: string; readonly status: ExecutionTask['status'] }[],
): Promise<UndecidedTask[]> {
  const { subject } = input.gates;
  if (enteredWaitStep(input.definition, subject, target) === undefined) {
    return [];
  }

  const statuses = new Map(decisions.map((entry) => [entry.taskId, entry.status] as const));
  const planned = afterEffects(
    input.tasks.tasks.map((task) => ({
      ...task,
      status: statuses.get(task.taskId) ?? task.status,
    })),
    declared.annotations.effects,
  );
  const undecided = undecidedTasks(planned);
  const pending = new Set<string>();
  for (const { taskId } of undecided) {
    if (await input.taskDocumentChangePending(subject.specId, taskId)) {
      pending.add(taskId);
    }
  }

  return undecidedTasks(planned, { documentChangePending: pending });
}

/** The position and the workflow actions of a run whose pinned definition is loaded. */
async function runProjection(
  input: RunInput,
): Promise<Pick<ActionProjection, 'workflow' | 'position' | 'actions' | 'handoff' | 'findings'>> {
  const { definition, run } = input;
  const findings = runFindings(
    definition,
    run,
    findingDecisionsOf(input.snapshot, input.gates.subject),
  );
  const handoff = presentHandoff(definition, run, handoffOf(run));
  const common = {
    workflow: summaryOf(definition),
    ...(handoff ? { handoff } : {}),
    ...(findings ? { findings } : {}),
  };
  const position = run.position;
  if (position.state === 'terminal') {
    const abandonment = run.abandonment;

    return {
      ...common,
      position: {
        kind: 'terminal',
        outcome: position.outcome,
        ...(abandonment
          ? {
              abandonment: {
                at: abandonment.at,
                reason: abandonment.reason,
                actor: abandonment.actor,
              },
            }
          : {}),
      },
      actions: {},
    };
  }

  const returns = input.returnable ? returnTargets(definition, run) : [];
  const returnAction = returns.length > 0 ? { return: { targets: returns } } : {};
  if (position.state === 'not-started') {
    // Every start creates and activates a run in one change, so a stored run never rests here.
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'A stored run has not started.');
  }

  if (position.state === 'ready') {
    const ready = stepOf(definition, position.step);
    const next = await withEntryGates(
      input.gates,
      ready,
      startable(ready, input.catalogue, { run, definition }),
    );
    const blockers = [...(await input.startBlockers()), ...entryGateBlockers(next)];

    return {
      ...common,
      position: blockers.length > 0 ? { kind: 'blocked', blockers, next } : { kind: 'ready', next },
      actions: {
        ...(blockers.length === 0 && next.human
          ? { start: { step: next.step.id, firstStart: false } }
          : {}),
        ...returnAction,
      },
    };
  }

  if (position.state === 'awaiting-confirmation') {
    return { ...common, ...(await awaitingProjection(input)) };
  }

  const step = stepOf(definition, position.step);
  if (step.kind === 'wait') {
    const { tasks, broken } = input.tasks;
    const ids = [
      ...tasks.filter((task) => !isTaskClosed(task)).map((task) => task.taskId),
      ...broken,
    ].sort();
    const decision = waitDecision(step.id, tasks, broken);

    return {
      ...common,
      position: {
        kind: 'waiting',
        step: describeStep(step),
        blockingTasks: { count: ids.length, ids },
        totalTasks: tasks.length + broken.length,
        ...(decision.kind === 'attention' &&
        (decision.reason === 'tasks-stuck' || decision.reason === 'task-escalated')
          ? {
              attention: {
                reason: decision.reason,
                ...(decision.taskIds ? { taskIds: decision.taskIds } : {}),
                ...(decision.blocking ? { blocking: decision.blocking } : {}),
              },
            }
          : {}),
      },
      actions: returnAction,
    };
  }

  const attempt = activeAttempt(run);
  if (!attempt?.actor) {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The active work attempt has no actor.');
  }

  const exits = await stepExits(input, step);
  // The attempt this one followed, when it was taken over (Take over, or Hand to agent), or the
  // interrupted attempt it continues: the record just before it (ADR 0036).
  const previous = run.attempts.find(
    (record) => record.step === attempt.step && record.attempt === attempt.attempt - 1,
  );
  const continued = run.attempts.at(-2);

  return {
    ...common,
    position: {
      kind: 'active',
      step: describeStep(step),
      attempt: {
        number: attempt.attempt,
        startedAt: attempt.startedAt,
        actor: attempt.actor,
        ...(previous?.outcome?.kind === 'taken-over'
          ? attempt.actor.class === 'human'
            ? { takenOverFrom: { attempt: previous.attempt } }
            : { handedOverFrom: { attempt: previous.attempt } }
          : {}),
        ...(run.attempts.at(-1) === attempt &&
        continued?.step === attempt.step &&
        continued.outcome?.kind === 'interrupted'
          ? { continuesFrom: { attempt: continued.attempt } }
          : {}),
      },
      exits,
    },
    actions: {
      // Hand to agent: only from the owner's attempt of a step an agent may do.
      ...(attempt.actor.class === 'human' && step.executors.includes('agent')
        ? {
            handToAgent: {
              step: step.id,
              attempt: attempt.attempt,
              agent: agentOptionOf(step, input.catalogue, { run, definition }),
            },
          }
        : {}),
      // A person never finishes an agent's attempt (the core refuses it).
      ...(attempt.actor.class === 'human'
        ? {
            finish: {
              step: step.id,
              attempt: attempt.attempt,
              transitions: await finishTransitions(input, step, exits),
              ...(describeStep(step).produces === 'tasks'
                ? { drafts: ownedDrafts(input.tasks, step.id) }
                : {}),
            },
          }
        : {}),
      ...returnAction,
    },
  };
}

/**
 * A run waiting for the owner's confirmation of an agent's result (D17): the attempt that ended, the
 * agent's proposal (its result with where it goes and the exit gates it needs now, its feedback and
 * artifacts) and what Confirm applies besides moving on: the drafts `approve-draft-tasks` approves
 * (the Specification's drafts as they are now) and the agent's Task decisions. The owner's actions
 * are Confirm and Reject; nothing else moves the run (no start, finish or return). While the owner's
 * answer is saved they can only withdraw it (ADR 0049).
 */
async function awaitingProjection(
  input: RunInput,
): Promise<Pick<ActionProjection, 'position' | 'actions'>> {
  const { definition, run } = input;
  const record = awaitingAttempt(run);
  const outcome = record?.outcome;
  const step = record ? stepOf(definition, record.step) : undefined;
  if (!record?.actor || outcome?.kind !== 'transition' || step?.kind !== 'work') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'The awaited attempt has no pending result.');
  }

  const transition = (await stepExits(input, step)).find(
    (candidate) => candidate.id === outcome.transition,
  );
  const declared = step.transitions.find((candidate) => candidate.id === outcome.transition);
  if (!transition || !declared) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The run refers to an unknown transition "${outcome.transition}" of the step "${step.id}".`,
    );
  }

  const confirms = await resultConfirmsOf(
    declared.annotations.effects,
    input.tasks.tasks,
    input.snapshot,
    record,
    input.references,
  );
  const ref = { step: record.step, attempt: record.attempt };
  const answer = answerOf(await input.answers(), record);
  const { conflicts } = pendingTaskDecisions(input.tasks.tasks, confirms.taskDecisions);
  const undecided = await undecidedAtConfirm(
    input,
    declared,
    transition.target,
    confirms.taskDecisions,
  );

  return {
    position: {
      kind: 'awaiting-confirmation',
      step: describeStep(step),
      attempt: {
        number: record.attempt,
        startedAt: record.startedAt,
        ...(record.endedAt !== undefined ? { endedAt: record.endedAt } : {}),
        actor: record.actor,
      },
      proposal: {
        transition,
        ...(outcome.feedback !== undefined ? { feedback: outcome.feedback } : {}),
        artifacts: outcome.artifacts,
      },
      confirms: {
        ...(confirms.approvesDrafts !== undefined
          ? { approvesDrafts: confirms.approvesDrafts.map((draft) => draft.taskId) }
          : {}),
        ...(confirms.taskDecisions.length > 0
          ? {
              taskDecisions: confirms.taskDecisions.map(({ hold: _hold, ...decision }) => decision),
            }
          : {}),
      },
      confirmsDigest: confirmsDigestOf(confirms),
      ...(answer ? { answer } : {}),
    },
    // While an attempt commit waits, both are `unavailable` (`withAttemptCommitWait`).
    actions:
      answer?.state === 'saved'
        ? { withdrawAnswer: { ...ref, requestId: answer.requestId } }
        : {
            confirm: {
              ...ref,
              ...(conflicts.length > 0
                ? {
                    unavailable: {
                      reason: 'task-decisions-conflict' as const,
                      conflictingDecisions: conflicts,
                    },
                  }
                : undecided.length > 0
                  ? {
                      unavailable: {
                        reason: 'tasks-undecided' as const,
                        undecidedTasks: undecided,
                      },
                    }
                  : {}),
            },
            reject: ref,
          },
  };
}

/** The declared returns to steps the run reached, as `returnToStep` allows them. */
function returnTargets(definition: WorkflowDefinition, run: WorkflowRun) {
  return definition.returns
    .filter((entry) => run.attempts.some((record) => record.step === entry.step))
    .map((entry) => ({
      step: entry.step,
      title: stepOf(definition, entry.step).title,
      ...(entry.label !== undefined ? { label: entry.label } : {}),
      feedback: entry.feedback,
      ...(producesTasks(definition, entry.step) ? { producesTasks: true as const } : {}),
    }));
}

/** An agent may draft Tasks in the step. */
function producesTasks(definition: WorkflowDefinition, stepId: string): boolean {
  const step = stepOf(definition, stepId);

  return (
    step.kind === 'work' &&
    step.annotations.produces === 'tasks' &&
    step.executors.includes('agent')
  );
}

/** The task types the policy allows whose workflow is a defined Task workflow. */
function taskTypeOptions(catalogue: ExecutionCatalogue, allowedTypes: TaskTypes): TaskTypeOption[] {
  return catalogue.taskTypes().flatMap((type) => {
    const workflow = catalogue.workflow(type.workflow);
    if (!isTaskTypeAllowed(allowedTypes, type.id) || workflow?.annotations.subject !== 'task') {
      return [];
    }

    return [
      {
        id: type.id,
        title: type.title,
        description: type.description,
        useWhen: type.useWhen,
        workflow: {
          id: workflow.id,
          title: workflow.title,
          steps: workflow.steps
            .filter((step) => step.kind === 'work')
            .map((step) => ({ id: step.id, title: describeStep(step).title })),
        },
      },
    ];
  });
}

/** The items that stand beside a subject's workflow item and are never its `attention`. */
const BESIDE_REASONS: ReadonlySet<AttentionItem['reason']> = new Set([
  'decision-required',
  'decision-unexecuted',
  'notes-open',
  'notes-unreadable',
  'findings-repeat',
]);

/** A projection with the Specification's decision facts (`decisions`), where they resolve. */
const withDecisionFacts = (
  projection: ActionProjection,
  decisions: DecisionFacts | undefined,
): ActionProjection => (decisions !== undefined ? { ...projection, decisions } : projection);

/** The item `deriveAttention` derived for the subject, as the projection carries it. */
function ownAttention(
  derived: readonly AttentionItem[],
  subject: WorkflowSubject,
): Pick<ActionProjection, 'attention'> {
  // An item of `BESIDE_REASONS` (decisions, #328 S2, notes, findings, ADR 0040) is not its workflow
  // item: the workspace reads them (`findings.signals` has the latter in the projection).
  const own = derived.find(
    (item) =>
      !BESIDE_REASONS.has(item.reason) &&
      (subject.kind === 'specification'
        ? item.subject.kind === 'specification'
        : item.subject.kind === 'task' && item.subject.taskId === subject.taskId),
  );

  return own ? { attention: own } : {};
}

async function specificationProjection(
  dependencies: ActionDependencies,
  snapshot: ExecutionSnapshot,
  subject: Extract<WorkflowSubject, { kind: 'specification' }>,
  derived: readonly AttentionItem[],
  read: Pick<TaskProjectionRead, 'decisions' | 'answers'>,
): Promise<ActionProjection> {
  return withDecisionFacts(
    {
      ...(await specificationPosition(dependencies, snapshot, subject, read)),
      ...ownAttention(derived, subject),
    },
    await read.decisions(),
  );
}

async function specificationPosition(
  dependencies: ActionDependencies,
  snapshot: ExecutionSnapshot,
  subject: Extract<WorkflowSubject, { kind: 'specification' }>,
  read: Pick<TaskProjectionRead, 'answers'>,
): Promise<ActionProjection> {
  const { catalogue } = dependencies;
  const specification: SpecificationLevelActions = {
    createTask: createTaskAvailability(snapshot),
    taskTypes: taskTypeOptions(catalogue, await effectiveTaskTypesOf(dependencies, snapshot)),
    ...(dependencies.specificationExit
      ? { exit: await dependencies.specificationExit.exitActions(snapshot) }
      : {}),
  };
  let tasks: readonly ExecutionTask[] | undefined;
  const gates: GateReading = {
    subject,
    documents: dependencies.references,
    tasks: () => (tasks ??= executionTasks(catalogue, snapshot).tasks),
    notes: onceGateNotes(gateNotesOf(dependencies.store, snapshot)),
  };
  const record = snapshot.specification?.value;
  if (!record) {
    const resolved = resolveSpecificationExecution(
      catalogue,
      await dependencies.references.archetype(subject.specId),
    );
    if (resolved.kind === 'problem') {
      return {
        subject,
        position: {
          kind: 'blocked',
          blockers: [{ kind: 'not-configured', message: resolved.message }],
        },
        actions: {},
        specification,
      };
    }

    return {
      subject,
      ...(await withDocumentRelations(
        gates,
        resolved.workflow,
        await firstStart(resolved.workflow, catalogue, gates, [], false),
      )),
      specification,
      outline: outlineOf(resolved.workflow, { kind: 'not-started' }),
    };
  }

  const definition = pinnedDefinitionIfUnchanged(catalogue, record.run);
  if (!definition) {
    return { subject, ...definitionChanged(record.run), specification };
  }

  return {
    subject,
    ...(await withDocumentRelations(
      gates,
      definition,
      await runProjection({
        definition,
        run: record.run,
        catalogue,
        startBlockers: () => Promise.resolve([]),
        returnable: true,
        // A Specification finish writes Task folders only through its input (drafts, decisions,
        // effects): the Tasks it would close are asked one by one (`taskDocumentChangePending`).
        documentChangePending: false,
        taskDocumentChangePending: (specId, taskId) =>
          dependencies.references.pendingDocumentChange(specId, taskId),
        tasks: executionTasks(catalogue, snapshot),
        snapshot,
        references: dependencies.references,
        gates,
        answers: read.answers,
      }),
    )),
    specification,
    outline: outlineOf(definition, outlinePositionOf(record.run)),
  };
}

function outlinePositionOf(run: WorkflowRun): OutlinePosition {
  const position = run.position;

  return position.state === 'terminal'
    ? { kind: 'ended' }
    : position.state === 'not-started'
      ? { kind: 'not-started' }
      : { kind: 'at', step: position.step };
}

function definitionChanged(run: WorkflowRun): Pick<ActionProjection, 'position' | 'actions'> {
  return {
    position: { kind: 'blocked', blockers: [{ kind: 'definition-changed', pinned: run.workflow }] },
    actions: {},
  };
}

/**
 * What every Task projection of one snapshot reads alike, derived once per read: the Tasks
 * (`executionTasks` replays every run) and the effective task types (they may read the archetype).
 */
export interface TaskProjectionRead {
  readonly tasks: ExecutionTasks;
  readonly allowedTypes: () => Promise<TaskTypes>;
  /**
   * The read is one Task's detail: it may list that Task's folder (`remove` names unregistered
   * files). A read of many Tasks does no per-Task filesystem work.
   */
  readonly detail: boolean;
  /** The Specification's agent notes for a `notes` gate, read once for every Task of the read. */
  readonly notes: GateNotes;
  /** The notes the attention judges (`specificationCompletionNotes`), read once. */
  readonly completionNotes: () => Promise<CompletionNotes | undefined>;
  readonly decisions: () => Promise<DecisionFacts | undefined>;
  /** The owner's answers to the results that wait for them (`readResultAnswers`), read once. */
  readonly answers: () => Promise<ResultAnswers>;
}

export function taskProjectionRead(
  dependencies: ActionDependencies,
  snapshot: ExecutionSnapshot,
  options: { readonly detail?: boolean } = {},
): TaskProjectionRead {
  let allowedTypes: Promise<TaskTypes> | undefined;
  let completion: Promise<CompletionNotes | undefined> | undefined;
  let decisions: Promise<DecisionFacts | undefined> | undefined;
  let answers: Promise<ResultAnswers> | undefined;
  const completionNotes = () =>
    (completion ??= specificationCompletionNotes(dependencies, snapshot));

  return {
    completionNotes,
    answers: () => (answers ??= readResultAnswers(dependencies.holds, snapshot)),
    decisions: () =>
      (decisions ??= completionNotes().then((notes) =>
        presentedDecisionFacts(dependencies, snapshot, notes?.entries ?? []),
      )),
    tasks: executionTasks(dependencies.catalogue, snapshot),
    allowedTypes: () => (allowedTypes ??= effectiveTaskTypesOf(dependencies, snapshot)),
    detail: options.detail === true,
    notes: onceGateNotes(gateNotesOf(dependencies.store, snapshot)),
  };
}

/**
 * The action projection of one Task of a snapshot already read (inside `serialize`), without its
 * authoring facts (`taskAuthoring`, which only `inspectActions` adds for one Task): its position,
 * start blockers, workflow actions, lifecycle actions and attention. A read of every Task asks this
 * for each, with one {@link TaskProjectionRead}, so no part of it walks the other Tasks' graph.
 */
export async function taskProjection(
  dependencies: ActionDependencies,
  snapshot: ExecutionSnapshot,
  subject: Extract<WorkflowSubject, { kind: 'task' }>,
  derived: readonly AttentionItem[],
  read: TaskProjectionRead = taskProjectionRead(dependencies, snapshot),
): Promise<ActionProjection> {
  return withDecisionFacts(
    await taskProjectionOf(dependencies, snapshot, subject, derived, read),
    await read.decisions(),
  );
}

async function taskProjectionOf(
  dependencies: ActionDependencies,
  snapshot: ExecutionSnapshot,
  subject: Extract<WorkflowSubject, { kind: 'task' }>,
  derived: readonly AttentionItem[],
  read: TaskProjectionRead,
): Promise<ActionProjection> {
  const { catalogue } = dependencies;
  const { tasks } = read;
  if (tasks.broken.includes(subject.taskId)) {
    const issue = snapshot.issues.find(
      (candidate): candidate is Extract<TaskResourceIssue, { kind: 'broken' | 'dangling' }> =>
        (candidate.kind === 'broken' || candidate.kind === 'dangling') &&
        candidate.taskId === subject.taskId,
    );
    const reason = unavailable<TaskActionUnavailableReason>('broken');

    return {
      subject,
      position: {
        kind: 'blocked',
        blockers: [{ kind: 'broken', reason: issue?.reason ?? 'position' }],
      },
      actions: {},
      task: {
        approve: reason,
        hold: reason,
        resume: reason,
        cancel: reason,
        remove: reason,
        editDetails: reason,
        editContext: reason,
        editDependencies: reason,
      },
      ...ownAttention(derived, subject),
    };
  }

  const loaded = loadTask(catalogue, snapshot, subject.taskId, tasks);
  const { task } = loaded;
  const { lifecycle, pending } = await taskLifecycleOf(dependencies, snapshot, loaded, read.detail);
  const readinessBlockers = () => taskReadinessBlockers(task, tasks.tasks);
  const contextBlockers = () => contextBlockersOf(dependencies, task);
  const gates: GateReading = { subject, documents: dependencies.references, notes: read.notes };
  const run = task.run;
  if (!run) {
    const { workflow, blockers: typeBlockers } = await taskWorkflowOf(catalogue, read, task);
    const blockers = [...readinessBlockers(), ...typeBlockers, ...(await contextBlockers())];
    // A Task on hold has no start-blocker item: the item of its hold, if any, is derived
    // (`heldTaskAttention`), as for a Task with a run.
    if (!workflow) {
      const attention = startBlockerAttention(subject, blockers, undefined, tasks.broken);

      return {
        subject,
        position: { kind: 'blocked', blockers },
        actions: {},
        task: lifecycle,
        ...(attention ? { attention } : ownAttention(derived, subject)),
      };
    }

    const started = await firstStart(workflow, catalogue, gates, blockers, true);
    const first = read.detail ? await withDocumentRelations(gates, workflow, started) : started;
    const attention =
      first.position.kind === 'blocked'
        ? startBlockerAttention(subject, first.position.blockers, first.position.next, tasks.broken)
        : undefined;

    return {
      subject,
      ...first,
      task: lifecycle,
      ...(attention ? { attention } : ownAttention(derived, subject)),
    };
  }

  const definition = pinnedDefinitionIfUnchanged(catalogue, run);
  if (!definition) {
    return {
      subject,
      ...definitionChanged(run),
      task: lifecycle,
      ...ownAttention(derived, subject),
    };
  }

  const projection = await runProjection({
    definition,
    run,
    catalogue,
    startBlockers: async () => [...readinessBlockers(), ...(await contextBlockers())],
    returnable: task.status === 'ready',
    documentChangePending: pending,
    taskDocumentChangePending: (specId, taskId) =>
      dependencies.references.pendingDocumentChange(specId, taskId),
    tasks,
    snapshot,
    references: dependencies.references,
    gates,
    answers: read.answers,
  });

  return {
    subject,
    ...(read.detail ? await withDocumentRelations(gates, definition, projection) : projection),
    task: lifecycle,
    ...ownAttention(derived, subject),
  };
}

/** The workflow a Task's first start would follow, or why its type cannot start one. */
async function taskWorkflowOf(
  catalogue: ExecutionCatalogue,
  read: TaskProjectionRead,
  task: ExecutionTask,
): Promise<{ readonly workflow?: WorkflowDefinition; readonly blockers: StartBlocker[] }> {
  try {
    return {
      workflow: resolveTaskType({
        type: task.type,
        allowed: await read.allowedTypes(),
        taskType: (id) => catalogue.taskType(id),
        workflow: (id) => catalogue.workflow(id),
      }).workflow,
      blockers: [],
    };
  } catch (error) {
    return { blockers: [typeBlockerOf(error)] };
  }
}

/** The required context of a Task that does not resolve: stale (a person fixes it) or awaited. */
async function contextBlockersOf(
  dependencies: ActionDependencies,
  task: ExecutionTask,
): Promise<StartBlocker[]> {
  const issues = (await unresolvedContext(dependencies, task.specId, task.taskId, task)).filter(
    (issue) => issue.entry.required,
  );
  const stale = issues.filter((issue) => !isAwaited(issue));
  const awaited = issues.flatMap((issue) =>
    isAwaited(issue) && issue.entry.kind !== 'instructions'
      ? [{ index: issue.index, kind: issue.entry.kind }]
      : [],
  );

  return [
    ...(stale.length > 0
      ? [
          {
            kind: 'context-unresolved' as const,
            entries: stale.map((issue) => ({
              index: issue.index,
              kind: issue.entry.kind,
              reason: issue.reason,
            })),
          },
        ]
      : []),
    ...(awaited.length > 0 ? [{ kind: 'context-awaited' as const, entries: awaited }] : []),
  ];
}

/** What a list row needs of an approved Task that has not started. */
export interface UnstartedTaskStanding {
  /** It can start now: the action projection would find no start blocker. */
  readonly startable: boolean;
  /** Its start-blocker attention item, if a person has to fix something before it can start. */
  readonly attention?: AttentionItem;
}

/**
 * {@link taskProjection}'s start rule for an approved Task that has not started, reduced to what a
 * list row needs (whether it can start, and its start-blocker attention), with the same blockers in
 * the same precedence (`startBlockerAttention`). It stops reading as soon as the answer is decided:
 * a type or an unsatisfiable dependency decides without any lookup, context is looked up only when
 * neither does, and the entry gates of the first step (which read the Task's documents) are
 * evaluated only for a Task no dependency still keeps waiting. No preview, actions, lifecycle or
 * document relations are built. An item it returns names the step only when the gates decided it.
 */
export async function unstartedTaskStanding(
  dependencies: ActionDependencies,
  read: TaskProjectionRead,
  task: ExecutionTask,
): Promise<UnstartedTaskStanding> {
  const subject = { kind: 'task', specId: task.specId, taskId: task.taskId } as const;
  const { broken } = read.tasks;
  const { workflow, blockers: typeBlockers } = await taskWorkflowOf(
    dependencies.catalogue,
    read,
    task,
  );
  const early = [...taskReadinessBlockers(task, read.tasks.tasks), ...typeBlockers];
  const decided = startBlockerAttention(subject, early, undefined, broken);
  if (decided || !workflow) {
    return { startable: false, ...(decided ? { attention: decided } : {}) };
  }

  const known = [...early, ...(await contextBlockersOf(dependencies, task))];
  if (known.some((blocker) => blocker.kind === 'context-unresolved')) {
    const attention = startBlockerAttention(subject, known, undefined, broken);

    return { startable: false, ...(attention ? { attention } : {}) };
  }

  // A dependency that can still complete may deliver what the gates ask: they decide nothing yet.
  if (known.some((blocker) => blocker.kind === 'dependencies')) {
    return { startable: false };
  }

  const next = await firstStepOf(workflow, dependencies.catalogue, {
    subject,
    documents: dependencies.references,
    notes: read.notes,
  });
  const blockers = [...known, ...entryGateBlockers(next)];
  const attention = startBlockerAttention(subject, blockers, next, broken);

  return { startable: blockers.length === 0, ...(attention ? { attention } : {}) };
}

function typeBlockerOf(error: unknown): StartBlocker {
  if (error instanceof WorkflowError) {
    if (error.code === 'WORKFLOW_TASK_TYPE_NOT_ALLOWED') {
      return { kind: 'type-not-allowed', message: error.message };
    }

    if (error.code === 'WORKFLOW_DEFINITION_MISSING') {
      return { kind: 'definition-missing', message: error.message };
    }
  }

  throw error;
}

/** The readiness rule of a start (`taskReadiness`), as blockers. */
function taskReadinessBlockers(
  task: ExecutionTask,
  tasks: readonly ExecutionTask[],
): StartBlocker[] {
  const readiness = taskReadiness(task, tasks);
  if (readiness.kind === 'status') {
    return [{ kind: 'status', status: readiness.status }];
  }

  if (readiness.kind === 'dependencies') {
    return [
      {
        kind: 'dependencies',
        waitingFor: readiness.waitingFor,
        unsatisfiable: unsatisfiableDependencies(readiness.waitingFor, tasks),
      },
    ];
  }

  return [];
}
