import type {
  AgentLaunch,
  AgentOption,
  SessionOptions,
  SessionReuseOption,
} from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import {
  agentLimitDetail,
  chosenLaunch,
  neverContinuable,
  withReuseFacts,
  withReuseOptions,
  withRuntimeReasons,
  sessionWorkMode,
  type AgentRuntimeFacts,
} from './availability';

const launch: AgentLaunch = {
  archetype: 'implementer',
  provider: 'claude',
  model: 'claude-sonnet-5-5',
};
const sessionOptions: SessionOptions = {
  preferred: { kind: 'fresh' },
  canStartFresh: true,
  canReuseCurrent: false,
  reuse: [],
};
const available: AgentOption = { kind: 'available', launch };
const ready: AgentRuntimeFacts = { sessions: true, provider: { ready: true } };

describe('the agent option with the Runtime reasons', () => {
  it.each<[string, AgentRuntimeFacts, Partial<Extract<AgentOption, { kind: 'unavailable' }>>]>([
    ['the demo', { ...ready, demo: true }, { reason: 'demo' }],
    // Facts the Runtime knows itself carry a cause, so a client words them (not the detail).
    [
      'Sessions off',
      { sessions: false },
      { reason: 'provider-not-ready', cause: 'sessions-disabled' },
    ],
    [
      'a provider not enabled in this Runtime',
      {
        sessions: true,
        provider: { ready: false, detail: 'Not enabled.', cause: 'provider-not-enabled' },
      },
      { reason: 'provider-not-ready', cause: 'provider-not-enabled' },
    ],
    [
      'a holder SpecFlow cannot tell is still running',
      { ...ready, busy: { detail: 'Unknown.', cause: 'holder-outcome-unknown' } },
      { reason: 'checkout-busy', cause: 'holder-outcome-unknown' },
    ],
    [
      'a provider that is not ready',
      { sessions: true, provider: { ready: false, detail: 'Not signed in.' } },
      { reason: 'provider-not-ready', detail: 'Not signed in.' },
    ],
    [
      'a provider the Runtime is still checking',
      {
        sessions: true,
        provider: { ready: false, checking: true, detail: 'SpecFlow is still checking it.' },
      },
      { reason: 'provider-not-ready', checking: true, detail: 'SpecFlow is still checking it.' },
    ],
    [
      'another agent in the checkout',
      { ...ready, busy: { detail: 'An agent is working in this checkout.' } },
      { reason: 'checkout-busy', detail: 'An agent is working in this checkout.' },
    ],
    [
      'another agent attempt in the checkout, named by what it works on',
      {
        ...ready,
        busy: {
          detail: 'The agent working on Sign-in is working in this checkout.',
          holder: {
            kind: 'agent-working',
            subject: { specId: 'spec-1', taskId: 'task-1', title: 'Sign-in' },
            sessionId: 'session-1',
          },
        },
      },
      {
        reason: 'checkout-busy',
        holder: {
          kind: 'agent-working',
          subject: { specId: 'spec-1', taskId: 'task-1', title: 'Sign-in' },
          sessionId: 'session-1',
        },
      },
    ],
    [
      'the work a taken-over agent attempt left',
      {
        ...ready,
        baseline: {
          reason: 'dirty-baseline',
          paths: ['src/a.ts'],
          count: 1,
          leftBy: {
            ended: 'taken-over',
            subject: { specId: 'spec-1', title: 'Spec' },
            sessionId: 'session-1',
          },
        },
      },
      {
        reason: 'dirty-baseline',
        leftBy: {
          ended: 'taken-over',
          subject: { specId: 'spec-1', title: 'Spec' },
          sessionId: 'session-1',
        },
      },
    ],
    [
      'as many agents as the project allows at once, elsewhere',
      { ...ready, agents: { running: 3, max: 3 } },
      {
        reason: 'agent-limit',
        detail: expect.stringContaining('maxConcurrentAgents: 3') as string,
      },
    ],
    [
      'no place that becomes free by waiting',
      { ...ready, agents: { running: 2, max: 2, awaitingRecovery: 2 } },
      { reason: 'agent-limit', cause: 'holder-outcome-unknown' },
    ],
    [
      'an agent profile the agent could not read, before a dirty checkout',
      {
        ...ready,
        profile: { detail: 'The agent profile of the archetype "implementer" is not a file.' },
        baseline: { reason: 'dirty-baseline', paths: ['src/a.ts'], count: 1 },
      },
      {
        reason: 'profile-missing',
        detail: 'The agent profile of the archetype "implementer" is not a file.',
      },
    ],
    [
      'a dirty checkout',
      { ...ready, baseline: { reason: 'dirty-baseline', paths: ['src/a.ts'], count: 3 } },
      { reason: 'dirty-baseline', paths: ['src/a.ts'], count: 3 },
    ],
    [
      'files changed since the last Turn',
      {
        ...ready,
        baseline: {
          reason: 'baseline-changed',
          detail: '1 file(s) changed since the agent stopped: b.md. Undo or commit, then continue.',
          paths: ['b.md'],
          count: 1,
        },
      },
      {
        reason: 'baseline-changed',
        detail: '1 file(s) changed since the agent stopped: b.md. Undo or commit, then continue.',
        paths: ['b.md'],
      },
    ],
  ])('is unavailable for %s, keeping the launch', (_name, facts, expected) => {
    expect(withRuntimeReasons(available, facts)).toEqual(
      expect.objectContaining({ kind: 'unavailable', launch, ...expected }),
    );
  });

  it('names the first blocker an owner resolves first', () => {
    const baseline = { reason: 'dirty-baseline' as const, paths: [], count: 1 };
    const provider = { ready: false };
    expect(withRuntimeReasons(available, { sessions: true, provider, baseline })).toMatchObject({
      reason: 'provider-not-ready',
    });
    // No other agent could start in a busy checkout either.
    expect(
      withRuntimeReasons(available, {
        sessions: true,
        provider,
        busy: { detail: 'x' },
        baseline,
      }),
    ).toMatchObject({ reason: 'checkout-busy', detail: 'x' });
  });

  it('names an unfinished Git operation before the agent in the checkout, whatever it left there', () => {
    const gitOperation = { kind: 'merge', startedBy: 'specflow' } as const;
    expect(
      withRuntimeReasons(available, { ...ready, gitOperation, busy: { detail: 'x' } }),
    ).toMatchObject({
      reason: 'git-operation-in-progress',
      gitOperation,
      detail:
        'No agent can start: a merge in this checkout is not finished. Finish or abort it, then try again.',
      launch: available.launch,
    });
  });

  it('names the demo and Sessions that are off before the busy checkout', () => {
    const busy = { detail: 'x' };
    expect(withRuntimeReasons(available, { ...ready, demo: true, busy })).toMatchObject({
      reason: 'demo',
    });
    expect(withRuntimeReasons(available, { sessions: false, busy })).toMatchObject({
      reason: 'provider-not-ready',
      cause: 'sessions-disabled',
    });
  });

  it('starts below the limit, and names the busy checkout before the limit', () => {
    expect(withRuntimeReasons(available, { ...ready, agents: { running: 2, max: 3 } })).toBe(
      available,
    );
    expect(
      withRuntimeReasons(available, {
        ...ready,
        busy: { detail: 'x' },
        agents: { running: 3, max: 3 },
      }),
    ).toMatchObject({ reason: 'checkout-busy' });
  });

  // #317: what the role leaves to the owner is not a blocker, and a blocker never hides it.
  it.each<[string, AgentRuntimeFacts]>([
    ['a busy checkout', { ...ready, busy: { detail: 'Busy.' } }],
    ['the agent limit', { ...ready, agents: { running: 2, max: 2 } }],
    [
      'a dirty baseline',
      { ...ready, baseline: { reason: 'dirty-baseline', paths: ['a'], count: 1 } },
    ],
  ])('keeps an unassigned agent and model under %s', (_name, facts) => {
    const unassigned: AgentOption = {
      kind: 'available',
      launch: { ...launch, provider: '', model: '' },
      session: sessionOptions,
      providerRequired: true,
      modelRequired: true,
    };
    expect(withRuntimeReasons(unassigned, facts)).toMatchObject({
      kind: 'unavailable',
      launch: { provider: '', model: '' },
      session: sessionOptions,
      providerRequired: true,
      modelRequired: true,
    });
    expect(withRuntimeReasons({ ...available, modelRequired: true }, facts)).toMatchObject({
      kind: 'unavailable',
      modelRequired: true,
    });
    expect(withRuntimeReasons(available, facts)).not.toHaveProperty('modelRequired');
  });

  it("keeps the definitions' own reason and an available option as they are", () => {
    const missing: AgentOption = { kind: 'unavailable', reason: 'model-missing' };
    expect(withRuntimeReasons(missing, { sessions: false })).toBe(missing);
    expect(withRuntimeReasons({ ...available, session: sessionOptions }, ready)).toEqual({
      ...available,
      session: sessionOptions,
    });
  });
});

