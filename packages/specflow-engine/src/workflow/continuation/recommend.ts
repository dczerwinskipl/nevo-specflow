import {
  providerOf,
  type AgentArchetype,
  type WorkflowDefinition,
  type WorkStep,
} from '../definitions/model';
import type { FindingSignal } from '../findings/signals';
import type { WorkflowRun } from '../state/model';
import { judgedWorkAuthors, repeatedWork, type RepeatedWork } from './judged-work';
import type { AgentLaunch } from './resolve';
import {
  chooseSessions,
  defaultOrder,
  type SessionCandidate,
  type SessionChoices,
} from './sessions';

/**
 * The default of a start: a Session of the run, or a new one with an agent. Pure. The one rule of the
 * projection, the check and the start. The definitions and the run's history give the facts here
 * (`recommendationFacts`); whether a provider can run and what its usage limits say only the Runtime
 * knows, so it calls `recommendAgent`.
 *
 * It only chooses the default. It refuses no start and disables no agent: the role's providers and
 * everything weighed here are preferences, and what the definitions require is judged by the start.
 */

/** What the definitions and the run's history say about the agent of a new attempt. */
export interface RecommendationFacts {
  readonly archetype: string;
  /**
   * The role's agents, the preferred one first, then as the role lists them; `model` is empty where
   * the role names none. Empty when the role prefers no agent: then the owner chooses.
   */
  readonly launches: readonly AgentLaunch[];
  /** The providers that did the work this step judges; empty when it judges none or a person did it. */
  readonly authors: readonly string[];
  /** Set when the attempt repeats work because a finding came back. */
  readonly repeated?: RepeatedWork;
  /** The Sessions an agent already worked on this step in, for the same subject. */
  readonly stepSessions: readonly string[];
}

/** What only the Runtime knows about a provider now. */
export interface ProviderCondition {
  /**
   * `checking`: not known yet, it passes by itself. `not-ready`: set up, but it cannot run now (a
   * sign-in is needed). `held`: no agent starts on it, which can last for days, and the caller may
   * not see why. `not-set-up`: nobody uses it here, so it is no other agent to wait for.
   */
  readonly readiness: 'ready' | 'checking' | 'not-ready' | 'held' | 'not-set-up';
  /** The state of its usage limits (`providerLimitState` of the contracts). */
  readonly limit: {
    readonly state: 'ok' | 'near' | 'used-up' | 'unknown';
    readonly until?: string;
  };
  /** The provider itself stopped a Turn on its limit, and that still holds. */
  readonly blocked?: { readonly until?: string };
  /** The efforts of a model whose rank is known, lowest first. */
  readonly efforts?: (model: string) => readonly string[];
}

export interface ProviderExclusion {
  readonly provider: string;
  readonly reason: 'author' | 'limit-used-up' | 'limit-near' | 'provider-limit' | 'not-ready';
  readonly until?: string;
}

/** What the default is worth (the contracts' `AgentRecommendationSchema` documents each value). */
export interface AgentRecommendation {
  readonly state: 'recommended' | 'default' | 'none';
  readonly reason?: 'other-than-author' | 'repeated-finding';
  readonly raisedEffort?: true;
  readonly cause?: 'none-suitable' | 'limits-used-up' | 'none-available';
  /**
   * Only with `none-suitable`: a provider that did not do the judged work has only used its limit, so
   * there will be a suitable agent after the reset. For the Runtime's own use; no client reads it.
   */
  readonly suitableAfterLimit?: true;
  readonly excluded: readonly ProviderExclusion[];
  /** The role's Session a new one is the default instead of: its context is not carried over. */
  readonly insteadOfSession?: string;
}

type RecommendationCandidate = Pick<
  SessionCandidate,
  'sessionId' | 'refusal' | 'roleOrder' | 'provider'
>;

export interface RecommendationInput<C extends RecommendationCandidate = SessionCandidate> {
  readonly facts: RecommendationFacts;
  readonly candidates: readonly C[];
  /** Sessions that can never be continued again (`chooseSessions`). */
  readonly gone?: ReadonlySet<string>;
  readonly condition: (provider: string) => ProviderCondition;
}

