import { createHash } from 'node:crypto';

import type { StoreDatabase } from './database';
import { fail } from './encoding';
import type { DriverFact, StoredTurn } from './protocol';

/**
 * The brief delivery registry (agent step execution's incremental brief): per Session and native
 * conversation, the LAST version of each brief section SpecFlow delivered into it and that is still
 * in effect, by the sha256 of the section's id and text. Only the current state is kept: a section
 * delivered as A, then B, then A again is sent again (the conversation last received B), and a
 * withdrawn section is forgotten, so it is sent whole if it returns. A section a Turn sent without
 * an answer from the model is uncertain ({@link UNCERTAIN_DELIVERY}): sent again or withdrawn again.
 *
 * Nothing is recorded when a Turn is admitted or dispatched. The Turn carries its pending delivery
 * (`StoredTurn.briefDelivery`) and it is recorded only once the provider answered the Turn in the
 * native conversation the Session is correlated with (its first model output, see
 * {@link confirmsDelivery}): a refused or failed dispatch, a Turn settled `interrupted` by
 * a Runtime restart, or a process stopped before the model answered never marks anything
 * delivered. A context the provider reported compacted forgets the Session's registry (the
 * conversation no longer holds the sections verbatim), so its next Turn gets the full brief: the
 * epoch of the key is "since the last reported compaction".
 */

/**
 * Whether a fact proves the provider's model received the Turn's request in its native
 * conversation: output it produced in answer to it (its own text, a tool call, a question or a
 * permission request). Correlation alone does not (Codex and Antigravity correlate the native
 * conversation before the input is sent), and neither does commentary SpecFlow writes itself (a
 * notice, which may come before the provider runs at all).
 */
export function confirmsDelivery(fact: DriverFact): boolean {
  return (
    (fact.kind === 'text' && fact.notice === undefined) ||
    (fact.kind === 'work-open' && fact.workKind !== 'commentary') ||
    fact.kind === 'interaction'
  );
}

export interface BriefDeliveries {
  /**
   * The registry state this Turn's request was composed against; the Turn's admission refuses a
   * request composed against another state (the conversation changed meanwhile).
   */
  readonly basis: string;
  /**
   * The sections in effect in the native conversation the next Turn resumes (`sha256` is a section
   * digest or {@link UNCERTAIN_DELIVERY}); empty: none.
   */
  readonly sections: readonly { readonly section: string; readonly sha256: string }[];
  /**
   * The Turn whose brief the native conversation answered last. Absent: none, or a later brief may
   * be in it too ({@link UNCERTAIN_DELIVERY}).
   */
  readonly lastTurnId?: string;
}

