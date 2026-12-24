import type { BlockingTask } from '../tasks/tasks';
import {
  providerOf,
  type AgentArchetype,
  type WorkflowDefinition,
  type WorkflowStep,
  type WorkflowTransition,
  type WorkStep,
} from '../definitions/model';
import type { WorkflowRun } from '../state/model';
import {
  chooseSessions,
  sessionCandidates,
  type SessionCandidate,
  type SessionSelection,
} from './sessions';

/**
 * What happens after a step finished: the Runtime continues on its own, the owner must act, or there
 * is nothing to run. Pure. The Engine only decides; starting a Session is the Runtime's job, and a
 * decision it cannot carry out (no model for the provider, a Session the step's role prefers that
 * cannot be continued) always becomes an attention item for the owner instead of a question to the
 * agent, never a new Session in its place.
 */

/** The agent a start runs: the agent role, provider, model and effort. */
export interface AgentLaunch {
  readonly archetype: string;
  readonly provider: string;
  readonly model: string;
  readonly effort?: string;
}

/** A launch with the Session the workflow prefers for it: what a continuation would start. */
export interface ContinuationLaunch extends AgentLaunch {
  readonly session: SessionSelection;
}

export const ATTENTION_REASONS = [
  /** The transition waits for the owner by definition. */
  'owner-action',
  /** The next step is done by a person only (a human-only gate). */
  'human-step',
  /** The step's agent archetype is not defined (any more). */
  'archetype-missing',
  /** A fresh Session is needed and the archetype names no preferred provider. */
  'provider-not-chosen',
  /** The provider to use has no model chosen in the archetype. */
  'model-missing',
  /**
   * The step's role has Sessions in the run but may continue none of them (its `sessionPolicy`
   * refuses them): the Engine never starts a new Session in
   * their place on its own; the owner chooses.
   */
  'session-unavailable',
  /**
   * The Specification waits for its Tasks, but no open Task can progress without the owner: each
   * is a draft or on hold, depends on an abandoned or cancelled Task, or waits only for such Tasks.
   */
  'tasks-stuck',
  /**
   * A Task escalated to the Specification (the item names it): it is on hold until the spec writer
   * or the owner decides. Wins over `tasks-stuck`.
   */
  'task-escalated',
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

/** Why an agent launch cannot be resolved from the definitions. */
export type LaunchBlocker = Exclude<
  AttentionReason,
  'owner-action' | 'human-step' | 'tasks-stuck' | 'task-escalated'
>;

export type LaunchResolution =
  | { readonly kind: 'launch'; readonly launch: AgentLaunch }
  | {
      readonly kind: 'unresolved';
      readonly reason: LaunchBlocker;
      readonly archetype?: string;
      readonly provider?: string;
      /**
       * A fresh Session the archetype leaves partly unassigned: `provider-not-chosen` (no preferred
       * provider: `provider` and `model` empty) or `model-missing` (the provider is listed without a
       * model, "model not chosen yet": `model` empty, the configured effort kept as the
       * suggestion). The archetype's choice is a suggestion: a person can start this launch once
       * they choose what is empty. Never continued automatically: nothing is guessed.
       */
      readonly unassigned?: AgentLaunch;
    };

/** The launch of a new Session of the archetype, independent of whether it may start on its own. */
export function resolveAgentLaunch(
  archetypeId: string,
  archetype: AgentArchetype | undefined,
): LaunchResolution {
  if (!archetype) {
    return { kind: 'unresolved', reason: 'archetype-missing', archetype: archetypeId };
  }

  const provider = archetype.preferredProvider;
  if (provider === undefined) {
    return {
      kind: 'unresolved',
      reason: 'provider-not-chosen',
      archetype: archetype.id,
      unassigned: { archetype: archetype.id, provider: '', model: '' },
    };
  }

  const entry = providerOf(archetype, provider);
  if (!entry?.model) {
    return {
      kind: 'unresolved',
      reason: 'model-missing',
      archetype: archetype.id,
      provider,
      // A preferred provider the archetype does not list at all is a definition to fix, not a
      // model to choose.
      ...(entry
        ? {
            unassigned: {
              archetype: archetype.id,
              provider,
              model: '',
              ...(entry.effort !== undefined ? { effort: entry.effort } : {}),
            },
          }
        : {}),
    };
  }

  return {
    kind: 'launch',
    launch: {
      archetype: archetype.id,
      provider,
      model: entry.model,
      ...(entry.effort !== undefined ? { effort: entry.effort } : {}),
    },
  };
}

/**
 * The agent that continues an existing Session: the archetype, with the Session's own provider and
 * the model its latest attempt recorded (the Runtime reads the Session's own model and effort).
 * Without a recorded one the model is not known here: never the archetype's, which is for a new Session.
 */
export function reuseLaunch(archetype: AgentArchetype, candidate: SessionCandidate): AgentLaunch {
  return {
    archetype: archetype.id,
    provider: candidate.provider,
    model: candidate.model ?? '',
  };
}

export type ContinuationDecision =
  /**
   * `on-hold`: the Task's status does not allow its next step to start; `awaiting-confirmation`: an
   * agent's result waits for the owner's Confirm or Reject (D17).
   */
  | {
      readonly kind: 'none';
      readonly reason:
        | 'terminal'
        | 'waiting-for-tasks'
        | 'on-hold'
        | 'awaiting-confirmation'
        /** A wait step that would complete the Specification while decision requests are open. */
        | 'decisions-open'
        | 'notes-unreadable'
        /** The same while notes nobody accounted for are open. */
        | 'notes-open';
    }
  | { readonly kind: 'continue'; readonly step: string; readonly launch: ContinuationLaunch }
  | {
      readonly kind: 'attention';
      readonly step: string;
      readonly reason: AttentionReason;
      /**
       * For `task-escalated`: every escalated Task; for `tasks-stuck`: the Tasks to resolve
       * (`blocking`). In id order.
       */
      readonly taskIds?: readonly string[];
      /** For `tasks-stuck`: each Task of `taskIds` with why it blocks (always set, possibly empty). */
      readonly blocking?: readonly BlockingTask[];
      readonly archetype?: string;
      readonly provider?: string;
      /** What an owner start would launch, to prefill a quick start; absent when unresolved. */
      readonly suggestion?: ContinuationLaunch;
      /** For an owner action: what the owner has to choose before an agent can start. */
      readonly blocker?: LaunchBlocker;
      /**
       * `provider-not-chosen` / `model-missing` for a fresh Session: what a person can start once
       * they choose the provider and/or model the archetype leaves empty. The decision itself
       * stays attention.
       */
      readonly unassigned?: AgentLaunch;
    };

export interface ContinuationInput {
  /** The transition that led to the next step; absent after an owner return (always owner action). */
  readonly transition?: WorkflowTransition;
  /** Absent when the run is terminal. */
  readonly next?: WorkflowStep;
  readonly archetypes: (id: string) => AgentArchetype | undefined;
  /** An agent finished the previous attempt (not a person, not an owner return). */
  readonly agentFinished?: boolean;
  /** The run and its definition, whose history decides the Session; absent before a first start. */
  readonly run?: WorkflowRun;
  readonly definition?: WorkflowDefinition;
}

/** The Sessions a new attempt of a step an agent may do is judged against, from the run's history. */
export function stepSessionCandidates(
  input: Pick<ContinuationInput, 'run' | 'definition'>,
  step: WorkStep,
  archetype: AgentArchetype,
): SessionCandidate[] {
  return input.definition
    ? sessionCandidates({
        ...(input.run ? { run: input.run } : {}),
        definition: input.definition,
        step,
        archetype,
      })
    : [];
}

export function resolveContinuation(input: ContinuationInput): ContinuationDecision {
  const next = input.next;
  if (!next) {
    return { kind: 'none', reason: 'terminal' };
  }

  if (next.kind === 'wait') {
    return { kind: 'none', reason: 'waiting-for-tasks' };
  }

  // A step only a person may do; a step an agent may also do resolves the agent's launch.
  if (!next.executors.includes('agent')) {
    return { kind: 'attention', step: next.id, reason: 'human-step' };
  }

  const archetypeId = next.annotations.archetype ?? '';
  const archetype = input.archetypes(archetypeId);
  const automatic = input.transition?.continuation === 'auto';
  // After a person finished the previous attempt (no agent was involved, for example while agent
  // Sessions are off), an agent launch that cannot be resolved is not configuration to fix: the
  // step waits for that person, and the blocker only explains the agent option.
  const configuration = automatic && input.agentFinished === true;

  // The role's Session, once it has one: continued, or the owner decides; never a new Session in
  // its place. The owner may still choose a new one: the agent option offers it.
  const choices = archetype
    ? chooseSessions(stepSessionCandidates(input, next, archetype))
    : undefined;
  const preferred = choices?.preferred;
  if (archetype && choices && preferred?.kind === 'reuse') {
    const candidate = choices.reuse.find((entry) => entry.sessionId === preferred.sessionId)!;
    if (candidate.refusal !== undefined) {
      return {
        kind: 'attention',
        step: next.id,
        reason: configuration ? 'session-unavailable' : 'owner-action',
        archetype: archetype.id,
        provider: candidate.provider,
      };
    }

    const launch: ContinuationLaunch = { ...reuseLaunch(archetype, candidate), session: preferred };

    return automatic
      ? { kind: 'continue', step: next.id, launch }
      : {
          kind: 'attention',
          step: next.id,
          reason: 'owner-action',
          archetype: archetype.id,
          provider: launch.provider,
          suggestion: launch,
        };
  }

  const resolution = resolveAgentLaunch(archetypeId, archetype);
  if (resolution.kind === 'launch') {
    const launch: ContinuationLaunch = { ...resolution.launch, session: { kind: 'fresh' } };

    return automatic
      ? { kind: 'continue', step: next.id, launch }
      : {
          kind: 'attention',
          step: next.id,
          reason: 'owner-action',
          archetype: launch.archetype,
          provider: launch.provider,
          suggestion: launch,
        };
  }

  return {
    kind: 'attention',
    step: next.id,
    reason: configuration ? resolution.reason : 'owner-action',
    ...(configuration ? {} : { blocker: resolution.reason }),
    ...(resolution.archetype !== undefined ? { archetype: resolution.archetype } : {}),
    ...(resolution.provider !== undefined ? { provider: resolution.provider } : {}),
    ...(resolution.unassigned ? { unassigned: resolution.unassigned } : {}),
  };
}