export interface RecommendedStart<C = SessionCandidate> {
  readonly session: SessionChoices<C>;
  /**
   * The best agent of a new Session, also while a Session of the run is the default. Its provider and
   * model are empty when no agent is preselected; absent when the role prefers no agent.
   */
  readonly launch?: AgentLaunch;
  /** Absent when there is no default to judge: the role prefers no agent, or refuses the Session. */
  readonly recommendation?: AgentRecommendation;
}

/** The role's agents in its order; none when it prefers none, or one it does not list. */
function roleLaunches(archetype: AgentArchetype): AgentLaunch[] {
  const preferred =
    archetype.preferredProvider === undefined
      ? undefined
      : providerOf(archetype, archetype.preferredProvider);
  if (!preferred) {
    return [];
  }

  return [preferred, ...archetype.providers.filter((entry) => entry !== preferred)].map(
    ({ provider, model, effort }) => ({
      archetype: archetype.id,
      provider,
      model: model ?? '',
      ...(effort !== undefined ? { effort } : {}),
    }),
  );
}

export function recommendationFacts(input: {
  readonly definition: WorkflowDefinition;
  /** Absent before a first start. */
  readonly run?: WorkflowRun;
  readonly step: WorkStep;
  readonly archetype: AgentArchetype;
  /** The signals of the run's findings (`runFindings`). */
  readonly signals?: readonly FindingSignal[];
}): RecommendationFacts {
  const { definition, run, step, archetype } = input;
  const repeated = repeatedWork(definition, run, step, input.signals ?? []);

  return {
    archetype: archetype.id,
    launches: roleLaunches(archetype),
    authors: judgedWorkAuthors(definition, run, step),
    ...(repeated ? { repeated } : {}),
    stepSessions: [
      ...new Set(
        (run?.attempts ?? []).flatMap(({ step: worked, actor }) =>
          worked === step.id && actor?.class === 'agent' && actor.details.sessionId !== undefined
            ? [actor.details.sessionId]
            : [],
        ),
      ),
    ],
  };
}

/** Its limit is used up, or the provider stopped a Turn on it: why, and until when. */
function spentLimit({
  limit,
  blocked,
}: ProviderCondition): Omit<ProviderExclusion, 'provider'> | undefined {
  const until = blocked ? blocked.until : limit.until;

  return blocked || limit.state === 'used-up'
    ? {
        reason: blocked ? 'provider-limit' : 'limit-used-up',
        ...(until !== undefined ? { until } : {}),
      }
    : undefined;
}

/** Why no Session of the provider is the default: something that can last for days. */
const lasting = (state: ProviderCondition): Omit<ProviderExclusion, 'provider'> | undefined =>
  state.readiness === 'held' ? { reason: 'not-ready' } : spentLimit(state);

const isReady = ({ readiness }: ProviderCondition): boolean =>
  readiness === 'ready' || readiness === 'checking';

/** Whether an agent of the provider could start now, or once a check that is running has passed. */
const canWork = (condition: ProviderCondition): boolean =>
  isReady(condition) && spentLimit(condition) === undefined;

/**
 * The default among the role's Sessions the definitions allow (newest first); `undefined`: a new
 * Session. The newest one, also while it is busy or its provider waits for a sign-in: that passes.
 * Only when its provider has used its limit, or is blocked by it (or held), which can last for days:
 *
 * 1. the newest that took part in this step's work and whose provider can work;
 * 2. else the newest that took part in it and whose provider is ready and has only used its limit, so
 *    that the owner can still start it: its context,
 *    above all in a later review round, is worth more than an agent that can start at once;
 * 3. else the newest whose provider can work;
 * 4. else a new Session.
 *
 * A Session whose provider is blocked for certain is never the default.
 *
 * A Session of an author's provider is not passed over: the judge is another agent than the author,
 * and another provider is only preferred for a new Session.
 */
function defaultSession<C extends RecommendationCandidate>(
  allowed: readonly C[],
  { stepSessions }: RecommendationFacts,
  condition: RecommendationInput['condition'],
): C | undefined {
  const [newest] = allowed;
  if (!newest || !lasting(condition(newest.provider))) {
    return newest;
  }

  const ofStep = allowed.filter((entry) => stepSessions.includes(entry.sessionId));
  const works = (entry: C) => canWork(condition(entry.provider));

  return (
    ofStep.find(works) ??
    ofStep.find((entry) => {
      const state = condition(entry.provider);

      return isReady(state) && !state.blocked && state.limit.state === 'used-up';
    }) ??
    allowed.find(works)
  );
}