describe('the launch an agent step execution start uses (D18)', () => {
  it("takes the owner's choice over the agent settings", () => {
    expect(chosenLaunch(launch, {})).toBe(launch);
    expect(chosenLaunch(launch, { model: 'claude-opus-5-5' })).toMatchObject({
      provider: 'claude',
      model: 'claude-opus-5-5',
    });
    // Another provider needs its own model.
    expect(chosenLaunch(launch, { provider: 'codex' })).toMatchObject({
      provider: 'codex',
      model: '',
    });
  });

  it("runs a model named without an effort with its default, not the role's effort", () => {
    const role = { ...launch, effort: 'high' };

    expect(chosenLaunch(role, { provider: 'claude', model: 'sonnet' })).not.toHaveProperty(
      'effort',
    );
    expect(chosenLaunch(role, { model: 'sonnet', effort: 'low' })).toMatchObject({ effort: 'low' });
    // Nothing chosen but the provider: the role's agent as it is.
    expect(chosenLaunch(role, { provider: 'claude' })).toMatchObject(role);
  });
});

describe('a Session a new attempt could continue, as the Runtime judges it (ADR 0030)', () => {
  const option: SessionReuseOption = {
    sessionId: 's1',
    source: 'current',
    origin: {
      step: 'implement',
      stepTitle: 'Implement',
      attempt: 1,
      at: '2026-12-23T10:00:00.000Z',
    },
    available: true,
    launch: { ...launch, effort: 'high' },
  };

  it('names the agent the Session really runs', () => {
    const workMode = { providerModeId: 'auto', title: 'Auto' };
    expect(
      withReuseFacts(option, {
        exists: true,
        provider: { ready: true },
        own: { model: 'claude-opus-5-5', workMode },
      }),
    ).toEqual({
      ...option,
      launch: { archetype: 'implementer', provider: 'claude', model: 'claude-opus-5-5' },
      workMode,
    });
    // It names none: the model an earlier attempt recorded is not said to be its own.
    expect(withReuseFacts(option, { exists: true, own: {} })).toMatchObject({
      launch: { archetype: 'implementer', provider: 'claude', model: '' },
    });
  });

  it.each<[string, Parameters<typeof withReuseFacts>[1], SessionReuseOption['reason']]>([
    ['a Session that no longer exists', { exists: false }, 'session-missing'],
    ['an archived Session', { exists: true, archived: true }, 'session-archived'],
    ['a Session a Turn runs in', { exists: true, busy: true }, 'session-busy'],
    [
      'a Session whose Turn may still run',
      { exists: true, busy: 'unknown' },
      'session-outcome-unknown',
    ],
    [
      'a Session whose provider cannot run',
      { exists: true, provider: { ready: false, detail: 'Not signed in.' } },
      'provider-not-ready',
    ],
  ])('cannot continue %s, with what blocks it', (_name, facts, reason) => {
    expect(withReuseFacts(option, facts)).toMatchObject({ available: false, reason });
  });

  it('says how full the context is, also of a Session that cannot be continued now', () => {
    const context = { occupiedTokens: 120_000, capacityTokens: 200_000 };
    expect(withReuseFacts(option, { exists: true, context })).toEqual({ ...option, context });
    expect(withReuseFacts(option, { exists: true, busy: true, context })).toMatchObject({
      available: false,
      context,
    });
  });

  it.each<[string, Parameters<typeof neverContinuable>[0], boolean]>([
    ['gone', { exists: false }, true],
    ['archived', { exists: true, archived: true }, true],
    ['busy', { exists: true, busy: true }, false],
    ['with a last Turn that may still run', { exists: true, busy: 'unknown' }, false],
    ['whose provider is not ready', { exists: true, provider: { ready: false } }, false],
  ])('a Session %s: never continuable is %s', (_name, facts, never) => {
    expect(neverContinuable(facts)).toBe(never);
  });

  it("keeps the definitions' reason first", () => {
    const refused = { ...option, available: false, reason: 'session-policy' as const };
    expect(withReuseFacts(refused, { exists: false })).toEqual(refused);
  });

  it('offers Continue here only while the current Session can be continued', () => {
    const group: SessionReuseOption = { ...option, sessionId: 's2', source: 'earlier' };
    const busy = withReuseFacts(option, { exists: true, busy: true });
    const preferred = { kind: 'reuse' as const, sessionId: 's2' };
    expect(
      withReuseOptions({ ...sessionOptions, canReuseCurrent: true, omitted: 1 }, { preferred }, [
        busy,
        group,
      ]),
    ).toEqual({
      ...sessionOptions,
      preferred,
      canReuseCurrent: false,
      reuse: [busy, group],
    });
    expect(withReuseOptions(sessionOptions, sessionOptions, [option]).canReuseCurrent).toBe(true);
  });
});

describe('the work mode of a continued agent Session', () => {
  const providerModes = [
    { modeId: 'auto', title: 'Auto', nativeMode: 'auto', mode: 'workspace-write' as const },
    { modeId: 'manual', title: 'Manual', nativeMode: 'default', mode: 'workspace-write' as const },
  ].map((mode) => ({ ...mode, readiness: 'ready' as const }));

  it("names the Session's own mode by the catalogue's title, never by its id alone", () => {
    expect(sessionWorkMode({ providerModes }, 'manual')).toEqual({
      providerModeId: 'manual',
      title: 'Manual',
    });
    expect(sessionWorkMode({ providerModes }, 'plan')).toBeUndefined();
    expect(sessionWorkMode({ providerModes }, undefined)).toBeUndefined();
    expect(sessionWorkMode(undefined, 'auto')).toBeUndefined();
  });
});

describe("the project's limit of agents at once", () => {
  it('blocks only once as many agents work as the project allows', () => {
    expect(agentLimitDetail(undefined)).toBeUndefined();
    expect(agentLimitDetail({ running: 2, max: 3 })).toBeUndefined();
    expect(agentLimitDetail({ running: 3, max: 3 })).toContain('sessions.maxConcurrentAgents: 3');
  });
});
