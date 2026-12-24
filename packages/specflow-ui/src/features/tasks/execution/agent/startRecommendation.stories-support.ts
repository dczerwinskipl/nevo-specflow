import type { AgentLaunch } from '@nevo/specflow-contracts/workflow';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { onlyFresh } from './agentStart.stories-support';
import {
  severalSessions,
  type OfferedAgent,
  type SessionChoiceFixture,
} from './sessionChoice.stories-support';

type FixtureProps = Parameters<typeof SessionChoiceFixture>[0];

/*
 * The Runtime's answers about the default of a start (ADR 0030 decision 9), one per case of the
 * dialog, on invented data with the models of the shipped reviewer: shared by the stories and the
 * component tests. Each is what the rule (`recommendAgent` of the engine) returns for its case.
 */

export const claude: AgentLaunch = {
  archetype: 'reviewer',
  provider: 'claude',
  model: 'claude-opus-5-5',
  effort: 'high',
};
export const codex: AgentLaunch = { ...claude, provider: 'codex', model: 'gpt-6.3-astra' };

const ahead = (minutes: number) => {
  const at = new Date(Date.now() + minutes * 60_000);
  at.setSeconds(0, 0);

  return at.toISOString();
};

const nobody: OfferedAgent = {
  launch: { archetype: 'reviewer', provider: '', model: '' },
  providerRequired: true,
  modelRequired: true,
};
/** The same while none of them can run, also not when chosen by hand. */
const nobodyRuns = { kind: 'unavailable', reason: 'provider-not-ready' } as const;

/** The role's agents in its order, as their providers offer them. */
const roleAgents: AgentLaunch[] = [codex, claude];

/** The first review: another provider than the one that wrote the work. */
export const otherProvider: FixtureProps = {
  options: onlyFresh,
  agent: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      reason: 'other-than-author',
      excluded: [{ provider: 'claude', reason: 'author' }],
    },
    roleAgents,
  },
};

/** The limits are not known: the safe default, unmarked. */
export const safeDefault: FixtureProps = {
  options: onlyFresh,
  limits: 'hidden',
  agent: { launch: claude, recommendation: { state: 'default', excluded: [] } },
};

/**
 * The only Session of this step has used its limit and stays the default, unmarked: its context is
 * worth more than the Session of another step that could work at once.
 */
export const sessionAtLimit: FixtureProps = {
  options: {
    ...severalSessions,
    reuse: severalSessions.reuse
      .filter(({ sessionId }) => sessionId !== 's-3')
      .map((entry) =>
        entry.sessionId === 's-1'
          ? {
              ...entry,
              origin: {
                ...entry.origin,
                step: 'breakdown-review',
                stepTitle: 'Review the breakdown',
                attempt: 1,
              },
            }
          : entry,
      ),
  },
  limits: 'claudeAtLimit',
  agent: { launch: codex, recommendation: { state: 'default', excluded: [] } },
};

/** The newest Session has used its limit, an earlier one of this step can work: that one. */
export const otherSessionWithinLimit: FixtureProps = {
  options: { ...severalSessions, preferred: { kind: 'reuse', sessionId: 's-3' } },
  limits: 'claudeAtLimit',
  agent: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      excluded: [{ provider: 'claude', reason: 'limit-used-up', until: ahead(140) }],
    },
  },
};

/** The Session everything is known of. */
export const recommendedSession: FixtureProps = {
  options: severalSessions,
  agent: { launch: codex, recommendation: { state: 'recommended', excluded: [] } },
};

export const allUsedUp: FixtureProps = {
  options: onlyFresh,
  limits: 'allAtLimit',
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'limits-used-up',
      excluded: [
        { provider: 'claude', reason: 'limit-used-up', until: ahead(140) },
        { provider: 'codex', reason: 'limit-used-up', until: ahead(65) },
        { provider: 'antigravity', reason: 'limit-used-up', until: ahead(200) },
      ],
    },
  },
};

/** The same for the role's agents, while an enabled one outside the role has its limit left. */
export const preferredUsedUp: FixtureProps = {
  options: onlyFresh,
  limits: 'antigravityLeft',
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'limits-used-up',
      excluded: [
        { provider: 'claude', reason: 'limit-used-up', until: ahead(140) },
        { provider: 'codex', reason: 'limit-used-up', until: ahead(65) },
      ],
    },
  },
};

const signedOut = (...ids: readonly string[]) =>
  managedProviders.map((provider) =>
    ids.includes(provider.providerId)
      ? { ...provider, readiness: 'authenticationRequired' as const }
      : provider,
  );

/** Only the author's provider can run, and another one could after a sign-in. */
export const noneSuitable: FixtureProps = {
  options: onlyFresh,
  providers: signedOut('codex', 'antigravity'),
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'none-suitable',
      excluded: [
        { provider: 'codex', reason: 'not-ready' },
        { provider: 'antigravity', reason: 'not-ready' },
        { provider: 'claude', reason: 'author' },
      ],
    },
  },
};

/** The same while another one only used its limit: it can still be chosen. */
export const onlyAuthorWithinLimit: FixtureProps = {
  options: onlyFresh,
  limits: 'nearAndAtLimit',
  providers: signedOut('antigravity'),
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'none-suitable',
      excluded: [
        { provider: 'codex', reason: 'limit-used-up', until: ahead(150) },
        { provider: 'antigravity', reason: 'not-ready' },
        { provider: 'claude', reason: 'author' },
      ],
    },
  },
};

