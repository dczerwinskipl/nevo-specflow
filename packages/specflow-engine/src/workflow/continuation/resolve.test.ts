import { describe, expect, it } from 'vitest';

import type { AgentArchetype, WorkStep, WorkflowTransition } from '../definitions/model';
import { resolveContinuation } from './resolve';

const reviewer: AgentArchetype = {
  id: 'reviewer',
  title: 'Reviewer',
  description: 'Reviews.',
  preferredProvider: 'codex',
  providers: [
    { provider: 'codex', model: 'gpt-x', effort: 'high' },
    { provider: 'claude', model: 'opus' },
    { provider: 'antigravity' },
  ],
};

const review: WorkStep = {
  kind: 'work',
  id: 'review',
  title: 'Review',
  purpose: 'Review.',
  executors: ['agent', 'human'],
  annotations: { archetype: 'reviewer', interaction: 'autonomous' },
  transitions: [],
};

const transition = ({
  session = 'fresh',
  ...overrides
}: Partial<WorkflowTransition> & {
  readonly session?: 'fresh' | 'reuse';
} = {}): WorkflowTransition => ({
  id: 'done',
  target: { kind: 'step', step: 'review' },
  continuation: 'auto',
  feedback: 'optional',
  annotations: { session, effects: [], escalate: false },
  ...overrides,
});

const archetypes = (id: string) => (id === 'reviewer' ? reviewer : undefined);

