import { describe, expect, it } from 'vitest';

import type {
  AgentArchetype,
  WorkflowDefinition,
  WorkStep,
  WorkflowTransition,
} from '../definitions/model';
import type { WorkflowRun } from '../state/model';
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

const transition = (overrides: Partial<WorkflowTransition> = {}): WorkflowTransition => ({
  id: 'done',
  target: { kind: 'step', step: 'review' },
  continuation: 'auto',
  feedback: 'optional',
  annotations: { effects: [], escalate: false },
  ...overrides,
});

/** The review step in session group `review`, and a run whose agent attempts used these Sessions. */
const grouped: WorkStep = {
  ...review,
  annotations: { ...review.annotations, sessionGroup: 'review' },
};
const definition = {
  id: 'w',
  version: 1,
  title: 'W',
  description: 'W',
  entryStep: 'implement',
  annotations: { subject: 'task' },
  returns: [],
  steps: [
    {
      ...review,
      id: 'implement',
      annotations: { archetype: 'implementer', interaction: 'autonomous' },
    },
    grouped,
  ],
} as unknown as WorkflowDefinition;
const runOf = (...attempts: (readonly [string, string, string, string])[]): WorkflowRun =>
  ({
    workflow: { id: 'w', version: 1, revision: 'r' },
    position: { state: 'ready', step: 'review' },
    returns: [],
    attempts: attempts.map(([step, archetype, provider, sessionId], index) => ({
      step,
      attempt: 1,
      sequence: index + 1,
      startedAt: '2026-12-08T10:00:00.000Z',
      actor: { class: 'agent', details: { archetype, provider, model: 'opus', sessionId } },
    })),
  }) as unknown as WorkflowRun;

const archetypes = (id: string) => (id === 'reviewer' ? reviewer : undefined);

describe('resolveContinuation', () => {
  it('starts a new Session with the preferred provider and its model', () => {
    expect(resolveContinuation({ transition: transition(), next: review, archetypes })).toEqual({
      kind: 'continue',
      step: 'review',
      launch: {
        archetype: 'reviewer',
        provider: 'codex',
        model: 'gpt-x',
        effort: 'high',
        session: { kind: 'fresh' },
      },
    });
  });

  it("continues the group's Session with its own provider and recorded model", () => {
    expect(
      resolveContinuation({
        transition: transition(),
        next: grouped,
        archetypes,
        agentFinished: true,
        run: runOf(
          ['review', 'reviewer', 'claude', 's-1'],
          ['implement', 'implementer', 'codex', 's-2'],
        ),
        definition,
      }),
    ).toEqual({
      kind: 'continue',
      step: 'review',
      launch: {
        archetype: 'reviewer',
        provider: 'claude',
        model: 'opus',
        session: { kind: 'reuse', sessionId: 's-1' },
      },
    });
  });

  it("continues the role's Session from another step, without a session group", () => {
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes,
        agentFinished: true,
        run: runOf(
          ['design-review', 'reviewer', 'claude', 's-1'],
          ['implement', 'implementer', 'codex', 's-2'],
        ),
        definition,
      }),
    ).toMatchObject({
      kind: 'continue',
      launch: { provider: 'claude', session: { kind: 'reuse', sessionId: 's-1' } },
    });
  });

  it('the first attempt of a role starts a new Session, not a fallback', () => {
    expect(
      resolveContinuation({
        transition: transition(),
        next: grouped,
        archetypes,
        agentFinished: true,
        run: runOf(['implement', 'implementer', 'codex', 's-2']),
        definition,
      }),
    ).toMatchObject({ kind: 'continue', launch: { session: { kind: 'fresh' } } });
  });

  it("never replaces the role's own Session it may not continue any more with a new one", () => {
    // An implementer worked in the reviewer's Session: `own` refuses it.
    const run = runOf(
      ['review', 'reviewer', 'claude', 's-1'],
      ['implement', 'implementer', 'claude', 's-1'],
    );
    const own = (id: string) =>
      id === 'reviewer' ? { ...reviewer, sessionPolicy: 'own' as const } : undefined;
    expect(
      resolveContinuation({
        transition: transition(),
        next: grouped,
        archetypes: own,
        agentFinished: true,
        run,
        definition,
      }),
    ).toEqual({
      kind: 'attention',
      step: 'review',
      reason: 'session-unavailable',
      archetype: 'reviewer',
      provider: 'claude',
    });
    // Waiting for the owner anyway: no suggestion to start, the owner chooses in the dialog.
    expect(
      resolveContinuation({
        transition: transition({ continuation: 'owner-action' }),
        next: grouped,
        archetypes: own,
        run,
        definition,
      }),
    ).toMatchObject({ kind: 'attention', reason: 'owner-action' });
  });

  it('asks for attention when the preferred provider has no model, or none is preferred', () => {
    const withoutModel: AgentArchetype = { ...reviewer, providers: [{ provider: 'codex' }] };
    const withoutPreference: AgentArchetype = { ...reviewer, preferredProvider: undefined };
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => withoutModel,
        agentFinished: true,
      }),
    ).toMatchObject({ kind: 'attention', reason: 'model-missing', provider: 'codex' });
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => withoutPreference,
        agentFinished: true,
      }),
    ).toMatchObject({
      kind: 'attention',
      reason: 'provider-not-chosen',
      // The archetype's agent is a suggestion: a person can still choose one for a fresh Session.
      unassigned: { archetype: 'reviewer', provider: '', model: '' },
    });
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => undefined,
        agentFinished: true,
      }),
    ).toMatchObject({ kind: 'attention', reason: 'archetype-missing', archetype: 'reviewer' });
  });

  it('after a person finished, waits for the owner instead of asking to configure agents', () => {
    expect(
      resolveContinuation({
        transition: transition(),
        next: review,
        archetypes: () => ({ ...reviewer, providers: [{ provider: 'codex' }] }),
      }),
    ).toEqual({
      kind: 'attention',
      step: 'review',
      reason: 'owner-action',
      blocker: 'model-missing',
      archetype: 'reviewer',
      provider: 'codex',
      unassigned: { archetype: 'reviewer', provider: 'codex', model: '' },
    });
  });

  // #317: the archetype names its provider without a model ("model not chosen yet"). The owner can
  // still start a fresh Session by choosing the model; nothing continues on its own.
  it('offers the provider of a fresh Session without a model for a person to choose one', () => {
    const withoutModel: AgentArchetype = {
      ...reviewer,
      sessionPolicy: 'fresh',
      providers: [
        { provider: 'codex', effort: 'high' },
        { provider: 'claude', model: 'opus' },
      ],
    };
    const decision = resolveContinuation({
      transition: transition(),
      next: review,
      archetypes: () => withoutModel,
      agentFinished: true,
    });
    expect(decision).toMatchObject({
      kind: 'attention',
      reason: 'model-missing',
      unassigned: {
        archetype: 'reviewer',
        provider: 'codex',
        model: '',
        effort: 'high',
      },
    });
    expect(decision.kind === 'continue').toBe(false);
  });

  it('offers no model choice for a provider the archetype does not list', () => {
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
