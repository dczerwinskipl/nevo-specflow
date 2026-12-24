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
 * - the step's role (a preference): the newest Session, in this run, in which the same archetype or a
 *   step of the same `sessionGroup` worked, whichever step it was;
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
  /**
   * Set when the Session may be the default: the step's role worked in it, and its latest attempt
   * did not end `interrupted`. Its place among those, by the role's latest attempt (0: the newest).
   */
  readonly roleOrder?: number;
}

export interface SessionChoices<C = SessionCandidate> {
  /**
   * The newest Session of the step's role that the definitions allow and that can still be
   * continued; when the definitions refuse all of those, the newest of them (nothing falls back to a
   * new Session on its own); otherwise a new Session: the role has none left in the run.
   */
  readonly preferred: SessionSelection;
  /**
   * The Sessions the definitions allow, newest first, at most `SESSION_CHOICE_LIMIT`, the preferred
   * one always among them. One they refuse is listed only when it is the preferred one.
   */
  readonly reuse: readonly C[];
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

/** The steps of `step`'s session group; none when it has no group. */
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

/** The latest attempt in each Session, whichever step it was, newest first. */
function latestAttempts(attempts: readonly AgentAttempt[]): ReadonlyMap<string, AgentAttempt> {
  const latest = new Map<string, AgentAttempt>();
  for (const record of attempts.toReversed()) {
    const { sessionId } = record.actor.details;
    if (!latest.has(sessionId)) {
      latest.set(sessionId, record);
    }
  }

  return latest;
}

/** Every Session an agent worked in in the run, newest first, judged from the definitions. */
function judgedSessions(
  archetype: AgentArchetype,
  attempts: readonly AgentAttempt[],
  latest = latestAttempts(attempts),
): SessionCandidate[] {
  const current = attempts.at(-1)?.actor.details.sessionId;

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

/**
 * Every Session of the run a new attempt of `step` is judged against, newest first, those the
 * definitions refuse included; `roleOrder` marks the ones that may be the default. Empty when the
 * attempt always starts new: a `fresh` archetype, or the continuation of an interrupted attempt.
 */
export function sessionCandidates(input: SessionChoiceInput): SessionCandidate[] {
  const { definition, step, archetype } = input;
  if (
    !input.run ||
    continuesInterrupted(input.run, step.id) ||
    sessionPolicyOf(archetype) === 'fresh'
  ) {
    return [];
  }

  const attempts = agentAttempts(input.run);
  const latest = latestAttempts(attempts);
  const steps = groupSteps(definition, step);
  // The Sessions the step's role worked in, by its latest attempt in each, newest first. One whose
  // latest attempt the owner interrupted is never the default, only listed.
  const ofRole = [
    ...new Set(
      attempts
        .filter(
          (record) => record.actor.details.archetype === archetype.id || steps.has(record.step),
        )
        .toReversed()
        .map((record) => record.actor.details.sessionId),
    ),
  ].filter((sessionId) => latest.get(sessionId)?.outcome?.kind !== 'interrupted');

  return judgedSessions(archetype, attempts, latest).map((candidate) => {
    const roleOrder = ofRole.indexOf(candidate.sessionId);

    return roleOrder === -1 ? candidate : { ...candidate, roleOrder };
  });
}

/** What the choice reads of a candidate. */
type Choosable = Pick<SessionCandidate, 'sessionId' | 'refusal' | 'roleOrder'>;

/**
 * The candidates that may be the default, the first one that can still be continued being it: the
 * role's, newest first, those the definitions allow before those they refuse.
 */
export function defaultOrder<C extends Choosable>(candidates: readonly C[]): C[] {
  const ofRole = candidates
    .filter((entry) => entry.roleOrder !== undefined)
    .sort((a, b) => a.roleOrder! - b.roleOrder!);

  return [
    ...ofRole.filter((entry) => entry.refusal === undefined),
    ...ofRole.filter((entry) => entry.refusal !== undefined),
  ];
}

/**
 * The default and the bounded list of the candidates, the one rule of the projection, the check and
 * automatic continuation. `gone`: Sessions that can never be continued again, which only the Runtime
 * knows; the default passes over them, and they stay listed with their reason.
 */
export function chooseSessions<C extends Choosable>(
  candidates: readonly C[],
  gone: ReadonlySet<string> = new Set(),
): SessionChoices<C> {
  const preferred = defaultOrder(candidates).find((entry) => !gone.has(entry.sessionId));
  const allowed = candidates.filter((entry) => entry.refusal === undefined);
  const newest = allowed.slice(0, SESSION_CHOICE_LIMIT);
  // An older preferred Session takes the last place; a refused one is listed to say why.
  const kept =
    preferred && !newest.includes(preferred) ? newest.slice(0, SESSION_CHOICE_LIMIT - 1) : newest;
  const reuse = candidates.filter((entry) => entry === preferred || kept.includes(entry));
  const omitted = allowed.filter((entry) => !reuse.includes(entry)).length;

  return {
    preferred: preferred ? { kind: 'reuse', sessionId: preferred.sessionId } : FRESH,
    reuse,
    ...(omitted > 0 ? { omitted } : {}),
  };
}

/** The Session choices as far as the definitions and the run's history decide them. */
export function sessionChoices(input: SessionChoiceInput): SessionChoices {
  return chooseSessions(sessionCandidates(input));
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
