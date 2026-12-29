import type { StoreDatabase } from './database';
import { decode } from './encoding';
import type { RecordedLimitStop, StoredTurn } from './protocol';

/** The Turns a provider ended on its own limit, without those whose stop is recorded as ended. */
const OPEN_STOPS = `FROM turns t JOIN sessions s ON s.id=t.session
 LEFT JOIN provider_contexts c ON c.session=s.id
 WHERE json_extract(t.data,'$.summary.error.reason')='provider-limit'
 AND json_extract(t.data,'$.limitEndedAt') IS NULL`;

/**
 * The stops whose reset is still ahead at `now` and whose end is not recorded, without those of a
 * provider the Runtime runs under another account now: they hold again once it is back on theirs.
 * An account that is not known excludes nothing. A stop without a reported reset time is only a
 * past event: nothing says until when it holds. A stop the owner allowed starts in spite of holds
 * nothing while a permission for its account is in force, and holds again as before without one.
 */
export function recordedLimitStops(
  { all }: Pick<StoreDatabase, 'all'>,
  options: {
    readonly now: number;
    /** The account each provider runs under now, as the Runtime last verified it. */
    readonly accounts: readonly { readonly providerId: string; readonly account: string }[];
    /** Also the stops a permission suspends: evidence ends them meanwhile as any other. */
    readonly withAllowed?: true;
  },
): RecordedLimitStop[] {
  const current = new Map(options.accounts.map((entry) => [entry.providerId, entry.account]));
  const permissions = options.withAllowed
    ? []
    : all('SELECT provider,account,until FROM provider_limit_permissions').filter(
        (row) => Date.parse(String(row.until)) > options.now,
      );

  return all(
    `SELECT s.provider AS provider,c.scope AS account,t.data AS data ${OPEN_STOPS}`,
  ).flatMap((row): RecordedLimitStop[] => {
    const { summary, limitId, limitAllowedAt } = decode<StoredTurn>(row);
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

    const runsAs = current.get(providerId);
    if (row.account && runsAs && row.account !== runsAs) {
      return [];
    }

    const account = typeof row.account === 'string' && row.account !== '' ? row.account : runsAs;
    if (
      limitAllowedAt !== undefined &&
      permissions.some(
        (given) => given.provider === providerId && (!account || given.account === account),
      )
    ) {
      return [];
    }

    return [
      {
        providerId,
        turnId: summary.turnId,
        at: summary.completedAt,
        resetsAt,
        ...(limitId !== undefined ? { limitId } : {}),
      },
    ];
  });
}

/**
 * Records that stops are over, with the stopped Turns, in the transaction that stores the evidence.
 * An end is final: no later reading, failure or restart opens the stop again, and recording it again
 * changes nothing.
 */
function endStops({ run }: Pick<StoreDatabase, 'run'>, stops: string, ...args: string[]): void {
  run(
    `UPDATE turns SET data=json_set(data,'$.limitEndedAt',?) WHERE id IN (SELECT t.id ${OPEN_STOPS} AND ${stops})`,
    ...args,
  );
}

/**
 * Ends the stops of `turnIds`, which the provider's driver found over in a reading of `account`
 * (`SessionDriver.limitHasRoom`). Only stops of that account from before the reading.
 */
export function endLimitStopsByReading(
  db: Pick<StoreDatabase, 'run'>,
  reading: {
    readonly turnIds: readonly string[];
    readonly providerId: string;
    readonly account: string;
    readonly observedAt: string;
  },
): void {
  if (reading.turnIds.length) {
    endStops(
      db,
      `t.id IN (SELECT value FROM json_each(?)) AND s.provider=? AND c.scope=?
       AND json_extract(t.data,'$.summary.completedAt')<?`,
      reading.observedAt,
      JSON.stringify(reading.turnIds),
      reading.providerId,
      reading.account,
      reading.observedAt,
    );
  }
}

