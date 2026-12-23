import type { TFunction } from 'i18next';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import { limitResetText, providerLimitText } from '../../../sessions';

/**
 * Why the agent's last Turn stopped, in a short sentence (workflow-execution.md "After the agent
 * stops"), from the attempt's structured `turn.end` only, naming the provider when it is known
 * ("Claude reached its usage limit."); `reset` only when the provider reported when the limit
 * resets and that time is still ahead. It says what stopped the agent then, never whether the
 * provider can run now: Continue's own check says that.
 */
export function stopCauseText(
  t: TFunction,
  end: AgentTurnEnd,
  locale: string,
  now: number,
  provider?: string,
): { readonly text: string; readonly reset?: string } {
  if (end.cause === 'provider-limit') {
    const reset = limitResetText(t, end.limit?.resetsAt, locale, now);

    return {
      text: providerLimitText(t, end.limit?.kind ?? 'unspecified', provider),
      ...(reset ? { reset } : {}),
    };
  }

  if (end.stoppedBy) {
    return { text: t(`managedSession.outcomeReason.stoppedBy.${end.stoppedBy}`) };
  }

  if (
    provider &&
    (end.cause === 'provider-auth' ||
      end.cause === 'provider-error' ||
      end.cause === 'native-resume-refused')
  ) {
    return { text: t(`workflowExecution.stopCause.named.${end.cause}`, { provider }) };
  }

  return { text: t(`workflowExecution.stopCause.${end.cause}`) };
}
