import type { StoreDatabase } from './database';
import { decode } from './encoding';
import type { ProviderLimitStop, StoredTurn } from './protocol';

/**
 * The providers that stopped a Turn on their own limit whose reset is still ahead of `now`, each
 * with its latest such stop. A Turn of the provider that completed since shows it runs again. A stop
 * without a reported reset time is only a past event: nothing says until when it holds.
 */
export function limitStops(
  { get, all }: Pick<StoreDatabase, 'get' | 'all'>,
  now: number,
): ProviderLimitStop[] {
  const latest = new Map<string, ProviderLimitStop>();
  const rows = all(
    `SELECT s.provider AS provider,t.data AS data FROM turns t JOIN sessions s ON s.id=t.session
     WHERE json_extract(t.data,'$.summary.error.reason')='provider-limit'`,
  );
  for (const row of rows) {
    const { summary } = decode<StoredTurn>(row);
    const resetsAt = summary.error?.limit?.resetsAt;
    if (
      summary.state !== 'terminal' ||
      resetsAt === undefined ||
      !(Date.parse(resetsAt) > now) ||
      typeof row.provider !== 'string'
    ) {
      continue;
    }

    const stop = { providerId: row.provider, at: summary.completedAt, resetsAt };
    const known = latest.get(stop.providerId);
    if (!known || stop.at > known.at) {
      latest.set(stop.providerId, stop);
    }
  }

  return [...latest.values()].filter(
    ({ providerId, at }) =>
      !get(
        // CROSS JOIN: from the few Turns that ended since, not from every Session of the provider.
        `SELECT t.id FROM turns t CROSS JOIN sessions s ON s.id=t.session
         WHERE t.state='terminal' AND json_extract(t.data,'$.summary.completedAt')>?
         AND json_extract(t.data,'$.summary.outcome')='completed' AND s.provider=? LIMIT 1`,
        at,
        providerId,
      ),
  );
}
