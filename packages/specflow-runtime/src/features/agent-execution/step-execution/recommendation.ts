import { providerLimitState, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { StoppedProvider } from '@nevo/specflow-contracts/workflow';
import {
  recommendAgent,
  type AgentLaunch,
  type AgentOption,
  type ProviderCondition,
  type RecommendationFacts,
  type RecommendedStart,
  type SessionOptionCandidate,
} from '@nevo/specflow-engine';

import type { SessionCoordinator } from '../../sessions';
import { withOfferedModel, type AgentRuntimeFacts } from './availability';

/**
 * What the Runtime gives the Engine's rule for the default of a start (`recommendAgent`, ADR 0030):
 * readiness, usage limits and which Sessions still exist. It decides nothing itself.
 */

/** The usage limits of a provider and whether it stopped its latest Turn on one. */
export type ProviderLimitFacts = Pick<ProviderCondition, 'limit' | 'blocked'>;
export interface ProviderLimitsOf {
  (provider: string): ProviderLimitFacts;
  /** The providers their own limit stops now, for a caller who may see that. */
  readonly stopped: readonly StoppedProvider[];
  /** The same providers for a caller who may not: unavailable, without a reason. */
  readonly unexplained: ReadonlySet<string>;
}

/** Nothing is known: a default is proposed without a recommendation. */
export const UNKNOWN_LIMITS: ProviderLimitsOf = Object.assign(
  () => ({ limit: { state: 'unknown' as const } }),
  { stopped: [], unexplained: new Set<string>() },
);

/**
 * The stored limits of every provider, read from the local store only: no provider is asked, and
 * reading is no viewer of the automatic refresh. A read that fails leaves them unknown. Which
 * providers are stopped is the Sessions' own rule (`limitStops`), the one every start is refused by.
 * `visible: false`: the caller may not see limits, so nothing but the stopped providers' being
 * unavailable is known (`unexplained`).
 */
export async function readProviderLimits(
  sessions: Pick<SessionCoordinator, 'limitStops'> & {
    readonly telemetry: Pick<SessionCoordinator['telemetry'], 'providerLimits'>;
  },
  { now, visible }: { readonly now: number; readonly visible: boolean },
): Promise<ProviderLimitsOf> {
  const [items, stops] = await Promise.all([
    visible ? sessions.telemetry.providerLimits().catch(() => []) : [],
    sessions.limitStops(now).catch(() => []),
  ]);
  if (!visible) {
    return Object.assign((provider: string) => UNKNOWN_LIMITS(provider), {
      stopped: [],
      unexplained: new Set(stops.map((stop) => stop.providerId)),
    });
  }

  const accounts = new Map(items.map((item) => [item.providerId, item]));
  const stopped = stops.map((stop) => ({ provider: stop.providerId, until: stop.resetsAt }));

  return Object.assign(
    (provider: string): ProviderLimitFacts => {
      const stop = stopped.find((entry) => entry.provider === provider);
      const account = accounts.get(provider);
      const limit = providerLimitState(account?.limits, now);

      return {
        // The owner allowed starts although the plan is used up: whether the agent can work beyond
        // it is not known until it is tried.
        limit:
          limit.state === 'used-up' && account?.allowedUntil !== undefined
            ? { state: 'unknown' }
            : limit,
        ...(stop ? { blocked: { until: stop.until } } : {}),
      };
    },
    { stopped, unexplained: new Set<string>() },
  );
}

/** The effort names the providers use, lowest first. */
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/** The offered efforts whose rank is known, lowest first; one with another name is never proposed. */
export const ascendingEfforts = (efforts: readonly string[]): readonly string[] =>
  EFFORT_ORDER.filter((effort) => efforts.includes(effort));

type Described = Pick<ProviderDescriptor, 'models' | 'reasonCode'>;

function readinessOf(
  facts: AgentRuntimeFacts['provider'],
  described: Described | undefined,
): ProviderCondition['readiness'] {
  if (facts?.ready) {
    return 'ready';
  }

  if (facts?.checking) {
    return 'checking';
  }

  if (facts?.cause === 'agent-unavailable') {
    return 'held';
  }

  // Not enabled or not installed here: nobody uses it, so it is no other agent to wait for.
  return !facts ||
    facts.cause === 'provider-not-enabled' ||
    described?.reasonCode === 'EXECUTABLE_NOT_FOUND'
    ? 'not-set-up'
    : 'not-ready';
}

export interface ProviderReads {
  readonly factsOf: (provider: string) => AgentRuntimeFacts['provider'];
  readonly describe: (provider: string) => Described | undefined;
  readonly limitsOf: ProviderLimitsOf;
}

/** What the rule asks about a provider. */
const conditionsOf =
  ({ factsOf, describe, limitsOf }: ProviderReads) =>
  (provider: string): ProviderCondition => {
    const described = describe(provider);

    return {
      readiness: readinessOf(factsOf(provider), described),
      ...limitsOf(provider),
      efforts: (model) =>
        ascendingEfforts(described?.models.find((entry) => entry.modelId === model)?.efforts ?? []),
    };
  };

/** The role's agents, each with its model as its provider offers it (empty when it does not). */
export const offeredFacts = (
  facts: RecommendationFacts,
  describe: ProviderReads['describe'],
): RecommendationFacts => ({
  ...facts,
  launches: facts.launches.map(
    (launch) =>
      withOfferedModel({ kind: 'available', launch }, describe(launch.provider)?.models).launch,
  ),
});

/**
 * The default of a start. `isGone`: whether a Session can never be continued again; asked only for
 * the ones the answer names, so that usually one Session is read.
 */
export async function chooseDefault(
  facts: RecommendationFacts,
  candidates: readonly SessionOptionCandidate[],
  reads: ProviderReads,
  isGone: (candidate: SessionOptionCandidate) => Promise<boolean>,
): Promise<RecommendedStart<SessionOptionCandidate>> {
  const input = {
    facts: offeredFacts(facts, reads.describe),
    candidates,
    condition: conditionsOf(reads),
  };
  const gone = new Set<string>();
  for (;;) {
    const start = recommendAgent({ ...input, gone });
    const { preferred } = start.session;
    const named =
      preferred.kind === 'reuse'
        ? preferred.sessionId
        : // Nobody is told that the context of a Session that is gone is not carried over.
          start.recommendation?.insteadOfSession;
    const candidate = candidates.find((entry) => entry.sessionId === named);
    if (!candidate || !(await isGone(candidate))) {
      return start;
    }

    gone.add(candidate.sessionId);
  }
}

/** The agent proposed for a new Session, whatever Session is the default; no Session is read. */
export const proposedAgent = (
  facts: RecommendationFacts,
  reads: ProviderReads,
): AgentLaunch | undefined =>
  recommendAgent({
    facts: offeredFacts(facts, reads.describe),
    candidates: [],
    condition: conditionsOf(reads),
  }).launch;

/** The option with the proposed agent, and what that leaves for the owner to choose. */
export function withAgent(
  option: Extract<AgentOption, { kind: 'available' }>,
  launch: AgentLaunch | undefined,
): Extract<AgentOption, { kind: 'available' }> {
  if (!launch) {
    return option;
  }

  const { providerRequired: _provider, modelRequired: _model, ...rest } = option;

  return {
    ...rest,
    launch,
    ...(launch.provider === '' ? { providerRequired: true as const } : {}),
    ...(launch.model === '' ? { modelRequired: true as const } : {}),
  };
}
