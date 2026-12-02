import type { TFunction } from 'i18next';
import { AGENT_UNAVAILABLE_REASONS } from '@nevo/specflow-contracts/workflow';
import { NO_AGENT_REASONS, type UnavailableAgent } from './agentOption';

/** The blocker an unavailable agent option is explained by (`workflowExecution.agent.blocker.*`). */
export function blockerKeyOf(option: UnavailableAgent): string {
  if (option.reason === 'dirty-baseline') {
    return 'dirty';
  }

  if (option.reason === 'owner-work-uncommitted') {
    return 'ownerWork';
  }

  if ((NO_AGENT_REASONS as readonly string[]).includes(option.reason)) {
    return 'noAgent';
  }

  if (option.reason === 'provider-not-ready' && option.checking) {
    return 'providerChecking';
  }

  const keys: Partial<Record<UnavailableAgent['reason'], string>> = {
    'provider-not-ready': 'providerNotReady',
    'session-unavailable': 'sessionUnavailable',
    'checkout-busy': 'checkoutBusy',
    'agent-limit': 'agentLimit',
    demo: 'demo',
  };

  return keys[option.reason] ?? 'other';
}

/**
 * The provider's own words about why it is not ready (its check result), which the UI shows as
 * they are: only for `provider-not-ready` without a fact the Runtime knows itself (`cause`) and not
 * while the Runtime is still checking.
 */
export function providerCheckResult(option: UnavailableAgent): string | undefined {
  return option.reason === 'provider-not-ready' && !option.cause && !option.checking
    ? option.detail
    : undefined;
}

/**
 * Why an agent did not start, in one line (Now's refused first step, the activity history): the
 * provider's own check result where that is all there is to say, else the blocker's title in the
 * UI's words, never the Runtime's English sentence.
 */
export function agentUnavailableWhy(option: UnavailableAgent, t: TFunction, step: string): string {
  return (
    providerCheckResult(option) ??
    t(
      `workflowExecution.agent.blocker.${blockerKeyOf(option)}.title` as 'workflowExecution.agent.blocker.dirty.title',
      { step, role: t('workflowExecution.agent.roleFallback') },
    )
  );
}

/**
 * The unavailable agent an activity event names (its reason and cause), for {@link
 * agentUnavailableWhy}; `undefined` for a reason this client does not know.
 */
export function unavailableAgentOf(
  reason: string | undefined,
  cause: string | undefined,
  detail: string,
): UnavailableAgent | undefined {
  if (!reason || !(AGENT_UNAVAILABLE_REASONS as readonly string[]).includes(reason)) {
    return undefined;
  }

  return {
    kind: 'unavailable',
    reason: reason as UnavailableAgent['reason'],
    ...(cause ? { cause: cause as NonNullable<UnavailableAgent['cause']> } : {}),
    detail,
  };
}