/** The same while an agent outside the role can start and the role's other one cannot. */
export const onlyAuthorAvailable: FixtureProps = {
  options: onlyFresh,
  providers: signedOut('codex'),
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'none-suitable',
      excluded: [
        { provider: 'codex', reason: 'not-ready' },
        { provider: 'claude', reason: 'author' },
      ],
    },
  },
};

/** None of the role's agents can run, an enabled one outside the role can. */
export const nonePreferred: FixtureProps = {
  options: onlyFresh,
  providers: signedOut('claude', 'codex'),
  agent: {
    ...nobody,
    recommendation: {
      state: 'none',
      cause: 'none-available',
      excluded: [
        { provider: 'claude', reason: 'not-ready' },
        { provider: 'codex', reason: 'not-ready' },
      ],
    },
  },
};

export const noneAvailable: FixtureProps = {
  options: onlyFresh,
  providers: signedOut('claude', 'codex', 'antigravity'),
  agent: {
    ...nobody,
    ...nobodyRuns,
    recommendation: {
      state: 'none',
      cause: 'none-available',
      excluded: [
        { provider: 'claude', reason: 'not-ready' },
        { provider: 'codex', reason: 'not-ready' },
        { provider: 'antigravity', reason: 'not-ready' },
      ],
    },
  },
};

/** Their own limits stopped all of them: nothing can be chosen until the first reset. */
export const allStopped: FixtureProps = {
  options: onlyFresh,
  agent: {
    ...nobody,
    ...nobodyRuns,
    cause: 'provider-limit',
    until: ahead(65),
    recommendation: {
      state: 'none',
      cause: 'limits-used-up',
      excluded: [
        { provider: 'claude', reason: 'provider-limit', until: ahead(140) },
        { provider: 'codex', reason: 'provider-limit', until: ahead(65) },
        { provider: 'antigravity', reason: 'provider-limit', until: ahead(200) },
      ],
    },
    stoppedProviders: [
      { provider: 'claude', until: ahead(140) },
      { provider: 'codex', until: ahead(65) },
      { provider: 'antigravity', until: ahead(200) },
    ],
  },
};

/** A finding came back: a new Session with more effort instead of the one with the context. */
export const repeatedFinding: FixtureProps = {
  options: { ...severalSessions, preferred: { kind: 'fresh' } },
  agent: {
    launch: { ...claude, effort: 'xhigh' },
    recommendation: {
      state: 'recommended',
      reason: 'repeated-finding',
      raisedEffort: true,
      excluded: [],
      insteadOfSession: 's-1',
    },
  },
};

/** The same with the work's effort at the highest already. */
export const repeatedAtHighestEffort: FixtureProps = {
  ...repeatedFinding,
  agent: {
    launch: { ...claude, effort: 'max' },
    recommendation: {
      state: 'recommended',
      reason: 'repeated-finding',
      excluded: [],
      insteadOfSession: 's-1',
    },
  },
};

/** Claude is accepted and reaches its limit before the start. */
export const changed: FixtureProps = {
  options: onlyFresh,
  agent: { launch: claude, recommendation: { state: 'recommended', excluded: [] } },
  changedTo: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      excluded: [{ provider: 'claude', reason: 'limit-near' }],
    },
  },
};

/** The same, with the effort the default's agent last worked with here taken over. */
export const changedWithEarlierEffort: FixtureProps = { ...changed, earlierEffort: 'max' };

/** Switch agent… after Claude stopped on its usage limit. */
export const switching: FixtureProps = {
  options: onlyFresh,
  limits: 'claudeAtLimit',
  switchFrom: {
    step: 'breakdown-review',
    attempt: 2,
    agent: 'Claude · Opus 5.5',
    provider: 'claude',
    limit: 'usage',
  },
  agent: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      excluded: [{ provider: 'claude', reason: 'provider-limit', until: ahead(140) }],
    },
    stoppedProviders: [{ provider: 'claude', until: ahead(140) }],
  },
};

/** The provider stopped on its limit, which its last reading does not show: no agent to start. */
export const stoppedProvider: FixtureProps = {
  options: onlyFresh,
  agent: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      excluded: [{ provider: 'claude', reason: 'provider-limit', until: ahead(140) }],
    },
    stoppedProviders: [{ provider: 'claude', until: ahead(140) }],
  },
};

/** The same with Sessions of the stopped provider: one of this step that can work is the default. */
export const stoppedSession: FixtureProps = {
  options: {
    ...severalSessions,
    preferred: { kind: 'reuse', sessionId: 's-3' },
    reuse: severalSessions.reuse.map((entry) =>
      entry.launch.provider === 'claude'
        ? {
            ...entry,
            available: false,
            reason: 'provider-not-ready',
            cause: 'provider-limit',
            until: ahead(140),
          }
        : entry,
    ),
  },
  agent: {
    launch: codex,
    recommendation: {
      state: 'recommended',
      excluded: [{ provider: 'claude', reason: 'provider-limit', until: ahead(140) }],
    },
    stoppedProviders: [{ provider: 'claude', until: ahead(140) }],
  },
};
