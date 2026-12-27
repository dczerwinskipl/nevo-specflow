import { describe, expect, it } from 'vitest';
import type { AgentOption, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowI18n } from '../../../../i18n';
import {
  EARLIER_SESSION_ID,
  SESSION_ID,
  agentOptions,
  checkoutHeldBySession,
} from './agentStart.stories-support';
import {
  compactAgentLabel,
  primaryExecutionLabel,
  resolveExecutionTarget,
} from './executionTarget';

const t = createSpecFlowI18n('en').t;
const plT = createSpecFlowI18n('pl').t;

const readyProjection = (agent: AgentOption, human = true): WorkflowActionProjection =>
  ({
    subject: { kind: 'task', specId: 'spec-1', taskId: 'T-1' },
    position: {
      kind: 'ready',
      next: {
        step: { id: 'review', title: 'Review', kind: 'work', purpose: '' },
        agent,
        human,
      },
    },
    actions: { start: {} },
  }) as unknown as WorkflowActionProjection;

describe('resolveExecutionTarget & primaryExecutionLabel', () => {
  it('recommends Run with agent in a new session when fresh is preferred', () => {
    const target = resolveExecutionTarget(readyProjection(agentOptions.fresh));
    expect(target?.primary).toBe('run-with-agent');
    expect(target?.sessionKind).toBe('new-session');
    expect(target?.canExecuteManually).toBe(true);
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Run with agent…');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Uruchom agenta…');
  });

  it('recommends Continue with agent for the current session and exposes fresh & manual alternatives', () => {
    const target = resolveExecutionTarget(readyProjection(agentOptions.reuse), {
      viewedSessionId: SESSION_ID,
    });
    expect(target?.primary).toBe('continue-with-agent');
    expect(target?.sessionKind).toBe('current-session');
    expect(target?.canStartFreshAlternative).toBe(true);
    expect(target?.canExecuteManually).toBe(true);
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Continue with agent…');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Kontynuuj z agentem…');
  });

  it('leaves an unfinished Git operation only what a person can still start', () => {
    const rebase = { kind: 'rebase', startedBy: 'git' } as const;
    const agentOnly = resolveExecutionTarget(readyProjection(agentOptions.fresh), {
      gitOperation: { agent: rebase, anyone: undefined },
    });
    expect(agentOnly).toMatchObject({
      gitOperation: rebase,
      primary: 'execute-manually',
      manualAvailable: true,
    });
    const everyone = resolveExecutionTarget(readyProjection(agentOptions.fresh), {
      gitOperation: { agent: rebase, anyone: rebase },
    });
    expect(everyone).toMatchObject({ gitOperation: rebase, manualAvailable: false });

    // Who runs the step stays said, and the agent is not called unavailable.
    const { launch } = agentOptions.fresh;
    const refused = resolveExecutionTarget(
      readyProjection({
        ...agentOptions.fresh,
        kind: 'unavailable',
        reason: 'git-operation-in-progress',
        gitOperation: rebase,
      }),
      { gitOperation: { agent: rebase, anyone: rebase } },
    );
    expect(refused).toMatchObject({ launch, sessionKind: 'new-session' });
    expect(refused?.unavailableAgent).toBeUndefined();
  });

  it('continues a preferred session although a new one would still need a model', () => {
    const target = resolveExecutionTarget(
      readyProjection({ ...agentOptions.reuse, modelRequired: true }),
    );
    expect(target?.agentNeedsConfiguration).toBe(true);
    expect(target?.primary).toBe('continue-with-agent');
    expect(target?.launch).toEqual(target?.reuseOption?.launch);
  });

  it('identifies an earlier eligible session when outside that session', () => {
    const target = resolveExecutionTarget(readyProjection(agentOptions['three-options']), {
      viewedSessionId: SESSION_ID,
    });
    expect(target?.primary).toBe('continue-with-agent');
    expect(target?.sessionKind).toBe('existing-session');
    expect(target?.reuseOption?.sessionId).toBe(EARLIER_SESSION_ID);
    expect(target?.alternativeSessions.map((entry) => entry.sessionId)).toContain(SESSION_ID);
  });

  it.each(['session-busy', 'session-outcome-unknown', 'provider-not-ready'] as const)(
    'keeps the preferred session as the target while it cannot be continued only for now: %s',
    (reason) => {
      const option = agentOptions['three-options'];
      const session = option.session!;
      const target = resolveExecutionTarget(
        readyProjection({
          ...option,
          session: {
            ...session,
            reuse: session.reuse.map((entry) =>
              entry.sessionId === EARLIER_SESSION_ID
                ? { ...entry, available: false, reason }
                : entry,
            ),
          },
        }),
      );
      expect(target?.primary).toBe('continue-with-agent');
      expect(target?.reuseOption?.sessionId).toBe(EARLIER_SESSION_ID);
      expect(target?.canStartFreshAlternative).toBe(true);
    },
  );

  it('keeps the agent as the main action while a working agent holds the checkout, not while its outcome is unknown', () => {
    const { reuse, fresh } = agentOptions;
    const continued = resolveExecutionTarget(readyProjection(checkoutHeldBySession(reuse, 0)));
    expect(continued).toMatchObject({
      primary: 'continue-with-agent',
      canExecutePrimary: true,
      agentAvailable: false,
      canExecuteManually: true,
    });
    expect(continued?.fallbackReason).toBeUndefined();

    const held = { kind: 'unavailable', reason: 'checkout-busy', launch: fresh.launch! } as const;
    expect(resolveExecutionTarget(readyProjection(held))?.primary).toBe('run-with-agent');
    expect(resolveExecutionTarget(readyProjection(held, false))?.canExecutePrimary).toBe(true);

    for (const unknown of [
      checkoutHeldBySession(reuse, 0, 'unknown'),
      { ...held, holder: { kind: 'agent-outcome-unknown', redacted: true } } as const,
    ]) {
      expect(resolveExecutionTarget(readyProjection(unknown))?.primary).toBe('execute-manually');
      expect(resolveExecutionTarget(readyProjection(unknown, false))?.canExecutePrimary).toBe(
        false,
      );
    }
  });

  it('names only the latest and the preferred session in the menu, of all the run lists', () => {
    const option = agentOptions['three-options'];
    const session = option.session!;
    const target = resolveExecutionTarget(
      readyProjection({
        ...option,
        session: {
          ...session,
          preferred: { kind: 'fresh' },
          reuse: [...session.reuse, { ...session.reuse[1]!, sessionId: 's-other' }],
        },
      }),
    );
    expect(target?.alternativeSessions.map((entry) => entry.sessionId)).toEqual([SESSION_ID]);
  });

  it('recommends Execute manually for a human-only step with no agent alternatives', () => {
    const target = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'not-an-executor' }, true),
    );
    expect(target?.primary).toBe('execute-manually');
    expect(target?.mode).toBe('manual');
    expect(target?.canExecuteManually).toBe(false);
    expect(target?.canStartFreshAlternative).toBe(false);
    expect(target?.alternativeSessions).toEqual([]);
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Execute manually');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Wykonaj ręcznie');
  });

  it('defers session targeting when sessionOptions is absent instead of assuming fresh', () => {
    const withoutSession = {
      ...agentOptions.fresh,
      session: undefined,
    } as AgentOption;
    const target = resolveExecutionTarget(readyProjection(withoutSession));
    expect(target?.primary).toBe('run-with-agent');
    expect(target?.sessionKind).toBeUndefined();
  });

  it('keeps Run with agent when provider or model is not chosen yet, with manual as alternative', () => {
    const unconfiguredAgentOnly = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'provider-not-chosen' }, false),
    );
    expect(unconfiguredAgentOnly?.mode).toBe('agent');
    expect(unconfiguredAgentOnly?.primary).toBe('configure-agent');
    expect(primaryExecutionLabel(t, unconfiguredAgentOnly!.primary)).toBe('Run with agent…');
    expect(primaryExecutionLabel(plT, unconfiguredAgentOnly!.primary)).toBe('Uruchom agenta…');
    expect(unconfiguredAgentOnly?.manualAvailable).toBe(false);
    expect(unconfiguredAgentOnly?.agentNeedsConfiguration).toBe(true);
    expect(unconfiguredAgentOnly?.canExecutePrimary).toBe(true);
    expect(unconfiguredAgentOnly?.canExecuteManually).toBe(false);

    const unconfiguredWithManual = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'model-missing' }, true),
    );
    expect(unconfiguredWithManual?.mode).toBe('agent');
    expect(unconfiguredWithManual?.primary).toBe('configure-agent');
    expect(unconfiguredWithManual?.canExecutePrimary).toBe(true);
    expect(unconfiguredWithManual?.canExecuteManually).toBe(true);
  });

  it('says that the agent is unavailable when nobody can start, and lets the owner choose otherwise', () => {
    const nobody = {
      launch: { archetype: 'reviewer', provider: '', model: '' },
      providerRequired: true,
      modelRequired: true,
    } as const;
    const unavailable = { kind: 'unavailable', reason: 'provider-not-ready', ...nobody } as const;

    const agentOnly = resolveExecutionTarget(readyProjection(unavailable, false));
    expect(agentOnly?.canExecutePrimary).toBe(false);
    expect(agentOnly?.unavailableAgent).toEqual(unavailable);
    const withManual = resolveExecutionTarget(readyProjection(unavailable, true));
    expect(withManual?.fallbackReason).toBe('agent-unavailable');

    const choosable = resolveExecutionTarget(
      readyProjection({ kind: 'available', ...nobody }, false),
    );
    expect(choosable?.primary).toBe('configure-agent');
    expect(choosable?.canExecutePrimary).toBe(true);
  });

  it('keeps primary disabled on agent-only steps when agent is hard-blocked rather than unconfigured', () => {
    const archetypeMissing = resolveExecutionTarget(
      readyProjection(agentOptions['no-agent'], false),
    );
    expect(archetypeMissing?.mode).toBe('agent');
    expect(archetypeMissing?.agentNeedsConfiguration).toBe(false);
    expect(archetypeMissing?.canExecutePrimary).toBe(false);

    const dirtyBlocked = resolveExecutionTarget(readyProjection(agentOptions.dirty, false));
    expect(dirtyBlocked?.mode).toBe('agent');
    expect(dirtyBlocked?.agentNeedsConfiguration).toBe(false);
    expect(dirtyBlocked?.canExecutePrimary).toBe(false);

    const providerBlocked = resolveExecutionTarget(
      readyProjection(agentOptions['provider-not-ready'], false),
    );
    expect(providerBlocked?.mode).toBe('agent');
    expect(providerBlocked?.agentNeedsConfiguration).toBe(false);
    expect(providerBlocked?.canExecutePrimary).toBe(false);

    const heldBlocked = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'provider-not-chosen' }, false),
      {
        agentHeld: true,
        agentHeldReason: 'Waiting for another task',
      },
    );
    expect(heldBlocked?.canExecutePrimary).toBe(false);
  });

  it('distinguishes manual step from agent-unavailable fallback', () => {
    const manualOnly = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'not-an-executor' }, true),
    );
    expect(manualOnly?.mode).toBe('manual');
    expect(manualOnly?.fallbackReason).toBeUndefined();

    const archetypeFallback = resolveExecutionTarget(
      readyProjection(agentOptions['no-agent'], true),
    );
    expect(archetypeFallback?.mode).toBe('manual');
    expect(archetypeFallback?.fallbackReason).toBe('agent-unavailable');

    const heldFallback = resolveExecutionTarget(readyProjection(agentOptions.fresh, true), {
      agentHeld: true,
      agentHeldReason: 'Waiting for another task',
    });
    expect(heldFallback?.mode).toBe('manual');
    expect(heldFallback?.fallbackReason).toBe('agent-unavailable');
    expect(heldFallback?.fallbackDetail).toBe('Waiting for another task');

    const unconfiguredHeldFallback = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'provider-not-chosen' }, true),
      {
        agentHeld: true,
        agentHeldReason: 'Waiting for another task',
      },
    );
    expect(unconfiguredHeldFallback?.mode).toBe('manual');
    expect(unconfiguredHeldFallback?.primary).toBe('execute-manually');
    expect(unconfiguredHeldFallback?.canExecutePrimary).toBe(true);
    expect(unconfiguredHeldFallback?.fallbackReason).toBe('agent-unconfigured');
    expect(unconfiguredHeldFallback?.fallbackDetail).toBe('Waiting for another task');
  });

  it('keeps agent-only steps enabled even when engine omits actions.start (human: false)', () => {
    const target = resolveExecutionTarget({
      subject: { kind: 'task', specId: 'sso', taskId: 't-04' },
      position: {
        kind: 'ready',
        next: {
          step: { id: 'implement', title: 'Implementation', kind: 'work', purpose: 'Implement' },
          human: false,
          agent: {
            kind: 'available',
            launch: {
              archetype: 'implementer',
              provider: 'claude',
              model: 'claude-sonnet',
              effort: 'high',
            },
            session: {
              preferred: { kind: 'fresh' },
              canStartFresh: true,
              canReuseCurrent: false,
              reuse: [],
            },
          },
        },
      },
      actions: {},
    });
    expect(target?.mode).toBe('agent');
    expect(target?.primary).toBe('run-with-agent');
    expect(target?.canExecutePrimary).toBe(true);
    expect(target?.canExecuteManually).toBe(false);
  });

  it('allows opening configuration for agent-only step when model is not chosen (actions: {})', () => {
    const target = resolveExecutionTarget({
      subject: { kind: 'task', specId: 'sso', taskId: 't-04' },
      position: {
        kind: 'ready',
        next: {
          step: { id: 'implement', title: 'Implementation', kind: 'work', purpose: 'Implement' },
          human: false,
          agent: {
            kind: 'unavailable',
            reason: 'provider-not-chosen',
            providerRequired: true,
          },
        },
      },
      actions: {},
    });
    expect(target?.mode).toBe('agent');
    expect(target?.primary).toBe('configure-agent');
    expect(target?.agentNeedsConfiguration).toBe(true);
    expect(target?.canExecutePrimary).toBe(true);
  });

  it('says that the step waits for a failed commit, whatever its agent could do', () => {
    const blocked = (action?: 'work-set-aside', reason = 'attempt-commit-failed') =>
      resolveExecutionTarget({
        ...readyProjection(agentOptions.fresh),
        actions: { start: { unavailable: { reason } } },
        attemptCommit: { reason, stepTitle: 'Implementation', ...(action ? { action } : {}) },
      } as unknown as WorkflowActionProjection)?.commitWait;

    expect(blocked()).toEqual({ failed: true, step: 'Implementation' });
    // A stash that failed is not a commit: the step is blocked, without naming one.
    expect(blocked('work-set-aside')).toEqual({ failed: true });
    expect(blocked(undefined, 'held-suspension')).toBeUndefined();
    expect(resolveExecutionTarget(readyProjection(agentOptions.fresh))?.commitWait).toBeUndefined();
  });

  it('formats compact agent label with catalogue model display name and effort', () => {
    const label = compactAgentLabel(
      { archetype: 'implementer', provider: 'claude', model: 'claude-sonnet', effort: 'high' },
      {
        catalogue: {
          provider: (id) => (id === 'claude' ? 'Claude' : undefined),
          model: (_pid, mid) => (mid === 'claude-sonnet' ? 'Claude Sonnet' : undefined),
        },
      },
    );
    expect(label).toBe('Claude Sonnet · high');
  });
});
