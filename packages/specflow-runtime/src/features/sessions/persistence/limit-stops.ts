import type { ProviderLimits, TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';

import type { StoreDatabase } from './database';
import { decode } from './encoding';
import type { RecordedLimitStop, StoredTurn } from './protocol';

type LimitReading = ProviderLimits['items'][number]['limits'];

/** The windows of the reading when every one of them was observed after `at`. */
function observedSince(
  reading: LimitReading,
  at: string,
): readonly TelemetryLimitWindow[] | undefined {
  return reading.status === 'available' && Date.parse(reading.observedAt ?? '') > Date.parse(at)
    ? reading.value.windows
    : undefined;
}

/**
 * The Turns a provider ended on its own limit whose reset is still ahead at `now`, without those the
 * store can tell are over:
 * - the Runtime runs the provider under another account than the stopped Turn's;
 * - a Turn of that account that started after the stop completed. One that already ran proves
 *   nothing: its requests may have been answered before the limit was reached.
 * Whether a newer reading of the account (`windows`) ends a stop is the provider's to say
 * (`SessionDriver.limitHasRoom`). An account that is not known, or a reading that is missing or
 * failed, ends nothing. A stop without a reported reset time is only a past event: nothing says
 * until when it holds.
 */
export function recordedLimitStops(
  { get, all }: Pick<StoreDatabase, 'get' | 'all'>,
  options: {
    readonly now: number;
    /** The account each provider runs under now, as the Runtime last verified it. */
    readonly accounts: readonly { readonly providerId: string; readonly account: string }[];
    /** The stored limits of one account of a provider. */
    readonly limits: (providerId: string, account: string) => LimitReading;
  },
): RecordedLimitStop[] {
  const current = new Map(options.accounts.map((entry) => [entry.providerId, entry.account]));
  const completedSince = (providerId: string, account: string, at: string) =>
    get(
      // CROSS JOIN: from the few Turns that ended since, not from every Session of the provider.
      `SELECT t.id FROM turns t CROSS JOIN sessions s ON s.id=t.session
       LEFT JOIN provider_contexts c ON c.session=s.id
       WHERE t.state='terminal' AND json_extract(t.data,'$.summary.completedAt')>?
       AND json_extract(t.data,'$.summary.createdAt')>?
       AND json_extract(t.data,'$.summary.outcome')='completed' AND s.provider=?
       AND (?='' OR c.scope=?) LIMIT 1`,
      at,
      at,
      providerId,
      account,
      account,
    ) !== undefined;

  const rows = all(
    `SELECT s.provider AS provider,c.scope AS account,t.data AS data FROM turns t
     JOIN sessions s ON s.id=t.session LEFT JOIN provider_contexts c ON c.session=s.id
     WHERE json_extract(t.data,'$.summary.error.reason')='provider-limit'`,
  );

  return rows.flatMap((row): RecordedLimitStop[] => {
    const { summary, limitId } = decode<StoredTurn>(row);
    const resetsAt = summary.error?.limit?.resetsAt;
    const providerId = row.provider;
    if (
      summary.state !== 'terminal' ||
      resetsAt === undefined ||
      !(Date.parse(resetsAt) > options.now) ||
      typeof providerId !== 'string'
    ) {
      return [];
    }

    const at = summary.completedAt;
    const account = typeof row.account === 'string' ? row.account : '';
    const runsAs = current.get(providerId);
    if ((account && runsAs && account !== runsAs) || completedSince(providerId, account, at)) {
      return [];
    }

    const windows = account ? observedSince(options.limits(providerId, account), at) : undefined;

    return [
      {
        providerId,
        at,
        resetsAt,
        ...(limitId !== undefined ? { limitId } : {}),
        ...(windows ? { windows } : {}),
      },
    ];
  });
}
