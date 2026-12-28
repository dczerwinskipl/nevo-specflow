import { providerLimitState, type ProviderLimitCheck } from '@nevo/specflow-contracts/sessions';
import type { RecordedLimitStop } from '../persistence/protocol';
import type { SessionStore } from '../persistence/store';
import type { SessionDriver } from '../providers/driver';
import type { createSessionTelemetryService } from './telemetry';

type Telemetry = ReturnType<typeof createSessionTelemetryService>;

/** The latest of the known times. */
const latest = (times: readonly (string | undefined)[]): string | undefined =>
  times
    .filter((time): time is string => time !== undefined)
    .reduce<string | undefined>(
      (chosen, time) =>
        chosen !== undefined && Date.parse(chosen) >= Date.parse(time) ? chosen : time,
      undefined,
    );

/**
 * The owner's check of a limit that holds a provider's agent, after they bought more usage or the
 * provider reset it. It only reads: the provider is asked for its limits, never for a Turn, and a
 * window with room ends the stop as any stored reading does. Bought usage is only told, because it
 * costs money: `allow` is the owner's explicit permission to start in spite of the limit.
 */
export function createLimitChecks(deps: {
  readonly store: Pick<SessionStore, 'call'>;
  readonly telemetry: Pick<Telemetry, 'providerLimits' | 'readAccountLimits'>;
  readonly driverFor: (providerId: string) => SessionDriver;
  /** The stops that hold now, under the accounts the providers run as. */
  readonly stops: (now: number) => Promise<readonly RecordedLimitStop[]>;
}) {
  async function check(providerId: string): Promise<ProviderLimitCheck> {
    const driver = deps.driverFor(providerId);
    const reading = await deps.telemetry.readAccountLimits(providerId);
    const now = Date.now();
    const [recorded, accounts] = await Promise.all([
      deps.stops(now),
      deps.telemetry.providerLimits(),
    ]);
    const stops = recorded.filter((stop) => stop.providerId === providerId);
    const account = accounts.find((entry) => entry.providerId === providerId);
    const limit = providerLimitState(account?.limits, now);
    if (stops.length === 0 && limit.state === 'used-up' && account?.allowedUntil !== undefined) {
      return { state: 'allowed', until: account.allowedUntil };
    }

    if (!reading) {
      return { state: 'unchecked' };
    }

    if (stops.length === 0 && limit.state !== 'used-up') {
      return { state: 'clear' };
    }

    // The answer denies bought usage only for a limit it carries and was asked after.
    const carried = stops.every(
      (stop) =>
        stop.limitId !== undefined &&
        stop.at < reading.observedAt &&
        driver.limitHasRoom?.(stop.limitId, reading.windows) === false,
    );
    const until = latest([...stops.map((stop) => stop.resetsAt), limit.until]);

    return {
      state: 'limit',
      extraUsage:
        reading.extraUsage === 'on' ? 'on' : reading.extraUsage && carried ? 'off' : 'unknown',
      ...(until !== undefined ? { until } : {}),
    };
  }

  return {
    check,
    /**
     * Allows starts until the limit resets, when a check now still finds the limit and nothing in it
     * says that no more usage is there; otherwise answers what the check found. Only the hold by the
     * limit ends: every other check of a start stays, and the provider's next stop by a limit takes
     * the permission back.
     */
    async allow(providerId: string): Promise<ProviderLimitCheck> {
      const at = new Date().toISOString();
      const account = deps.driverFor(providerId).contextScope?.();
      const found = await check(providerId);
      if (
        !account ||
        found.state !== 'limit' ||
        found.extraUsage === 'off' ||
        found.until === undefined
      ) {
        return found;
      }

      await deps.store.call({
        op: 'provider-limits-allow',
        providerId,
        account,
        at,
        until: found.until,
      });

      return { state: 'allowed', until: found.until };
    },
  };
}
