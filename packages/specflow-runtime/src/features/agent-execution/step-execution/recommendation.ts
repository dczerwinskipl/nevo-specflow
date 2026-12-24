import {
  providerLimitState,
  SessionCapabilities,
  type ProviderDescriptor,
  type ProviderLimits,
} from '@nevo/specflow-contracts/sessions';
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

import type { RequestAuthorization } from '../../auth';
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
  /** The providers their own limit stops now. */
  readonly stopped: readonly StoppedProvider[];
}

/** Nothing is known: a default is proposed without a recommendation. */
export const UNKNOWN_LIMITS: ProviderLimitsOf = Object.assign(
  () => ({ limit: { state: 'unknown' as const } }),
  { stopped: [] },
);

/** Whether the caller may see the providers' limits: a default chosen by them would tell them. */
export function canViewLimits(
  authz: RequestAuthorization | undefined,
  projectId: string | undefined,
  specId: string,
): boolean {
  return (
    projectId !== undefined &&
    authz?.can({
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.ViewProviderLimits,
      scope: { projectId, specId },
    }) === true
  );
}

type LimitReading = ProviderLimits['items'][number]['limits'];

/** Whether the provider reported free use after `at`; the reading is judged when it was made. */
function freeSince(reading: LimitReading | undefined, at: string): boolean {
  const observedAt = Date.parse(reading?.observedAt ?? '');
  if (!reading || !(observedAt > Date.parse(at))) {
    return false;
  }

  const { staleAt: _staleAt, ...observed } = reading;
  const { state } = providerLimitState({ ...observed, freshness: 'fresh' }, observedAt);

  return state === 'ok' || state === 'near';
}

/**
 * The stored limits of every provider, read from the local store only: no provider is asked, and
 * reading is no viewer of the automatic refresh. A read that fails leaves them unknown.
 */
export async function readProviderLimits(
  sessions: Pick<SessionCoordinator, 'limitStops'> & {
    readonly telemetry: Pick<SessionCoordinator['telemetry'], 'providerLimits'>;
  },
  now: number,
): Promise<ProviderLimitsOf> {
  const [items, stops] = await Promise.all([
    sessions.telemetry.providerLimits().catch(() => []),
    sessions.limitStops(now).catch(() => []),
  ]);
  const readings = new Map(items.map((item) => [item.providerId, item.limits]));

  const stopped = stops
    .filter((stop) => !freeSince(readings.get(stop.providerId), stop.at))
    .map((stop) => ({ provider: stop.providerId, until: stop.resetsAt }));

  return Object.assign(
    (provider: string): ProviderLimitFacts => {
      const stop = stopped.find((entry) => entry.provider === provider);

      return {
        limit: providerLimitState(readings.get(provider), now),
        ...(stop ? { blocked: { until: stop.until } } : {}),
      };
    },
    { stopped },
  );
}

/** The effort names the providers use, lowest first. */
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/** The efforts when their order is known to be lowest first; else none, so that none is raised. */
export function ascendingEfforts(efforts: readonly string[]): readonly string[] {
  const ranks = efforts.map((effort) => EFFORT_ORDER.indexOf(effort));

  return ranks.every((rank, index) => rank > (ranks[index - 1] ?? -1)) ? efforts : [];
}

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
