import { describe, expect, it } from 'vitest';
import type { AgentOption, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowI18n } from '../../../../i18n';
import { EARLIER_SESSION_ID, SESSION_ID, agentOptions } from './agentStart.stories-support';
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
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Run with agent');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Uruchom z agentem');
  });

  it('recommends Continue with agent for the current session and exposes fresh & manual alternatives', () => {
    const target = resolveExecutionTarget(readyProjection(agentOptions.reuse), {
      viewedSessionId: SESSION_ID,
    });
    expect(target?.primary).toBe('continue-with-agent');
    expect(target?.sessionKind).toBe('current-session');
    expect(target?.canStartFreshAlternative).toBe(true);
    expect(target?.canExecuteManually).toBe(true);
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Continue with agent');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Kontynuuj z agentem');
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
    expect(target?.sessionSelection).toBeUndefined();
    expect(target?.sessionKind).toBeUndefined();
  });

  it('allows opening agent configuration when step is agent-only and requires provider/model config', () => {
    const target = resolveExecutionTarget(readyProjection(agentOptions['no-agent'], false));
    expect(target?.mode).toBe('agent');
    expect(target?.primary).toBe('configure-agent');
    expect(primaryExecutionLabel(t, target!.primary)).toBe('Configure agent');
    expect(primaryExecutionLabel(plT, target!.primary)).toBe('Konfiguruj agenta');
    expect(target?.manualAvailable).toBe(false);
    expect(target?.agentNeedsConfiguration).toBe(true);
    expect(target?.canExecutePrimary).toBe(true);
  });

  it('keeps primary disabled on agent-only steps when agent is hard-blocked rather than unconfigured', () => {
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

    const heldBlocked = resolveExecutionTarget(readyProjection(agentOptions['no-agent'], false), {
      agentHeld: true,
      agentHeldReason: 'Waiting for another task',
    });
    expect(heldBlocked?.canExecutePrimary).toBe(false);
  });

  it('distinguishes manual step from agent-unconfigured or agent-unavailable fallback', () => {
    const manualOnly = resolveExecutionTarget(
      readyProjection({ kind: 'unavailable', reason: 'not-an-executor' }, true),
    );
    expect(manualOnly?.mode).toBe('manual');
    expect(manualOnly?.fallbackReason).toBeUndefined();

    const unconfiguredFallback = resolveExecutionTarget(
      readyProjection(agentOptions['no-agent'], true),
    );
    expect(unconfiguredFallback?.mode).toBe('manual');
    expect(unconfiguredFallback?.fallbackReason).toBe('agent-unconfigured');

    const heldFallback = resolveExecutionTarget(readyProjection(agentOptions.fresh, true), {
      agentHeld: true,
    });
    expect(heldFallback?.mode).toBe('manual');
    expect(heldFallback?.fallbackReason).toBe('agent-unavailable');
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
