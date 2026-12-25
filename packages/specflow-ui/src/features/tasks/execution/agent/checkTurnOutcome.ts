import { apiErrorCode } from '../../../../shared/http/apiErrorCode';
import { isApiError } from '../../../../api';
import type { ManagedSessionsApi } from '../../../sessions';
import { OutcomeStillUnknown } from '../refusal';

/**
 * Check outcome: asks the Runtime to settle a Turn that may still run. Without proof it answers `409
 * SESSION_RECOVERY_REQUIRED`: a definite answer that the outcome is still unknown
 * (`OutcomeStillUnknown`), not a lost one, although the Session commands class that code as an
 * unknown outcome.
 */
export async function checkTurnOutcome(
  api: Pick<ManagedSessionsApi, 'reconcile'>,
  turn: { readonly sessionId: string; readonly turnId: string },
  requestId: string,
) {
  try {
    return await api.reconcile(turn.sessionId, turn.turnId, requestId);
  } catch (error) {
    throw apiErrorCode(error) === 'SESSION_RECOVERY_REQUIRED'
      ? new OutcomeStillUnknown(error)
      : error;
  }
}

/** The last check was refused because the person may not manage the Session: another one is too. */
export const mayNotCheckOutcome = (error: unknown) =>
  isApiError(error) && error.kind === 'forbidden';
