import type { TFunction } from 'i18next';
import type { ProviderLimitKind } from '@nevo/specflow-contracts/sessions';
import type { AgentTurnEnd, AgentTurnEndCause } from '@nevo/specflow-contracts/workflow';
import { formatResetTime } from '../../../sessions';

type CauseKey =
  Exclude<AgentTurnEndCause, 'provider-limit'> | `provider-limit.${ProviderLimitKind}`;

/** The i18n key of a stop's cause; a provider limit is worded by its kind. */
function causeKey(end: AgentTurnEnd): CauseKey {
  return end.cause === 'provider-limit'
    ? `provider-limit.${end.limit?.kind ?? 'unspecified'}`
    : end.cause;
}

/**
 * Why the agent's last Turn stopped, in the owner's words (workflow-execution.md "After the agent
 * stops"), from the attempt's structured `turn.end` only: `short` for a row or a notice line
 * ("Stopped: usage limit reached"), `sentence` for the Task's note, and `reset` only when the
 * provider reported when the limit resets and that time is still ahead. It says what stopped the
 * agent then, never whether the provider can run now: Continue's own check says that.
 */
export function stopCauseText(
  t: TFunction,
  end: AgentTurnEnd,
  locale: string,
  now: number,
): { readonly short: string; readonly sentence: string; readonly reset?: string } {
  const key = causeKey(end);
  const resetsAt = end.limit?.resetsAt;
  const ahead = resetsAt !== undefined && Date.parse(resetsAt) > now;

  return {
    short: t(`workflowExecution.stopCause.short.${key}`),
    sentence: t(`workflowExecution.stopCause.sentence.${key}`),
    ...(ahead
      ? {
          reset: t('workflowExecution.stopCause.resetsAt', {
            time: formatResetTime(resetsAt, locale, now),
          }),
        }
      : {}),
  };
}
