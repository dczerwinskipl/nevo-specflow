import {
  NATIVE_RESUME_REFUSED_REASON,
  NATIVE_SESSION_UNAVAILABLE_REASON,
  PROVIDER_LIMIT_REASON,
  RUNTIME_STOPPED,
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

/** How the Session recorded an ended Turn (`SessionCoordinator.turnEnding`). */
export interface TurnEndingRecord {
  readonly outcome: TurnOutcome;
  readonly error?: TurnError;
  /** A stop request (`cancel`: the owner's Stop, Return or Take over) asked for it. */
  readonly stopRequested?: true;
}

/**
 * Why an agent attempt's ended Turn ended (`AgentAttemptView.turn.end`), from the Session's record
 * of it alone: its outcome, its error's code and stable reason and whether a stop request asked for
 * it, never the error's text. Nothing is guessed: an interruption or a stop SpecFlow cannot
 * attribute is the neutral `interrupted`. A completed Turn in which the agent proposed a result has
 * nothing to explain; one without a proposal is `no-result`, which is not an error. Pure.
 */
export function turnEndOf(ending: TurnEndingRecord, proposed: boolean): AgentTurnEnd | undefined {
  const { outcome, error } = ending;
  switch (outcome) {
    case 'completed':
      return proposed ? undefined : { cause: 'no-result' };
    case 'cancelled':
      // SpecFlow also cancels a Turn itself (it lost its store): only a stop request is the owner's.
      return { cause: ending.stopRequested ? 'owner-stopped' : 'interrupted' };
    case 'interrupted':
      // A provider's own report of an interruption is often SpecFlow's interrupt request: neutral.
      return {
        cause:
          error?.code === 'PROCESS_STOPPED'
            ? 'process-stopped'
            : error?.code === RUNTIME_STOPPED
              ? 'runtime-interrupted'
              : 'interrupted',
      };
    case 'failed':
      break;
  }

  if (error?.reason === PROVIDER_LIMIT_REASON) {
    return { cause: 'provider-limit', limit: error.limit ?? { kind: 'unspecified' } };
  }

  // A refused resume and a lost conversation are an adapter's structured reasons only (ADR 0036).
  if (error?.reason === NATIVE_RESUME_REFUSED_REASON) {
    return { cause: 'native-resume-refused' };
  }

  if (error?.reason === NATIVE_SESSION_UNAVAILABLE_REASON) {
    return { cause: 'native-session-unavailable' };
  }

  if (error?.code === 'PROVIDER_AUTH_REQUIRED') {
    return { cause: 'provider-auth' };
  }

  return error !== undefined && PROVIDER_ERROR_CODES.has(error.code)
    ? { cause: 'provider-error' }
    : { cause: 'failed' };
}