/**
 * What a new Session gets when every agent that can run did the judged work itself: the role's order
 * without a recommendation when no other agent is set up (a choice between one is none); nothing
 * when another one is and only cannot run now, so that the owner decides whether to wait for it.
 */
function onlyAuthorsCanRun(otherSetUp: boolean): 'default' | 'none' {
  return otherSetUp ? 'none' : 'default';
}

type FreshChoice =
  | {
      readonly state: 'recommended' | 'default';
      readonly launch: AgentLaunch;
      readonly excluded: readonly ProviderExclusion[];
    }
  | {
      readonly state: 'none';
      readonly cause: NonNullable<AgentRecommendation['cause']>;
      readonly suitableAfterLimit?: true;
      readonly excluded: readonly ProviderExclusion[];
    };

/** Whether everything the recommendation of a provider rests on is known. */
const isKnown = ({ readiness, limit }: ProviderCondition): boolean =>
  readiness === 'ready' && limit.state !== 'unknown' && limit.state !== 'used-up';

/** The agent of a new Session, among the role's. */
function chooseFresh(
  { launches, authors }: RecommendationFacts,
  condition: RecommendationInput['condition'],
): FreshChoice {
  const judged = launches.map((launch) => {
    const state = condition(launch.provider);

    return {
      launch,
      state,
      author: authors.includes(launch.provider),
      down: !isReady(state),
      spent: spentLimit(state),
    };
  });
  const excluded: ProviderExclusion[] = judged.flatMap(({ launch: { provider }, down, spent }) =>
    down ? [{ provider, reason: 'not-ready' }] : spent ? [{ provider, ...spent }] : [],
  );
  const able = judged.filter((entry) => !entry.down && !entry.spent);
  if (able.length === 0) {
    const limited = judged.some((entry) => !entry.down);

    return { state: 'none', cause: limited ? 'limits-used-up' : 'none-available', excluded };
  }

  const others = able.filter((entry) => !entry.author);
  const otherSetUp = judged.some(
    (entry) => !entry.author && entry.state.readiness !== 'not-set-up',
  );
  if (others.length === 0 && onlyAuthorsCanRun(otherSetUp) === 'none') {
    return {
      state: 'none',
      cause: 'none-suitable',
      ...(judged.some((entry) => !entry.author && !entry.down && entry.spent)
        ? { suitableAfterLimit: true as const }
        : {}),
      excluded: [
        ...excluded,
        ...able.map(({ launch: { provider } }) => ({ provider, reason: 'author' as const })),
      ],
    };
  }

  const pool = others.length > 0 ? others : able;
  const isNear = (entry: (typeof able)[number]) => entry.state.limit.state === 'near';
  const chosen = pool.find((entry) => !isNear(entry)) ?? pool[0]!;
  const passed = able.flatMap((entry): ProviderExclusion[] => {
    const { provider } = entry.launch;

    return !pool.includes(entry)
      ? [{ provider, reason: 'author' }]
      : entry !== chosen && isNear(entry)
        ? [{ provider, reason: 'limit-near' }]
        : [];
  });

  return {
    state:
      others.length > 0 && isKnown(chosen.state) && chosen.launch.model !== ''
        ? 'recommended'
        : 'default',
    launch: chosen.launch,
    excluded: [...excluded, ...passed],
  };
}

/**
 * The launch with the effort above the one the repeated work ran with, never below the role's own.
 * Unchanged for another model, and where the previous effort or the rank of every effort is not
 * known. The highest effort stays, and follows one whose rank is not known, which may be high.
 */
function withRaisedEffort(
  launch: AgentLaunch,
  { previous }: RepeatedWork,
  { efforts }: ProviderCondition,
): AgentLaunch {
  if (previous?.provider !== launch.provider || previous.model !== launch.model) {
    return launch;
  }

  const order = efforts?.(launch.model) ?? [];
  if (previous.effort === undefined || order.length === 0) {
    return launch;
  }

  const rank = order.indexOf(previous.effort);
  const before = rank === -1 ? order.length - 1 : rank;
  const own = launch.effort === undefined ? -1 : order.indexOf(launch.effort);

  return { ...launch, effort: order[Math.min(Math.max(before + 1, own), order.length - 1)]! };
}

