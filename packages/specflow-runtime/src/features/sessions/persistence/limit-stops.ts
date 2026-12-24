import { providerLimitState, type ProviderLimits } from '@nevo/specflow-contracts/sessions';

import type { StoreDatabase } from './database';
import { decode } from './encoding';
import type { ProviderLimitStop, StoredTurn } from './protocol';

type LimitReading = ProviderLimits['items'][number]['limits'];

/**
 * Whether the provider reported free use after `at`: every window of the reading was observed since,
 * and none is used up. The reading is judged when it was made, so an old one counts too; one that is
 * missing, or that names no window, shows nothing.
 */
function freeSince(reading: LimitReading, at: string): boolean {
  const observedAt = Date.parse(reading.observedAt ?? '');
  if (!(observedAt > Date.parse(at))) {
    return false;
  }

  const { staleAt: _staleAt, ...observed } = reading;
  const { state } = providerLimitState({ ...observed, freshness: 'fresh' }, observedAt);

  return state === 'ok' || state === 'near';
}

/**
 * The providers their own limit stops at `now`: a Turn they ended on it, with its reset still ahead,
 * and nothing since that shows they run again. Only evidence ends a stop before its reset:
 * - the Runtime runs the provider under another account than the stopped Turn's;
 * - a later Turn of that account completed;
 * - a later reading of that account's limits shows free use (`freeSince`).
 * An account that is not known, or a reading that is missing or failed, ends nothing. A stop without
 * a reported reset time is only a past event: nothing says until when it holds.
 */
export function limitStops(
  { get, all }: Pick<StoreDatabase, 'get' | 'all'>,
  options: {
    readonly now: number;
    /** The account each provider runs under now, as the Runtime last verified it. */
    readonly accounts: readonly { readonly providerId: string; readonly account: string }[];
    /** The stored limits of one account of a provider. */
    readonly limits: (providerId: string, account: string) => LimitReading;
  },
): ProviderLimitStop[] {
  const current = new Map(options.accounts.map((entry) => [entry.providerId, entry.account]));
  const latest = new Map<string, ProviderLimitStop & { readonly account: string }>();
  const rows = all(
    `SELECT s.provider AS provider,c.scope AS account,t.data AS data FROM turns t
     JOIN sessions s ON s.id=t.session LEFT JOIN provider_contexts c ON c.session=s.id
     WHERE json_extract(t.data,'$.summary.error.reason')='provider-limit'`,
  );
  for (const row of rows) {
    const { summary } = decode<StoredTurn>(row);
    const resetsAt = summary.error?.limit?.resetsAt;
    if (
      summary.state !== 'terminal' ||
      resetsAt === undefined ||
      !(Date.parse(resetsAt) > options.now) ||
      typeof row.provider !== 'string'
    ) {
      continue;
    }

    const account = typeof row.account === 'string' ? row.account : '';
    const runsAs = current.get(row.provider);
    if (account && runsAs && account !== runsAs) {
      continue;
    }

    const known = latest.get(row.provider);
    if (!known || summary.completedAt > known.at) {
      latest.set(row.provider, {
        providerId: row.provider,
        at: summary.completedAt,
        resetsAt,
        account,
      });
    }
  }

  const completedSince = ({ providerId, account, at }: { account: string } & ProviderLimitStop) =>
    get(
      // CROSS JOIN: from the few Turns that ended since, not from every Session of the provider.
      `SELECT t.id FROM turns t CROSS JOIN sessions s ON s.id=t.session
       LEFT JOIN provider_contexts c ON c.session=s.id
       WHERE t.state='terminal' AND json_extract(t.data,'$.summary.completedAt')>?
       AND json_extract(t.data,'$.summary.outcome')='completed' AND s.provider=?
       AND (?='' OR c.scope=?) LIMIT 1`,
      at,
      providerId,
      account,
      account,
    ) !== undefined;

  return [...latest.values()]
    .filter(
      (stop) =>
        !completedSince(stop) &&
        !(stop.account && freeSince(options.limits(stop.providerId, stop.account), stop.at)),
    )
    .map(({ account: _account, ...stop }) => stop);
}