describe('resolveContinuation', () => {
  it('starts a fresh Session with the preferred provider and its model', () => {
    expect(resolveContinuation({ transition: transition(), next: review, archetypes })).toEqual({
      kind: 'continue',
      step: 'review',
      launch: {
        archetype: 'reviewer',
        provider: 'codex',
        model: 'gpt-x',
        effort: 'high',
        session: { mode: 'fresh' },
      },
    });
  });

  it('continues the finishing Session with the model the archetype has for that provider', () => {
    expect(
      resolveContinuation({
        transition: transition({ session: 'reuse' }),
        next: review,
        archetypes,
        finishing: { provider: 'claude', sessionId: 's-1' },
      }),
    ).toMatchObject({
      kind: 'continue',
      launch: { provider: 'claude', model: 'opus', session: { mode: 'reuse', sessionId: 's-1' } },
    });
  });

  it('starts a fresh Session for an independent archetype even when the transition says reuse', () => {
    expect(
      resolveContinuation({
        transition: transition({ session: 'reuse' }),
        next: review,
        archetypes: () => ({ ...reviewer, independent: true }),
        finishing: { provider: 'claude', sessionId: 's-1' },
      }),
    ).toMatchObject({
      kind: 'continue',
      launch: { provider: 'codex', session: { mode: 'fresh' } },
    });
  });

  it.each([
    [
      'the continued provider has no model',
      {
        transition: transition({ session: 'reuse' as const }),
        finishing: { provider: 'antigravity', sessionId: 's' },
      },
      { reason: 'model-missing', provider: 'antigravity' },
    ],
    [
      'the finishing agent reported no Session to continue',
      { transition: transition({ session: 'reuse' as const }), finishing: { provider: 'claude' } },
      { reason: 'session-unavailable' },
    ],
  ])('asks for attention when %s', (_name, input, expected) => {
    expect(resolveContinuation({ ...input, next: review, archetypes })).toMatchObject({
      kind: 'attention',
      step: 'review',
      ...expected,
    });
  });

  it('asks for attention when the preferred provider has no model, or none is preferred', () => {
    const withoutModel: AgentArchetype = { ...reviewer, providers: [{ provider: 'codex' }] };
    const withoutPreference: AgentArchetype = { ...reviewer, preferredProvider: undefined };
    const finishing = { provider: 'claude', sessionId: 's-1' };
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => withoutModel,
        finishing,
      }),
    ).toMatchObject({ kind: 'attention', reason: 'model-missing', provider: 'codex' });
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => withoutPreference,
        finishing,
      }),
    ).toMatchObject({
      kind: 'attention',
      reason: 'provider-not-chosen',
      // The archetype's agent is a suggestion: a person can still choose one for a fresh Session.
      unassigned: { archetype: 'reviewer', provider: '', model: '', session: { mode: 'fresh' } },
    });
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => undefined,
        finishing,
      }),
    ).toMatchObject({ kind: 'attention', reason: 'archetype-missing', archetype: 'reviewer' });
  });

  it.each([
    [
      'a fresh Session has no model',
      transition(),
      { ...reviewer, providers: [{ provider: 'codex' }] },
      'model-missing',
    ],
    [
      'there is no Session to continue',
      transition({ session: 'reuse' }),
      reviewer,
      'session-unavailable',
    ],
  ] as const)(
    'after a person finished, waits for the owner instead of asking to configure agents when %s',
    (_name, input, archetype, blocker) => {
      expect(
        resolveContinuation({ transition: input, next: review, archetypes: () => archetype }),
      ).toEqual({
        kind: 'attention',
        step: 'review',
        reason: 'owner-action',
        blocker,
        archetype: 'reviewer',
        ...(blocker === 'model-missing'
          ? {
              provider: 'codex',
              unassigned: {
                archetype: 'reviewer',
                provider: 'codex',
                model: '',
                session: { mode: 'fresh' },
              },
            }
          : {}),
      });
    },
  );

  // #317: the archetype names its provider without a model ("model not chosen yet"). The owner can
  // still start a fresh Session by choosing the model; nothing continues on its own.
  it('offers the provider of a fresh Session without a model for a person to choose one', () => {
    const withoutModel: AgentArchetype = {
      ...reviewer,
      independent: true,
      providers: [
        { provider: 'codex', effort: 'high' },
        { provider: 'claude', model: 'opus' },
      ],
    };
    const decision = resolveContinuation({
      transition: transition(),
      next: review,
      archetypes: () => withoutModel,
      finishing: { provider: 'antigravity', sessionId: 's-1' },
    });
    expect(decision).toMatchObject({
      kind: 'attention',
      reason: 'model-missing',
      unassigned: {
        archetype: 'reviewer',
        provider: 'codex',
        model: '',
        effort: 'high',
        session: { mode: 'fresh' },
      },
    });
    expect(decision.kind === 'continue').toBe(false);
  });

  it('offers no model choice to continue a Session, nor for a provider the archetype does not list', () => {
    expect(
      resolveContinuation({
        transition: transition({ session: 'reuse' as const }),
        next: review,
        archetypes,
        finishing: { provider: 'antigravity', sessionId: 's' },
      }),
    ).not.toHaveProperty('unassigned');
    expect(
      resolveContinuation({
        transition: transition({ continuation: 'owner-action' }),
        next: review,
        archetypes: () => ({ ...reviewer, preferredProvider: 'gemini' }),
      }),
    ).toMatchObject({ reason: 'owner-action', blocker: 'model-missing' });
    expect(
      resolveContinuation({
        transition: transition({ continuation: 'owner-action' }),
        next: review,
        archetypes: () => ({ ...reviewer, preferredProvider: 'gemini' }),
      }),
    ).not.toHaveProperty('unassigned');
  });

  it('waits for the owner on an owner-action transition and prefills what would start', () => {
    expect(
      resolveContinuation({
        transition: transition({ continuation: 'owner-action' }),
        next: review,
        archetypes,
      }),
    ).toMatchObject({
      kind: 'attention',
      reason: 'owner-action',
      suggestion: { provider: 'codex', model: 'gpt-x' },
    });
    expect(
      resolveContinuation({
        transition: transition({ continuation: 'owner-action' }),
        next: review,
        archetypes: () => ({ ...reviewer, providers: [{ provider: 'codex' }] }),
      }),
    ).toMatchObject({ kind: 'attention', reason: 'owner-action', blocker: 'model-missing' });
  });

  it('treats human steps, waits and the end of the run without starting an agent', () => {
    expect(
      resolveContinuation({
        transition: transition(),
        next: { ...review, executors: ['human'], annotations: { interaction: 'autonomous' } },
        archetypes,
      }),
    ).toEqual({ kind: 'attention', step: 'review', reason: 'human-step' });
    expect(
      resolveContinuation({
        transition: transition(),
        next: {
          kind: 'wait',
          id: 'wait',
          title: 'W',
          purpose: 'W',
          transitions: [],
          annotations: {},
        },
        archetypes,
      }),
    ).toEqual({ kind: 'none', reason: 'waiting-for-tasks' });
    expect(resolveContinuation({ transition: transition(), archetypes })).toEqual({
      kind: 'none',
      reason: 'terminal',
    });
  });
});
