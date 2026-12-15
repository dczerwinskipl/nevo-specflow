import { RUNTIME_STOPPED } from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../persistence/protocol';

/**
 * The outcome of an operation SpecFlow aborted: `interrupted` with {@link RUNTIME_STOPPED} when the
 * Runtime shuts down, else `cancelled` (a stop request, or SpecFlow stopping it itself; whether the
 * owner asked is the Turn's own `cancelRequested`, never this outcome).
 */
export function stoppedOutcome(
  reason: unknown,
): Omit<Extract<DriverFact, { kind: 'outcome' }>, 'kind'> {
  return reason === 'shutdown'
    ? {
        outcome: 'interrupted',
        error: { code: RUNTIME_STOPPED, message: 'The Runtime shut down while the agent worked.' },
      }
    : { outcome: 'cancelled' };
}
