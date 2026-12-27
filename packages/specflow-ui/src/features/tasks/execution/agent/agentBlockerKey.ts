import type { TFunction } from 'i18next';
import { gitOperationKey } from '../../../git/read-model';
import { limitResetText } from '../../../sessions';
import { NO_AGENT_REASONS, gitOperationOf, type UnavailableAgent } from './agentOption';

/** The blocker an unavailable agent option is explained by (`workflowExecution.agent.blocker.*`). */
export function blockerKeyOf(option: UnavailableAgent): string {
  if (option.reason === 'dirty-baseline') {
    return 'dirty';
  }

  if (option.reason === 'owner-work-uncommitted') {
    return 'ownerWork';
  }

  if (option.reason === 'owner-state-uncommitted') {
    return 'ownerState';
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
    'held-suspension': 'heldSuspension',
    'profile-missing': 'profileMissing',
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

/** The limit that stopped the agent, or every agent when none is preselected, and its reset. */
export function providerLimitWhy(option: UnavailableAgent, t: TFunction, locale: string): string {
  const reset = limitResetText(t, option.until, locale, Date.now());
  const why =
    option.launch?.provider === ''
      ? t('workflowExecution.agent.recommendation.limitsStopped')
      : t('workflowExecution.agent.blocker.providerNotReady.bodyProviderLimit');

  return reset ? `${why} ${reset}` : why;
}

/**
 * Why an agent did not start, in one line (Now's refused first step, the activity history): the
 * provider's own check result where that is all there is to say, else the blocker's title in the
 * UI's words, never the Runtime's English sentence. A limit is said with its reset time (`locale`).
 */
export function agentUnavailableWhy(
  option: UnavailableAgent,
  t: TFunction,
  step: string,
  locale = 'en',
): string {
  if (option.reason === 'provider-not-ready' && option.cause === 'provider-limit') {
    return providerLimitWhy(option, t, locale);
  }

  const operation = gitOperationOf(option);
  if (operation) {
    return t(gitOperationKey(operation));
  }

  return (
    providerCheckResult(option) ??
    t(
      `workflowExecution.agent.blocker.${blockerKeyOf(option)}.title` as 'workflowExecution.agent.blocker.dirty.title',
      { step, role: t('workflowExecution.agent.roleFallback') },
    )
  );
}

/**
 * The unavailable agent an activity event names (its reason and cause, typed by the contract), for
 * {@link agentUnavailableWhy}; `undefined` without a reason.
 */
export function unavailableAgentOf(
  reason: UnavailableAgent['reason'] | undefined,
  cause: UnavailableAgent['cause'],
  detail: string,
): UnavailableAgent | undefined {
  return reason ? { kind: 'unavailable', reason, ...(cause ? { cause } : {}), detail } : undefined;
}