/** Whether the launch runs the repeated work's agent with more effort than before, for certain. */
function isRaised(
  launch: AgentLaunch,
  { previous }: RepeatedWork,
  { efforts }: ProviderCondition,
): boolean {
  if (
    previous?.provider !== launch.provider ||
    previous.model !== launch.model ||
    previous.effort === undefined ||
    launch.effort === undefined
  ) {
    return false;
  }

  const order = efforts?.(launch.model) ?? [];
  const before = order.indexOf(previous.effort);

  return before !== -1 && order.indexOf(launch.effort) > before;
}

/** The Sessions of the start, with the default among them, and those of the role it is not. */
function chooseSession<C extends RecommendationCandidate>(
  input: RecommendationInput<C>,
): { readonly session: SessionChoices<C>; readonly passed: readonly C[] } {
  const { facts, candidates, condition, gone = new Set<string>() } = input;
  const ofRole = defaultOrder(candidates).filter((entry) => !gone.has(entry.sessionId));
  const allowed = ofRole.filter((entry) => entry.refusal === undefined);
  if (allowed.length === 0) {
    // The definitions refuse all of them: the owner decides, nothing starts new on its own.
    return { session: chooseSessions(candidates, gone), passed: [] };
  }

  // After a finding came back the same Session already failed to fix it: a new one.
  const chosen = facts.repeated ? undefined : defaultSession(allowed, facts, condition);
  const others = ofRole.filter((entry) => entry !== chosen).map((entry) => entry.sessionId);

  return {
    session: chooseSessions(candidates, new Set([...gone, ...others])),
    // Those before the chosen one: it is the default instead of them.
    passed: chosen ? allowed.slice(0, allowed.indexOf(chosen)) : allowed,
  };
}

/**
 * The default Session and agent of a new attempt. The Session: a new one after a finding came back
 * (with more effort), else the role's (`defaultSession`), else a new one. The agent of a new one, in
 * this order: what can run and has not used its limit, another provider than the judged work's
 * authors, a provider not near its limit, the role's own order.
 */
export function recommendAgent<C extends RecommendationCandidate>(
  input: RecommendationInput<C>,
): RecommendedStart<C> {
  const { facts, condition } = input;
  const { session, passed } = chooseSession(input);
  const fresh = facts.launches.length > 0 ? chooseFresh(facts, condition) : undefined;
  const empty: AgentLaunch = { archetype: facts.archetype, provider: '', model: '' };
  const launch =
    !fresh || fresh.state === 'none'
      ? fresh && empty
      : facts.repeated
        ? withRaisedEffort(fresh.launch, facts.repeated, condition(fresh.launch.provider))
        : fresh.launch;
  const start = { session, ...(launch ? { launch } : {}) };

  const { preferred } = session;
  if (preferred.kind === 'reuse') {
    const chosen = input.candidates.find((entry) => entry.sessionId === preferred.sessionId)!;
    if (chosen.refusal !== undefined) {
      return start;
    }

    const over = passed.map((entry) => entry.provider).filter((id) => id !== chosen.provider);
    const excluded = [...new Set(over)].flatMap((provider) => {
      const why = lasting(condition(provider));

      return why ? [{ provider, ...why }] : [];
    });

    return {
      ...start,
      recommendation: {
        state: isKnown(condition(chosen.provider)) ? 'recommended' : 'default',
        excluded,
      },
    };
  }

  if (!fresh) {
    return start;
  }

  const { state, excluded } = fresh;
  if (state === 'none') {
    const { cause, suitableAfterLimit } = fresh;

    return {
      ...start,
      recommendation: {
        state,
        cause,
        ...(suitableAfterLimit ? { suitableAfterLimit } : {}),
        excluded,
      },
    };
  }

  const reason = facts.repeated
    ? 'repeated-finding'
    : facts.authors.length > 0
      ? 'other-than-author'
      : undefined;

  return {
    ...start,
    recommendation: {
      state,
      ...(state === 'recommended' && reason ? { reason } : {}),
      ...(state === 'recommended' &&
      facts.repeated &&
      launch &&
      isRaised(launch, facts.repeated, condition(launch.provider))
        ? { raisedEffort: true as const }
        : {}),
      excluded,
      ...(passed[0] ? { insteadOfSession: passed[0].sessionId } : {}),
    },
  };
}
