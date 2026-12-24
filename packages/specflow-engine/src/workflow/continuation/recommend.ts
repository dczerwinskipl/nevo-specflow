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
 * It only chooses the default. It refuses no start and disables no agent: what the definitions
 * require is judged by the start itself.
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
}

/** What only the Runtime knows about a provider now. */
export interface ProviderCondition {
  /**
   * `checking`: not known yet, it passes by itself. `not-ready`: set up, but it cannot run now (a
   * sign-in is needed). `not-set-up`: nobody uses it here, so it is no other agent to wait for.
   */
  readonly readiness: 'ready' | 'checking' | 'not-ready' | 'not-set-up';
  /** The state of its usage limits (`providerLimitState` of the contracts). */
  readonly limit: {
    readonly state: 'ok' | 'near' | 'used-up' | 'unknown';
    readonly until?: string;
  };
  /** The provider itself stopped a Turn on its limit, and that still holds. */
  readonly blocked?: { readonly until?: string };
  /** The efforts of a model, lowest first; empty when their order is not known. */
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
  readonly cause?: 'none-suitable' | 'limits-used-up' | 'none-available';
  readonly excluded: readonly ProviderExclusion[];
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

/**
 * Whether the default passes over a Session the role could continue; it stays listed.
 *
 * - Its provider has used its limit: yes. Waiting for the limit can take days, and another Session or
 *   a new one can work now, without this one's context.
 * - Its provider did the judged work: no. The Session holds the earlier judgement, which is worth more
 *   here than another provider; only a new Session prefers one.
 */
function passesOverSession(
  session: RecommendationCandidate,
  condition: RecommendationInput['condition'],
): boolean {
  return spentLimit(condition(session.provider)) !== undefined;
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
      readonly excluded: readonly ProviderExclusion[];
    };

/** Whether everything the recommendation of a provider rests on is known. */
const isKnown = ({ readiness, limit }: ProviderCondition): boolean =>
  readiness === 'ready' && limit.state !== 'unknown';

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
      down: state.readiness === 'not-ready' || state.readiness === 'not-set-up',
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
    return { state: 'none', cause: 'none-suitable', excluded };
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
 * Unchanged for another model, and where the previous effort or the order of efforts is not known;
 * the highest effort stays.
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
  const before = previous.effort === undefined ? -1 : order.indexOf(previous.effort);
  if (before === -1) {
    return launch;
  }

  const own = launch.effort === undefined ? -1 : order.indexOf(launch.effort);

  return { ...launch, effort: order[Math.min(Math.max(before + 1, own), order.length - 1)]! };
}

/** The Sessions of the start, the default among them passing over those it should not continue. */
function chooseSession<C extends RecommendationCandidate>(
  input: RecommendationInput<C>,
): { readonly session: SessionChoices<C>; readonly passed: readonly C[] } {
  const { facts, candidates, gone = new Set<string>() } = input;
  const inOrder = defaultOrder(candidates).filter((entry) => !gone.has(entry.sessionId));
  if (facts.repeated) {
    // The same Session already failed to fix it: a new one, whichever Sessions there are.
    const all = new Set([...gone, ...inOrder.map((entry) => entry.sessionId)]);

    return { session: chooseSessions(candidates, all), passed: [] };
  }

  const passed = inOrder.filter(
    (entry) => entry.refusal === undefined && passesOverSession(entry, input.condition),
  );
  // A Session the definitions refuse is the default only when they refuse all of them, never as a
  // replacement of one that is passed over.
  const over = passed.length === 0 ? [] : inOrder.filter((entry) => entry.refusal !== undefined);
  const skipped = [...passed, ...over].map((entry) => entry.sessionId);

  return { session: chooseSessions(candidates, new Set([...gone, ...skipped])), passed };
}

/**
 * The default Session and agent of a new attempt, in this order: what can run, usage limits, a
 * finding that came back (a new Session with more effort), the role's newest Session, another
 * provider than the judged work's authors, a provider not near its limit, the role's own order.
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

    const excluded = [...new Set(passed.map((entry) => entry.provider))].flatMap((provider) => {
      const spent = spentLimit(condition(provider));

      return spent ? [{ provider, ...spent }] : [];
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
    return { ...start, recommendation: { state, cause: fresh.cause, excluded } };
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
      excluded,
    },
  };
}
