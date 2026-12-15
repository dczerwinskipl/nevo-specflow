import {
  providerOf,
  sessionPolicyOf,
  type AgentArchetype,
  type WorkflowDefinition,
  type WorkStep,
} from '../definitions/model';
import type { AgentActor, AttemptRecord, WorkflowRun } from '../state/model';

/**
 * Which Session a new agent attempt works in (ADR 0030), from the run's recorded history only. Pure.
 *
 * Three separate things decide it:
 * - the archetype's `sessionPolicy` (a constraint): `any`, `own` (only Sessions in which, in this run,
 *   only agents of this archetype worked) or `fresh` (always a new Session);
 * - the step's `sessionGroup` (a preference): once an agent attempt of a step of the group started
 *   in this run, the group prefers the Session of the latest one;
 * - the selection of the start itself: a new Session or one of at most two existing ones, the
 *   `current` Session (the run's latest agent attempt) and the group's.
 *
 * Only this run's attempts are read, so a Session never crosses subjects or workflow instances, and
 * no registry of groups is kept: the history is the record.
 */

/** Where a new agent attempt works. */
export type SessionSelection =
  { readonly kind: 'fresh' } | { readonly kind: 'reuse'; readonly sessionId: string };

/** Why the definitions do not let this start continue a Session. */
export type SessionRefusal = 'session-policy' | 'provider-not-allowed';

/** An existing Session of the run a new attempt could continue. */
export interface SessionCandidate {
  readonly sessionId: string;
  /** `current`: the run's latest agent attempt's; `group`: the step's group's, when another one. */
  readonly source: 'current' | 'group';
  /** The latest agent attempt that worked in the Session. */
  readonly origin: { readonly step: string; readonly attempt: number };
  /** The agent the Session runs, as that attempt recorded it. */
  readonly provider: string;
  readonly model?: string;
  /** Set when the definitions do not allow continuing it. */
  readonly refusal?: SessionRefusal;
}

export interface SessionChoices {
  /**
   * The group's Session once the group has one, even when it cannot be continued (nothing falls
   * back to a new Session on its own); otherwise a new Session: a step without a group, or the first
   * attempt in its group.
   */
  readonly preferred: SessionSelection;
  /** `current` first, then the group's when it is another Session. */
  readonly reuse: readonly SessionCandidate[];
}

const FRESH: SessionSelection = { kind: 'fresh' };

type AgentAttempt = AttemptRecord & {
  readonly actor: AgentActor & { readonly details: { readonly sessionId: string } };
};

/** The run's agent attempts that worked in a Session, in the order they started. */
function agentAttempts(run: WorkflowRun): AgentAttempt[] {
  return run.attempts
    .filter(
      (record): record is AgentAttempt =>
        record.actor?.class === 'agent' && record.actor.details.sessionId !== undefined,
    )
    .sort((a, b) => a.sequence - b.sequence);
}

/** The steps of `step`'s session group (the step alone when it has none). */
function groupSteps(definition: WorkflowDefinition, step: WorkStep): ReadonlySet<string> {
  const group = step.annotations.sessionGroup;
  if (group === undefined) {
    return new Set();
  }

  return new Set(
    definition.steps
      .filter((entry) => entry.kind === 'work' && entry.annotations.sessionGroup === group)
      .map((entry) => entry.id),
  );
}

/**
 * Whether the archetype's policy lets it work in `sessionId`: `own` only when every agent attempt
 * of the run in that Session was this archetype's (an attempt that names none counts as another).
 */
function policyRefuses(
  archetype: AgentArchetype,
  attempts: readonly AgentAttempt[],
  sessionId: string,
): boolean {
  const policy = sessionPolicyOf(archetype);
  if (policy === 'fresh') {
    return true;
  }

  return (
    policy === 'own' &&
    attempts.some(
      (record) =>
        record.actor.details.sessionId === sessionId &&
        record.actor.details.archetype !== archetype.id,
    )
  );
}

/**
 * Whether a new attempt of `step` would continue an attempt the owner interrupted (ADR 0036): the
 * run's last record is an attempt of that step that ended `interrupted`. Such a continuation always
 * starts in a new Session.
 */
export function continuesInterrupted(run: WorkflowRun | undefined, step: string): boolean {
  const last = run?.attempts.at(-1);

  return last?.step === step && last.outcome?.kind === 'interrupted';
}

export function sessionChoices(input: {
  /** Absent before the run exists (a first start): a new Session. */
  readonly run?: WorkflowRun;
  readonly definition: WorkflowDefinition;
  readonly step: WorkStep;
  readonly archetype: AgentArchetype;
}): SessionChoices {
  const { definition, step, archetype } = input;
  // A continuation of an interrupted attempt has its own Session: none is offered to reuse.
  if (continuesInterrupted(input.run, step.id)) {
    return { preferred: FRESH, reuse: [] };
  }

  const attempts = input.run ? agentAttempts(input.run) : [];
  const current = attempts.at(-1);
  const steps = groupSteps(definition, step);
  const grouped = attempts.filter((record) => steps.has(record.step)).at(-1);

  const candidate = (source: SessionCandidate['source'], sessionId: string): SessionCandidate => {
    // The latest attempt in the Session, whichever step it was: what continuing it continues.
    const latest = attempts
      .filter((record) => record.actor.details.sessionId === sessionId)
      .at(-1)!;
    const { provider, model } = latest.actor.details;
    const refusal: SessionRefusal | undefined = policyRefuses(archetype, attempts, sessionId)
      ? 'session-policy'
      : providerOf(archetype, provider) === undefined
        ? 'provider-not-allowed'
        : undefined;

    return {
      sessionId,
      source,
      origin: { step: latest.step, attempt: latest.attempt },
      provider,
      ...(model !== undefined ? { model } : {}),
      ...(refusal !== undefined ? { refusal } : {}),
    };
  };

  const reuse: SessionCandidate[] = [];
  if (current) {
    reuse.push(candidate('current', current.actor.details.sessionId));
  }

  if (grouped && grouped.actor.details.sessionId !== current?.actor.details.sessionId) {
    reuse.push(candidate('group', grouped.actor.details.sessionId));
  }

  return {
    preferred: grouped ? { kind: 'reuse', sessionId: grouped.actor.details.sessionId } : FRESH,
    reuse,
  };
}

/** The candidate a selection names, when it names one. */
export function chosenCandidate(
  choices: SessionChoices,
  selection: SessionSelection,
): SessionCandidate | undefined {
  return selection.kind === 'reuse'
    ? choices.reuse.find((candidate) => candidate.sessionId === selection.sessionId)
    : undefined;
}