/**
 * Whether a limit stopped a Turn of the account at `at` or later, with a known reset or without one
 * (Codex), also a Turn whose account is not known.
 */
export function limitStoppedSince(
  { get }: Pick<StoreDatabase, 'get'>,
  since: { readonly providerId: string; readonly account: string; readonly at: string },
): boolean {
  return (
    get(
      `SELECT t.id ${OPEN_STOPS} AND s.provider=? AND COALESCE(c.scope,'') IN ('',?)
       AND json_extract(t.data,'$.summary.completedAt')>=? LIMIT 1`,
      since.providerId,
      since.account,
      since.at,
    ) !== undefined
  );
}

/**
 * Marks the account's stops from before the owner allowed starts at `at`, also those whose account is
 * not known. It says nothing about the limit itself, so it ends none of them: they are suspended while
 * a permission is in force (`recordedLimitStops`). A mark of an earlier permission stays.
 */
export function allowLimitStops(
  { run }: Pick<StoreDatabase, 'run'>,
  allowed: { readonly providerId: string; readonly account: string; readonly at: string },
): void {
  run(
    `UPDATE turns SET data=json_set(data,'$.limitAllowedAt',?) WHERE id IN (SELECT t.id ${OPEN_STOPS}
     AND json_extract(t.data,'$.limitAllowedAt') IS NULL
     AND s.provider=? AND COALESCE(c.scope,'') IN ('',?)
     AND json_extract(t.data,'$.summary.completedAt')<?)`,
    allowed.at,
    allowed.providerId,
    allowed.account,
    allowed.at,
  );
}

/**
 * Ends the provider's stops a completed Turn of the same account shows to be over: those from before
 * it started. One that already ran proves nothing: its requests may have been answered before the
 * limit was reached. Nor does one started since the owner allowed starts in spite of the stop: it may
 * have run on bought usage. The Turn also ends a stop whose account is not known.
 */
export function endLimitStopsByTurn(
  db: Pick<StoreDatabase, 'get' | 'run'>,
  sessionId: string,
  turn: { readonly createdAt: string; readonly completedAt: string },
): void {
  const ran = db.get(
    'SELECT s.provider AS provider,c.scope AS account FROM sessions s LEFT JOIN provider_contexts c ON c.session=s.id WHERE s.id=?',
    sessionId,
  );
  if (typeof ran?.provider === 'string') {
    endStops(
      db,
      `s.provider=? AND COALESCE(c.scope,'') IN ('',?)
       AND json_extract(t.data,'$.summary.completedAt')<?
       AND COALESCE(json_extract(t.data,'$.limitAllowedAt')>?,1)`,
      turn.completedAt,
      ran.provider,
      typeof ran.account === 'string' ? ran.account : '',
      turn.createdAt,
      turn.createdAt,
    );
  }
}

/**
 * The same for the Turns that completed before the Runtime recorded ends, once when the store is
 * opened: a stop they ended must not hold again. Only stops whose reset is still ahead matter.
 */
export function endLimitStopsOfStoredTurns(
  db: Pick<StoreDatabase, 'all' | 'get' | 'run'>,
  now: string,
): void {
  const oldest = db.get(
    `SELECT MIN(json_extract(t.data,'$.summary.completedAt')) AS at ${OPEN_STOPS}
     AND json_extract(t.data,'$.summary.error.limit.resetsAt')>?`,
    now,
  )?.at;
  if (typeof oldest !== 'string') {
    return;
  }

  for (const row of db.all(
    `SELECT session,data FROM turns WHERE state='terminal'
     AND json_extract(data,'$.summary.completedAt')>? AND json_extract(data,'$.summary.createdAt')>?
     AND json_extract(data,'$.summary.outcome')='completed'`,
    oldest,
    oldest,
  )) {
    const { summary } = decode<StoredTurn>(row);
    if (summary.state === 'terminal') {
      endLimitStopsByTurn(db, String(row.session), summary);
    }
  }
}
