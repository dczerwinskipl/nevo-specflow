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
 * - the step's role (a preference): the Session of the latest attempt, in this run, of the same
 *   archetype or of a step in the same `sessionGroup`, whichever step it was;
 * - the selection of the start itself: a new Session or any Session of the run the policy and the
 *   archetype's providers allow.
 *
 * Only this run's attempts are read, so a Session never crosses subjects or workflow instances, and
 * no registry is kept: the history is the record.
 */

/** Where a new agent attempt works. */
export type SessionSelection =
  { readonly kind: 'fresh' } | { readonly kind: 'reuse'; readonly sessionId: string };

/** Why the definitions do not let this start continue a Session. */
export type SessionRefusal = 'session-policy' | 'provider-not-allowed';

/** An existing Session of the run a new attempt could continue. */
export interface SessionCandidate {
  readonly sessionId: string;
  /** `current`: the run's latest agent attempt's; `earlier`: any other Session of the run. */
  readonly source: 'current' | 'earlier';
  /** The latest agent attempt that worked in the Session; `at`: when it ended, or started. */
  readonly origin: { readonly step: string; readonly attempt: number; readonly at: string };
  /** The agent the Session runs, as that attempt recorded it. */
  readonly provider: string;
  readonly model?: string;
  /** Set when the definitions do not allow continuing it. */
  readonly refusal?: SessionRefusal;
}

export interface SessionChoices {
  /**
   * The newest Session of the step's role that the definitions allow; when the role has Sessions but
   * may continue none, the newest of them (nothing falls back to a new Session on its own);
   * otherwise a new Session: the role's first attempt in the run.
   */
  readonly preferred: SessionSelection;
  /**
   * The Sessions the definitions allow, newest first, at most `SESSION_CHOICE_LIMIT`, the preferred
   * one always among them. One they refuse is listed only when it is the preferred one.
   */
  readonly reuse: readonly SessionCandidate[];
  /** How many older allowed Sessions the limit left out; absent when none. */
  readonly omitted?: number;
}

/** Most Sessions listed for a start: each is judged by the Runtime on every read. */
export const SESSION_CHOICE_LIMIT = 20;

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

interface SessionChoiceInput {
  /** Absent before the run exists (a first start): a new Session. */
  readonly run?: WorkflowRun;
  readonly definition: WorkflowDefinition;
  readonly step: WorkStep;
  readonly archetype: AgentArchetype;
}

/** Every Session an agent worked in in the run, newest first, judged from the definitions. */
function judgedSessions(
  archetype: AgentArchetype,
  attempts: readonly AgentAttempt[],
): SessionCandidate[] {
  const current = attempts.at(-1)?.actor.details.sessionId;
  // The latest attempt in each Session, whichever step it was: what continuing it continues.
  const latest = new Map<string, AgentAttempt>();
  for (const record of attempts.toReversed()) {
    const { sessionId } = record.actor.details;
    if (!latest.has(sessionId)) {
      latest.set(sessionId, record);
    }
  }

  return [...latest].map(([sessionId, record]): SessionCandidate => {
    const { provider, model } = record.actor.details;
    const refusal: SessionRefusal | undefined = policyRefuses(archetype, attempts, sessionId)
      ? 'session-policy'
      : providerOf(archetype, provider) === undefined
        ? 'provider-not-allowed'
        : undefined;

    return {
      sessionId,
      source: sessionId === current ? 'current' : 'earlier',
      origin: {
        step: record.step,
        attempt: record.attempt,
        at: record.endedAt ?? record.startedAt,
      },
      provider,
      ...(model !== undefined ? { model } : {}),
      ...(refusal !== undefined ? { refusal } : {}),
    };
  });
}

export function sessionChoices(input: SessionChoiceInput): SessionChoices {
  const { definition, step, archetype } = input;
  // A continuation of an interrupted attempt has its own Session, and a `fresh` archetype always a
  // new one: none is offered to reuse.
  if (
    !input.run ||
    continuesInterrupted(input.run, step.id) ||
    sessionPolicyOf(archetype) === 'fresh'
  ) {
    return { preferred: FRESH, reuse: [] };
  }

  const attempts = agentAttempts(input.run);
  const judged = judgedSessions(archetype, attempts);
  const steps = groupSteps(definition, step);
  // The Sessions the step's role worked in, by its latest attempt in each, newest first.
  const ofRole = attempts
    .filter((record) => record.actor.details.archetype === archetype.id || steps.has(record.step))
    .toReversed()
    .map((record) => judged.find((entry) => entry.sessionId === record.actor.details.sessionId)!);
  const preferred = ofRole.find((entry) => entry.refusal === undefined) ?? ofRole[0];

  const allowed = judged.filter((entry) => entry.refusal === undefined);
  const listed = allowed.slice(0, SESSION_CHOICE_LIMIT);
  if (preferred && !listed.includes(preferred)) {
    // An older preferred Session takes the last place; a refused one is listed to say why.
    if (listed.length === SESSION_CHOICE_LIMIT) {
      listed.pop();
    }

    listed.push(preferred);
    listed.sort((a, b) => judged.indexOf(a) - judged.indexOf(b));
  }

  const omitted = allowed.filter((entry) => !listed.includes(entry)).length;

  return {
    preferred: preferred ? { kind: 'reuse', sessionId: preferred.sessionId } : FRESH,
    reuse: listed,
    ...(omitted > 0 ? { omitted } : {}),
  };
}

/**
 * The run's Session a selection names, judged for `archetype` (listed or not), when an agent of the
 * run worked in it.
 */
export function chosenCandidate(
  run: WorkflowRun,
  archetype: AgentArchetype,
  selection: SessionSelection,
): SessionCandidate | undefined {
  return selection.kind === 'reuse'
    ? judgedSessions(archetype, agentAttempts(run)).find(
        (candidate) => candidate.sessionId === selection.sessionId,
      )
    : undefined;
}