const SECTION = /^[a-z][a-z-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_SECTIONS = 64;

/** The native conversation the Session's next Turn resumes, or `undefined` when it starts a new one. */
function resumedNative(db: Pick<StoreDatabase, 'get'>, sessionId: string): string | undefined {
  const context = db.get('SELECT confirmed FROM provider_contexts WHERE session=?', sessionId);
  const native = db.get('SELECT native FROM sessions WHERE id=?', sessionId)?.native;

  return context?.confirmed && typeof native === 'string' ? native : undefined;
}

/**
 * What the Session's next Turn may count as delivered: the registry of the native conversation it
 * resumes (the same rule the Turn's admission applies: a confirmed provider context), else nothing.
 */
export function readBriefDeliveries(
  db: Pick<StoreDatabase, 'get' | 'all'>,
  sessionId: string,
): BriefDeliveries {
  const native = resumedNative(db, sessionId);
  const rows = native
    ? db.all(
        'SELECT section,sha256,turn,delivered_at FROM brief_deliveries WHERE session=? AND native=? ORDER BY section',
        sessionId,
        native,
      )
    : [];
  const sections = rows.map((row) => ({
    section: String(row.section),
    sha256: String(row.sha256),
  }));
  // Every confirmed Turn writes all the sections of its brief, so the latest rows are the last one's.
  const last = rows.reduce<(typeof rows)[number] | undefined>(
    (latest, row) =>
      latest === undefined || String(row.delivered_at) > String(latest.delivered_at) ? row : latest,
    undefined,
  );
  const uncertain = sections.some((entry) => entry.sha256 === UNCERTAIN_DELIVERY);

  return {
    basis: createHash('sha256')
      .update(JSON.stringify([native ?? null, sections]))
      .digest('hex'),
    sections,
    ...(last && !uncertain ? { lastTurnId: String(last.turn) } : {}),
  };
}

/**
 * Checks a Turn's pending delivery at its admission: well formed, and composed against the registry
 * state the Turn will resume (else `TURN_CONFLICT`: compose the request again).
 */
export function admitBriefDelivery(
  db: Pick<StoreDatabase, 'get' | 'all'>,
  sessionId: string,
  delivery: NonNullable<StoredTurn['briefDelivery']> & { readonly basis: string },
): void {
  if (
    !SHA256.test(delivery.basis) ||
    !Array.isArray(delivery.sections) ||
    delivery.sections.length > MAX_SECTIONS ||
    delivery.sections.some(
      (entry) =>
        !SECTION.test(entry.section) || (entry.sha256 !== null && !SHA256.test(entry.sha256)),
    )
  ) {
    fail('SESSION_INPUT_INVALID', 'The brief delivery is not well formed.');
  }

  if (readBriefDeliveries(db, sessionId).basis !== delivery.basis) {
    fail(
      'TURN_CONFLICT',
      "The Session's conversation changed while the brief was composed; start the Turn again.",
    );
  }
}

/**
 * Records the Turn's pending delivery, once, when the provider's model answered it: each section's
 * current version, each withdrawn section forgotten. Nothing without a correlated native
 * conversation (a provider with none keeps no conversation SpecFlow can count on).
 */
export function confirmBriefDelivery(
  db: StoreDatabase,
  sessionId: string,
  turn: StoredTurn,
  at: string,
): void {
  const pending = turn.briefDelivery;
  if (!pending) {
    return;
  }

  const native = resumedNative(db, sessionId);
  if (!native) {
    return;
  }

  delete turn.briefDelivery;

  for (const entry of pending.sections) {
    if (entry.sha256 === null) {
      db.run(
        'DELETE FROM brief_deliveries WHERE session=? AND native=? AND section=?',
        sessionId,
        native,
        entry.section,
      );
    } else {
      db.run(
        'INSERT OR REPLACE INTO brief_deliveries VALUES(?,?,?,?,?,?)',
        sessionId,
        native,
        entry.section,
        entry.sha256,
        turn.summary.turnId,
        at,
      );
    }
  }
}

/**
 * The registry value of a section whose state in the native conversation is unknown: a Turn sent it
 * (changed, new or withdrawn) but settled before the model answered. It equals no section digest, so
 * the next composition sends the section whole, marked updated, when it applies, and withdraws it
 * again when it does not. A confirmed delivery replaces it like any other value.
 */
export const UNCERTAIN_DELIVERY = 'uncertain';

/**
 * A Turn settles with its delivery still pending (the model never answered). Once its request was
 * dispatched it may be in the native transcript or not (Claude writes it before calling the model,
 * Codex once `turn/start` was accepted; a spawn or sign-in failure comes after the dispatch intent),
 * so every section it sent differently from the registry (a changed, new or withdrawn one) is marked
 * {@link UNCERTAIN_DELIVERY}. Unchanged sections stay. A Turn that never reached its dispatch sent
 * nothing, so the registry stays as it was.
 */
export function settleBriefDelivery(
  db: Pick<StoreDatabase, 'get' | 'run'>,
  sessionId: string,
  turn: StoredTurn,
  at: string,
): void {
  const pending = turn.briefDelivery;
  if (!pending) {
    return;
  }

  delete turn.briefDelivery;
  const dispatched = db.get('SELECT dispatched FROM provider_contexts WHERE session=?', sessionId);
  const native = resumedNative(db, sessionId);
  if (!dispatched?.dispatched || !native) {
    return;
  }

  for (const entry of pending.sections) {
    const stored = db.get(
      'SELECT sha256 FROM brief_deliveries WHERE session=? AND native=? AND section=?',
      sessionId,
      native,
      entry.section,
    )?.sha256;
    if (stored !== entry.sha256 && !(stored === undefined && entry.sha256 === null)) {
      db.run(
        'INSERT OR REPLACE INTO brief_deliveries VALUES(?,?,?,?,?,?)',
        sessionId,
        native,
        entry.section,
        UNCERTAIN_DELIVERY,
        turn.summary.turnId,
        at,
      );
    }
  }
}

/**
 * The provider reported its native context compacted: the conversation no longer holds what was
 * delivered verbatim, so the Session's registry is forgotten, and so is the Turn's own pending
 * delivery (its next Turn gets the full brief).
 */
export function forgetBriefDeliveries(
  db: Pick<StoreDatabase, 'run'>,
  sessionId: string,
  turn: StoredTurn,
): void {
  delete turn.briefDelivery;
  db.run('DELETE FROM brief_deliveries WHERE session=?', sessionId);
}
