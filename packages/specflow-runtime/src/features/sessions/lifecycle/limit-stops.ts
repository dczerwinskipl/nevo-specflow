import type { DriverFact, RecordedLimitStop } from '../persistence/protocol';
import type { SessionStore } from '../persistence/store';
import type { SessionDriver } from '../providers/driver';

/**
 * The stopped Turns of a provider whose limit has room in a reading that is about to be stored, by
 * the judgement of its driver (`SessionDriver.limitHasRoom`). The store records their end in the
 * transaction of the reading, for those of the reading's account from before it.
 */
export async function limitStopsWithRoom(
  store: Pick<SessionStore, 'call'>,
  providerId: string,
  driver: SessionDriver | undefined,
  facts: readonly DriverFact[],
): Promise<string[]> {
  const windows = facts.flatMap((fact) =>
    fact.kind === 'measurement' && fact.metric === 'limits' ? fact.value.windows : [],
  );
  if (!driver?.limitHasRoom || windows.length === 0) {
    return [];
  }

  const stops = await store.call<readonly RecordedLimitStop[]>({
    op: 'limit-stops',
    now: Date.now(),
    accounts: [],
    withAllowed: true,
  });

  return stops
    .filter(
      (stop) =>
        stop.providerId === providerId &&
        stop.limitId !== undefined &&
        driver.limitHasRoom?.(stop.limitId, windows) === true,
    )
    .map((stop) => stop.turnId);
}
