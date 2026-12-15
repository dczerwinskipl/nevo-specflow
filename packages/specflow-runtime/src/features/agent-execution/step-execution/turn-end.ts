import {
  PROVIDER_LIMIT_REASON,
  type TurnError,
  type TurnOutcome,
} from '@nevo/specflow-contracts/sessions';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';

/** Error codes of a failure of the provider or its process, with no finer classification. */
const PROVIDER_ERROR_CODES: ReadonlySet<string> = new Set([
  'PROVIDER_FAILED',
  'PROVIDER_UNAVAILABLE',
  'PROTOCOL_FAILED',
  'PROCESS_FAILED',
  'TIMEOUT',
]);

/**
 * Why an agent attempt's ended Turn ended (`AgentAttemptView.turn.end`), from the Session's record
 * of it alone: its outcome, its error's code and its stable reason, never the error's text. A
 * completed Turn in which the agent proposed a result has nothing to explain; one without a proposal
 * is `no-result`, which is not an error. Pure.
 */
export function turnEndOf(
  ending: { readonly outcome: TurnOutcome; readonly error?: TurnError },
  proposed: boolean,
): AgentTurnEnd | undefined {
  const { outcome, error } = ending;
  switch (outcome) {
    case 'completed':
      return proposed ? undefined : { cause: 'no-result' };
    case 'cancelled':
      return { cause: 'owner-stopped' };
    case 'interrupted':
      return { cause: 'runtime-interrupted' };
    case 'failed':
      break;
  }

  if (error?.reason === PROVIDER_LIMIT_REASON) {
    return { cause: 'provider-limit', limit: error.limit ?? { kind: 'unspecified' } };
  }

  if (error?.code === 'PROVIDER_AUTH_REQUIRED') {
    return { cause: 'provider-auth' };
  }

  if (error?.code === 'PROCESS_STOPPED') {
    return { cause: 'process-stopped' };
  }

  return error !== undefined && PROVIDER_ERROR_CODES.has(error.code)
    ? { cause: 'provider-error' }
    : { cause: 'failed' };
}
