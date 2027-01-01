import { parentPort, workerData, isMainThread } from 'node:worker_threads';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import type {
  ConversationEntry,
  TextPreview,
  SessionChange,
  WorkSummary,
  Interaction,
  ToolActionSummary,
  RefreshTelemetryReceipt,
  WorkDigest,
  TurnError,
} from '@nevo/specflow-contracts/sessions';
import { isWritingSessionMode, SessionLimits } from '@nevo/specflow-contracts/sessions';
import type { StoredSession, StoredTurn, StoreCommand, WorkerRequest } from './protocol';
import { terminalizeTurn } from '../lifecycle/reducer';
import {
  countActionTransition,
  countWorkTransition,
  emptyWorkAggregate,
  hasToolActions,
} from '../lifecycle/work-aggregate';
import { StoreFault, fail, decode, type Row } from './encoding';
import { CREATED_SEQ_KEY, initializeSessionSchema } from './schema';
import { UNSETTLED_CHECKOUT_TURNS_SQL } from './checkout-turns';
import { createContentStorage } from './content';
import { createRequestJournal } from './requests';
import { createSessionCursors } from './cursors';
import { createSessionReads } from './reads';
import { createProviderFacts } from './facts';
import { createEffectReconciliation } from './reconciliation';
import { parseProcessIdentity } from '../providers/process/process-identity';
import { createSessionTelemetry } from './telemetry';
import { createSessionManagement } from './session-management';
import { createFingerprint, createSessionAssociations } from './associations';
import { createSessionArtifacts } from './artifacts';
import { createSessionCatalogue } from './catalogue';
import { RUNTIME_STOPPED } from '@nevo/specflow-contracts/sessions';
import { questionAnswerError, QUESTION_ITEM_BYTES } from '../interactions/question-answers';
import { answeredQuestion } from './answered-question';
import { endLimitStopsByTurn, endLimitStopsOfStoredTurns, recordedLimitStops } from './limit-stops';
import { admitBriefDelivery, readBriefDeliveries, settleBriefDelivery } from './brief-deliveries';

/** Normal frames keep the 64 KiB cap. A set reserves the previous per-item budget for
 * each extra question. Its Work also records the selected IDs and escaped text previews. */
function eventByteLimit(changes: SessionChange['changes']) {
  const interaction = 'projection' in changes ? changes.projection?.interaction : undefined;
  const incoming =
    interaction?.kind === 'question' ? (interaction.additionalQuestions?.length ?? 0) : 0;
  const recorded =
    'items' in changes
      ? Math.max(
          0,
          ...changes.items.map((item) =>
            'additionalQuestions' in item ? (item.additionalQuestions?.length ?? 0) : 0,
          ),
        )
      : 0;

  return SessionLimits.eventBytes + Math.max(incoming, recorded * 2) * QUESTION_ITEM_BYTES;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const TELEMETRY_PUBLICATION_RETRY_MS = 1000;
/**
 * The change kinds that are meaningful Session activity and move `activity_at`: a Turn (start,
 * settle, failure, cancel, restart recovery), a conversation entry, an interaction and a tool work
 * item. Not `session` (rename, archive, unarchive) and not `telemetry`.
 */
const ACTIVITY_KINDS: ReadonlySet<SessionChange['kind']> = new Set([
  'turn',
  'conversation',
  'interaction',
  'work',
]);

/** Separate Worker entry: imported surface checks must not acquire a database. */
export async function runSessionWorker(): Promise<void> {
  const options = workerData as {
    kind: string;
    directory: string;
    projectId: string;
    runtimeId: string;
    pid: number;
  };
  if (!parentPort || options.kind !== 'session-store') {
    return;
  }

  const port = parentPort;
  await mkdir(options.directory, { recursive: true });
  const db = new DatabaseSync(join(options.directory, 'sessions.sqlite'));
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
  );
  let readRows = 0,
    contentBytes = 0;
  function account(rows: Row[]) {
    readRows += rows.length;
    for (const row of rows) {
      for (const value of Object.values(row)) {
        if (value instanceof Uint8Array) {
          contentBytes += value.byteLength;
        }
      }
    }
  }

  const get = (sql: string, ...args: SQLInputValue[]) => {
    const row = db.prepare(sql).get(...args) as Row | undefined;
    if (row) {
      account([row]);
    }

    return row;
  };

  const all = (sql: string, ...args: SQLInputValue[]) => {
    const rows = db.prepare(sql).all(...args) as Row[];
    account(rows);

    return rows;
  };

  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  initializeSessionSchema(db, get);
  let epoch = 0;
  const committedChanges = new Set<string>();
  const transactionChanges = new Set<string>();
  const now = () => new Date().toISOString();
  function transaction<T>(fn: () => T, acquiring = false): T {
    transactionChanges.clear();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!acquiring) {
        const owner = get('SELECT * FROM owner WHERE id=1');
        if (owner?.runtime !== options.runtimeId || Number(owner.epoch) !== epoch) {
          fail('SESSION_STORE_BUSY', 'Session store ownership was lost.');
        }
      }

      const result = fn();
      db.exec('COMMIT');
      for (const sessionId of transactionChanges) {
        committedChanges.add(sessionId);
      }

      return result;
    } catch (error) {
      db.exec('ROLLBACK');

      throw error;
    }
  }

  transaction(() => {
    const previous = get('SELECT * FROM owner WHERE id=1');
    if (previous?.runtime) {
      try {
        process.kill(Number(previous.pid), 0);

        return fail('SESSION_STORE_BUSY', 'Another Runtime owns this Session store.');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          return fail('SESSION_STORE_BUSY', 'The previous Runtime could not be proven stopped.');
        }
      }
    }

    epoch = Number(previous?.epoch ?? 0) + 1;
    run('INSERT OR REPLACE INTO owner VALUES(1,?,?,?)', options.runtimeId, options.pid, epoch);
    run('INSERT OR IGNORE INTO meta VALUES(?,?)', 'generation', randomUUID());
    run('INSERT OR IGNORE INTO meta VALUES(?,?)', 'cursor-key', randomBytes(32).toString('hex'));
    run('INSERT OR IGNORE INTO meta VALUES(?,?)', 'project', options.projectId);
    if (get('SELECT value FROM meta WHERE key=?', 'project')?.value !== options.projectId) {
      fail('SESSION_STORE_UNAVAILABLE', 'Session store belongs to another project.');
    }
  }, true);
  const generation = String(get('SELECT value FROM meta WHERE key=?', 'generation')!.value);
  const cursorKey = Buffer.from(
    String(get('SELECT value FROM meta WHERE key=?', 'cursor-key')!.value),
    'hex',
  );
  function session(id: string): StoredSession {
    const row = get('SELECT data FROM sessions WHERE id=?', id);
    if (!row) {
      return fail('SESSION_NOT_FOUND', 'Session not found.');
    }

    return decode<StoredSession>(row);
  }

  function turn(id: string, sid: string): StoredTurn {
    return decode<StoredTurn>(get('SELECT data FROM turns WHERE id=? AND session=?', id, sid));
  }

  /** The list projection columns mirror `data` in the same statement. */
  function saveSession(s: StoredSession): void {
    const info = s.snapshot.session;
    run(
      'UPDATE sessions SET seq=?,ordinal=?,data=?,archived_at=?,readiness=?,updated_at=? WHERE id=?',
      s.snapshot.eventSeq,
      s.ordinal,
      JSON.stringify(s),
      info.archivedAt ?? null,
      info.readiness,
      info.updatedAt,
      info.sessionId,
    );
  }

  function saveTurn(sid: string, t: StoredTurn): void {
    run(
      'UPDATE turns SET state=?,data=? WHERE id=? AND session=?',
      t.summary.state,
      JSON.stringify(t),
      t.summary.turnId,
      sid,
    );
  }

  function projection(s: StoredSession) {
    const p = s.snapshot;

    return {
      session: p.session,
      activeTurn: p.activeTurn ?? null,
      currentActivity: p.currentActivity ?? null,
      interaction: p.interaction ?? null,
    };
  }

  function emit(s: StoredSession, kind: SessionChange['kind'], changes: unknown): void {
    transactionChanges.add(s.snapshot.session.sessionId);
    s.snapshot.eventSeq++;
    s.snapshot.revision++;
    // Telemetry is a measurement, not Session activity: it never moves `updatedAt` (list order).
    if (kind !== 'telemetry') {
      s.snapshot.session.updatedAt = now();
    }

    const event = {
      sessionId: s.snapshot.session.sessionId,
      eventSeq: s.snapshot.eventSeq,
      kind,
      changes,
    };
    const encoded = JSON.stringify(event);
    if (Buffer.byteLength(encoded) > eventByteLimit(changes as SessionChange['changes'])) {
      fail('SESSION_PAYLOAD_TOO_LARGE', 'Canonical event exceeds its byte budget.');
    }

    run('INSERT INTO events VALUES(?,?,?,?)', event.sessionId, event.eventSeq, Date.now(), encoded);
    run('DELETE FROM events WHERE session=? AND seq<=?', event.sessionId, event.eventSeq - 10000);
    run('DELETE FROM events WHERE session=? AND at<?', event.sessionId, Date.now() - 86400000);
    saveSession(s);
    if (ACTIVITY_KINDS.has(kind)) {
      touchActivity(event.sessionId);
    }
  }

  /**
   * Moves the Session's last meaningful activity (the `activity` list order) and its association
   * copy, in the caller's transaction. It never decreases: a clock step back cannot move a Session
   * down the list.
   */
  function touchActivity(sessionId: string): void {
    run('UPDATE sessions SET activity_at=MAX(activity_at,?) WHERE id=?', now(), sessionId);
    run(
      'UPDATE session_associations SET activity_at=(SELECT activity_at FROM sessions WHERE id=?1) WHERE session=?1',
      sessionId,
    );
  }

  const content = createContentStorage({ get, all, run });
  const { body, tail, preview } = content;
  function entry(
    s: StoredSession,
    tid: string,
    kind: ConversationEntry['kind'],
    text: TextPreview,
    workId?: string,
    existing?: string,
    digest?: WorkDigest,
    error?: ConversationEntry['error'],
    notice?: ConversationEntry['notice'],
    origin?: ConversationEntry['origin'],
    /** An owner message to an open agent attempt: its entry is the message's id. */
    delivered?: { readonly messageId: string },
  ): ConversationEntry {
    if (delivered && get('SELECT id FROM entries WHERE id=?', delivered.messageId)) {
      // Recorded already (a provider that echoes a message twice): kept once, where it was first.
      return decode<ConversationEntry>(
        get('SELECT data FROM entries WHERE id=?', delivered.messageId),
      );
    }

    const old = existing
      ? decode<ConversationEntry>(get('SELECT data FROM entries WHERE id=?', existing))
      : undefined;
    const item: ConversationEntry = {
      id: old?.id ?? delivered?.messageId ?? randomUUID(),
      ordinal: old?.ordinal ?? ++s.ordinal,
      revision: (old?.revision ?? 0) + 1,
      turnId: tid,
      kind,
      text,
      createdAt: old?.createdAt ?? now(),
      ...(workId ? { workId } : {}),
      ...(digest ? { digest } : {}),
      ...(error ? { error } : {}),
      ...(notice ? { notice } : {}),
      ...((origin ?? old?.origin) ? { origin: origin ?? old!.origin! } : {}),
      ...(delivered ? { delivery: 'delivered' as const } : {}),
    };
    run(
      'INSERT OR REPLACE INTO entries VALUES(?,?,?,?,?)',
      item.id,
      s.snapshot.session.sessionId,
      item.ordinal,
      tid,
      JSON.stringify(item),
    );
    emit(s, 'conversation', { entries: [item], projection: projection(s) });

    return item;
  }

  /** Revises the Turn's latest `work-summary` entry with the Turn's current Work digest. */
  function reviseWorkDigest(s: StoredSession, t: StoredTurn): void {
    if (!t.work || !t.workSummaryEntryId || !hasToolActions(t.work.digest)) {
      return;
    }

    const latest = decode<ConversationEntry>(
      get('SELECT data FROM entries WHERE id=?', t.workSummaryEntryId),
    );
    entry(
      s,
      t.summary.turnId,
      'work-summary',
      latest.text,
      latest.workId,
      latest.id,
      t.work.digest,
    );
  }

  const { request, remember } = createRequestJournal({ get, run });
  const cursors = createSessionCursors(generation, options.projectId, cursorKey);
  const readQueries = createSessionReads({ get, all, run, session, turn, cursors, content });
  function refreshAttention(s: StoredSession, t: StoredTurn): void {
    const pending = get(
      "SELECT data FROM interactions WHERE session=? AND state='pending' ORDER BY ordinal LIMIT 1",
      s.snapshot.session.sessionId,
    );
    delete s.snapshot.interaction;
    if (pending) {
      s.snapshot.interaction = decode<Interaction>(pending);
    }

    const state = t.summary.state;
    s.snapshot.session.readiness =
      state === 'unknown'
        ? 'unavailable'
        : pending
          ? 'requiresAttention'
          : state === 'terminal'
            ? 'ready'
            : 'busy';
    if (state === 'terminal') {
      delete s.snapshot.activeTurn;
      delete s.snapshot.currentActivity;

      return;
    }

    if (state !== 'unknown' && state !== 'cancelling') {
      t.summary.state = pending ? 'waitingForUser' : 'active';
    }

    s.snapshot.activeTurn = {
      turnId: t.summary.turnId,
      ...(t.summary.mode ? { mode: t.summary.mode } : {}),
      ...(t.summary.providerModeId ? { providerModeId: t.summary.providerModeId } : {}),
      state: t.summary.state,
      revision: t.summary.revision,
      startedAt: t.summary.createdAt,
    };
    if (
      state === 'unknown' ||
      state === 'cancelling' ||
      pending ||
      !s.snapshot.currentActivity ||
      s.snapshot.currentActivity.kind === 'attention'
    ) {
      s.snapshot.currentActivity = {
        turnId: t.summary.turnId,
        kind:
          state === 'unknown'
            ? 'unknown'
            : state === 'cancelling'
              ? 'cancelling'
              : pending
                ? 'attention'
                : 'responding',
        label:
          state === 'unknown'
            ? 'Execution status is unknown'
            : pending
              ? 'Response required'
              : 'Working',
      };
    }
  }

  /** The native conversation the provider confirmed for the Session, by its own id. */
  function correlatedContext(s: StoredSession): string | undefined {
    const { sessionId, providerId } = s.snapshot.session;
    const native = get('SELECT native FROM sessions WHERE id=?', sessionId)?.native;
    const prefix = providerId + '\u0000';

    return typeof native === 'string' && native.startsWith(prefix)
      ? native.slice(prefix.length)
      : undefined;
  }

  function settle(
    s: StoredSession,
    t: StoredTurn,
    outcome: 'completed' | 'failed' | 'cancelled' | 'interrupted',
    error?: TurnError,
  ): void {
    if (t.summary.state === 'terminal') {
      return;
    }

    const completedAt = now();
    t.summary = terminalizeTurn(t.summary, outcome, completedAt, t.cancelRequested, error);
    if (t.summary.state === 'terminal') {
      outcome = t.summary.outcome;
    }

    // A completed writing Turn proves the agent read that writing is available again. Any other end
    // may have come before the provider took the input: the next writing Turn says it again.
    if (outcome === 'completed' && t.effectBinding) {
      delete s.toldReadOnly;
    }

    run(
      "UPDATE interactions SET state='expired' WHERE turn=? AND state IN ('pending','admitted')",
      t.summary.turnId,
    );
    const digestBefore = t.work?.digest;
    for (const row of all('SELECT * FROM work WHERE turn=?', t.summary.turnId)) {
      const w = decode<WorkSummary>(row);
      if (['queued', 'active', 'waiting'].includes(w.state)) {
        const from = w.state;
        w.state =
          outcome === 'interrupted'
            ? 'interrupted'
            : outcome === 'cancelled'
              ? 'cancelled'
              : 'failed';
        if (t.work) {
          t.work = countWorkTransition(t.work, from, w.state);
        }

        w.revision++;
        w.updatedAt = completedAt;
        run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
      }
    }

    for (const row of all('SELECT data FROM actions WHERE turn=?', t.summary.turnId)) {
      const action = decode<ToolActionSummary>(row);
      if (['queued', 'active', 'waiting'].includes(action.state)) {
        const from = action.state;
        action.state =
          outcome === 'interrupted'
            ? 'interrupted'
            : outcome === 'cancelled'
              ? 'cancelled'
              : 'failed';
        if (t.work) {
          t.work = countActionTransition(t.work, action.operation ?? 'other', from, action.state);
        }

        action.revision++;
        action.updatedAt = completedAt;
        run('UPDATE actions SET data=? WHERE id=?', JSON.stringify(action), action.actionId);
      }
    }

    // A dispatched request the model never answered may still be in the native transcript.
    settleBriefDelivery({ get, run }, s.snapshot.session.sessionId, t, completedAt);
    saveTurn(s.snapshot.session.sessionId, t);
    if (t.summary.state === 'terminal' && t.summary.outcome === 'completed') {
      endLimitStopsByTurn({ get, run }, s.snapshot.session.sessionId, t.summary);
    }

    refreshAttention(s, t);
    telemetry.terminal(s, t);
    emit(s, 'turn', { turn: t.summary, projection: projection(s) });
    if (t.work && t.work.digest !== digestBefore) {
      reviseWorkDigest(s, t);
    }

    // The reason travels with the outcome entry: the conversation is where a client shows it.
    entry(
      s,
      t.summary.turnId,
      'outcome',
      {
        text: t.summary.state === 'terminal' ? t.summary.outcome : outcome,
        complete: true,
      },
      undefined,
      undefined,
      undefined,
      error,
    );
  }

  let publicationTimer: ReturnType<typeof setTimeout> | undefined;
  let publicationAt: number | undefined;
  const telemetry = createSessionTelemetry({
    get,
    all,
    run,
    now,
    session,
    emit,
    schedulePublication,
    owner: options.runtimeId,
  });
  function schedulePublication(due: number) {
    if (publicationAt !== undefined && publicationAt <= due) {
      return;
    }

    clearTimeout(publicationTimer);
    publicationAt = due;
    publicationTimer = setTimeout(
      () => {
        publicationAt = undefined;
        committedChanges.clear();
        try {
          transaction(() => telemetry.publishDue(Date.now()));
          if (committedChanges.size) {
            port.postMessage({ changed: [...committedChanges] });
          }

          const next = telemetry.nextPublicationAt();
          if (next !== undefined) {
            schedulePublication(next);
          }
        } catch (error) {
          // Pending rows survive a failed transaction and are recovered by the
          // next owner. This Worker must not keep writing after losing its fence.
          if (!(error instanceof StoreFault && error.code === 'SESSION_STORE_BUSY')) {
            schedulePublication(Date.now() + TELEMETRY_PUBLICATION_RETRY_MS);
          }
        }
      },
      Math.max(0, due - Date.now()),
    );
    publicationTimer.unref();
  }

  const artifacts = createSessionArtifacts({ get, all, run });
  const { applyFact } = createProviderFacts({
    get,
    all,
    run,
    now,
    session,
    turn,
    settle,
    saveTurn,
    refreshAttention,
    emit,
    projection,
    body,
    tail,
    preview,
    referTo: artifacts.referTo,
    entry,
    reviseWorkDigest,
    telemetry,
  });
  const effects = createEffectReconciliation({ get, all, run, request, remember, turn, applyFact });
  const associations = createSessionAssociations({ get, all, run });
  const catalogue = createSessionCatalogue({
    get,
    all,
    run,
    projectId: options.projectId,
    associations,
  });
  const management = createSessionManagement({
    get,
    all,
    run,
    request,
    remember,
    now,
    session,
    emit,
    projection,
    changed: (sessionId) => transactionChanges.add(sessionId),
  });
  // Only active records are reconciled; settled conversation/content is not read at boot.
  transaction(() => {
    endLimitStopsOfStoredTurns({ get, all, run }, now());
    for (const row of all("SELECT session,data FROM turns WHERE state!='terminal'")) {
      const t = decode<StoredTurn>(row),
        s = session(String(row.session));
      const context = get(
        'SELECT dispatched,confirmed FROM provider_contexts WHERE session=?',
        String(row.session),
      );
      // The durable dispatch barrier precedes native input. A dead owner that never
      // crossed it cannot later send this Turn; recovery never replays that input.
      const undispatched = context && Number(context.dispatched) === 0;
      if (s.snapshot.session.providerId === 'mock' || (undispatched && !t.effectBinding)) {
        settle(s, t, 'interrupted', {
          code: RUNTIME_STOPPED,
          message: undispatched
            ? 'Runtime stopped before native dispatch.'
            : 'Interrupted by Runtime restart.',
        });
      } else {
        run(
          "UPDATE interactions SET state='expired' WHERE turn=? AND state IN ('pending','admitted')",
          t.summary.turnId,
        );
        // A Turn already unknown before this restart was settled then; settling it again would
        // only publish an unchanged telemetry revision on every restart.
        const settledBefore = t.summary.state === 'unknown';
        t.summary.state = 'unknown';
        // What the driver recorded about the end of the process outlives this restart.
        const stop = t.summary.error?.stop;
        t.summary.error = {
          code: 'OPERATION_UNKNOWN',
          ...(stop ? { stop } : {}),
          message: t.effectBinding
            ? 'Agent execution requires verified Engine settlement.'
            : context
              ? Number(context.confirmed) === 1
                ? 'Native context is confirmed; execution and process settlement require reconciliation.'
                : 'Native dispatch may have occurred without confirmed context.'
              : 'Provider execution evidence is unavailable.',
        };
        refreshAttention(s, t);
        saveTurn(String(row.session), t);
        // Nothing more is awaited from the dead owner: what it never reported is missing.
        if (!settledBefore) {
          telemetry.terminal(s, t);
        }

        emit(s, 'turn', { turn: t.summary, projection: projection(s) });
      }
    }
  });
  const pendingPublication = telemetry.nextPublicationAt();
  if (pendingPublication !== undefined) {
    schedulePublication(pendingPublication);
  }

  function execute(c: StoreCommand): unknown {
    if (c.op === 'telemetry') {
      return telemetry.read(session(c.sessionId), c.expectedScope);
    }

    if (c.op === 'telemetry-source') {
      return {
        providerId: session(c.sessionId).snapshot.session.providerId,
        nativeScope: get('SELECT scope FROM provider_contexts WHERE session=?', c.sessionId)?.scope,
        observationFence: telemetry.observationBinding(session(c.sessionId)),
      };
    }

    if (c.op === 'telemetry-migrate') {
      return transaction(() => telemetry.migrate());
    }

    if (c.op === 'provider-limits-plan') {
      return telemetry.limitsRefreshPlan(c.providerId, c.account, c.watched);
    }

    if (c.op === 'provider-limits-read') {
      return c.accounts.map(({ providerId, account }) =>
        account === undefined ? undefined : telemetry.storedAccountLimits(providerId, account),
      );
    }

    if (c.op === 'provider-limits-observe') {
      return transaction(() =>
        telemetry.accountObservations(
          c.providerId,
          c.account,
          c.measurements,
          c.observedAt,
          c.endedLimitStops,
        ),
      );
    }

    if (c.op === 'provider-limits-allow') {
      return transaction(() =>
        telemetry.accountLimitAllowed(c.providerId, c.account, c.at, c.until),
      );
    }

    if (c.op === 'provider-limits-withdraw') {
      return transaction(() => telemetry.withdrawLimitPermission(c.providerId, c.at));
    }

    if (c.op === 'provider-limits-failed') {
      return transaction(() => telemetry.accountRefreshFailed(c.providerId, c.account));
    }

    if (c.op === 'telemetry-expiry-deadline') {
      return telemetry.expiryDeadline(session(c.sessionId));
    }

    if (c.op === 'telemetry-expire') {
      return transaction(() => telemetry.expire(session(c.sessionId)));
    }

    if (c.op === 'telemetry-refresh-state') {
      return transaction(() =>
        telemetry.refreshState(
          session(c.sessionId),
          c.state,
          c.groups,
          c.failed,
          c.expectedGeneration,
        ),
      );
    }

    if (c.op === 'telemetry-retire-observations') {
      return transaction(() => {
        const scope = get(
          'SELECT scope FROM provider_contexts WHERE session=?',
          c.sessionId,
        )?.scope;
        if (!scope || scope !== c.nativeScope || scope === c.observedScope) {
          fail('PROVIDER_UNAVAILABLE', 'Provider account binding changed.');
        }

        return telemetry.retireObservations(
          session(c.sessionId),
          c.observedScope,
          c.observedGeneration,
          c.expectedFence,
        );
      });
    }

    if (c.op === 'telemetry-observation-fence') {
      return transaction(() => {
        const scope = get(
          'SELECT scope FROM provider_contexts WHERE session=?',
          c.sessionId,
        )?.scope;
        if (scope && scope !== c.scope) {
          fail('PROVIDER_UNAVAILABLE', 'Provider account binding changed.');
        }

        return telemetry.observationFence(session(c.sessionId), c.scope, c.generation);
      });
    }

    if (c.op === 'telemetry-refresh-replay') {
      session(c.sessionId);
      const existing = get(
        'SELECT hash,data FROM telemetry_refresh_requests WHERE session=? AND actor=? AND id=? AND at>?',
        c.sessionId,
        c.actor,
        c.input.requestId,
        Date.now() - 86400000,
      );
      if (existing && existing.hash !== JSON.stringify([...c.input.groups].sort())) {
        fail('IDEMPOTENCY_CONFLICT', 'Refresh request changed its payload.');
      }

      return existing ? JSON.parse(String(existing.data)) : undefined;
    }

    if (c.op === 'telemetry-refresh-admit') {
      return transaction(() => {
        const s = session(c.sessionId);
        const existing = get(
          'SELECT hash,data FROM telemetry_refresh_requests WHERE session=? AND actor=? AND id=? AND at>?',
          c.sessionId,
          c.actor,
          c.input.requestId,
          Date.now() - 86400000,
        );
        const hash = JSON.stringify([...c.input.groups].sort());
        if (existing) {
          if (existing.hash !== hash) {
            fail('IDEMPOTENCY_CONFLICT', 'Refresh request changed its payload.');
          }

          return {
            fresh: false,
            receipt: JSON.parse(String(existing.data)) as RefreshTelemetryReceipt,
          };
        }

        const { accountScope, credentialGeneration } = c.binding;
        const nativeScope = get(
          'SELECT scope FROM provider_contexts WHERE session=?',
          c.sessionId,
        )?.scope;
        if (nativeScope && nativeScope !== accountScope) {
          fail('PROVIDER_UNAVAILABLE', 'Session provider account binding changed.');
        }

        telemetry.observationFence(s, accountScope, credentialGeneration);
        telemetry.refreshState(s, 'queued', c.input.groups);
        const receipt = {
          requestId: c.input.requestId,
          acceptedGroups: c.input.groups,
          state: 'queued',
          telemetryRevision: telemetry.read(s).revision,
        };
        run(
          'INSERT OR REPLACE INTO telemetry_refresh_requests VALUES(?,?,?,?,?,?)',
          c.sessionId,
          c.actor,
          c.input.requestId,
          hash,
          Date.now(),
          JSON.stringify(receipt),
        );
        run('DELETE FROM telemetry_refresh_requests WHERE at<?', Date.now() - 86400000);

        return { fresh: true, receipt };
      });
    }

    if (
      c.op === 'rename' ||
      c.op === 'select-mode' ||
      c.op === 'archive' ||
      c.op === 'unarchive' ||
      c.op === 'delete'
    ) {
      return transaction(() => management.execute(c));
    }

    if (c.op === 'announce') {
      return transaction(() => {
        const s = session(c.sessionId);
        if (c.taskChangeOpen) {
          s.taskChangeOpen = true;
        } else {
          delete s.taskChangeOpen;
        }

        emit(s, 'session', { projection: projection(s) });

        return null;
      });
    }

    if (c.op === 'task-change-sessions') {
      return catalogue.taskChangeSessions();
    }

    if (c.op === 'checkout-turns') {
      return all(UNSETTLED_CHECKOUT_TURNS_SQL, c.root).map((row) => String(row.session));
    }

    if (c.op === 'effect-candidates') {
      return effects.candidates(c);
    }

    if (c.op === 'reconcile-effect') {
      return transaction(() => effects.reconcile(c));
    }

    if (c.op === 'close') {
      transaction(() =>
        run("UPDATE owner SET runtime='',pid=0 WHERE id=1 AND runtime=?", options.runtimeId),
      );
      clearTimeout(publicationTimer);
      db.close();

      return null;
    }

    if (c.op === 'replay') {
      return request(c.actor, c.command, c.scope, c.requestId, c.input);
    }

    if (c.op === 'identity') {
      return catalogue.identity(c.sessionId);
    }

    if (c.op === 'workspace-identity') {
      const s = session(c.sessionId);

      return s.nativeWorkspaceIdentity
        ? { nativeWorkspaceIdentity: s.nativeWorkspaceIdentity }
        : {};
    }

    if (c.op === 'identities') {
      return catalogue.identities(c.sessionIds);
    }

    if (c.op === 'list') {
      if (c.cursor !== undefined && c.after !== undefined) {
        fail(
          'SESSION_INPUT_INVALID',
          'A list request continues after a cursor or a row, not both.',
        );
      }

      const order = c.order ?? 'created';

      return catalogue.list(
        c.filter,
        order,
        c.cursor !== undefined ? cursors.listBoundary(c.cursor, c.filter, order) : c.after,
        c.scanBudget,
      );
    }

    if (c.op === 'list-cursor') {
      const order = c.order ?? 'created';
      if (
        !Number.isSafeInteger(c.after.createdSeq) ||
        c.after.createdSeq < 1 ||
        (order === 'activity' && (typeof c.after.activityAt !== 'string' || !c.after.activityAt))
      ) {
        fail('SESSION_INPUT_INVALID', 'Invalid Session list cursor position.');
      }

      return cursors.listCursor(c.filter, order, c.after);
    }

    if (c.op === 'summaries') {
      return catalogue.summaries(c.sessionIds);
    }

    if (c.op === 'association') {
      session(c.sessionId);

      return associations.read(c.sessionId);
    }

    if (c.op === 'publish-artifact') {
      return transaction(() => {
        const s = session(c.sessionId),
          t = turn(c.turnId, c.sessionId);
        if (
          t.invocationId !== c.invocationId ||
          t.summary.state === 'terminal' ||
          t.summary.state === 'unknown'
        ) {
          fail('TURN_CONFLICT', 'The Turn that publishes this artifact has ended.');
        }

        const model = t.reportedModel ?? c.modelId;

        const { artifact, changed } = artifacts.publish(
          {
            sessionId: c.sessionId,
            turnId: c.turnId,
            provider: s.snapshot.session.providerId,
            ...(model !== undefined ? { model } : {}),
          },
          c.publication,
          c.content,
          Date.now(),
        );
        if (changed) {
          emit(s, 'artifacts', { artifactId: artifact.artifactId });
        }

        return artifact;
      });
    }

    if (c.op === 'artifacts') {
      session(c.sessionId);

      return artifacts.list(c.sessionId, c.reader);
    }

    if (c.op === 'artifact') {
      session(c.sessionId);

      return artifacts.read(c.sessionId, c.reader, c.artifactId, c.version);
    }

    if (c.op === 'artifact-digests') {
      return artifacts.digests();
    }

    if (c.op === 'has-session') {
      return !!get('SELECT id FROM sessions WHERE id=?', c.sessionId);
    }

    if (c.op === 'has-entry') {
      return !!get('SELECT id FROM entries WHERE id=? AND session=?', c.entryId, c.sessionId);
    }

    if (c.op === 'has-turn') {
      return !!get('SELECT id FROM turns WHERE id=? AND session=?', c.turnId, c.sessionId);
    }

    if (c.op === 'turn-ending') {
      if (!get('SELECT id FROM sessions WHERE id=?', c.sessionId)) {
        return { session: false };
      }

      const row = get('SELECT data FROM turns WHERE id=? AND session=?', c.turnId, c.sessionId);
      const stored = row ? decode<StoredTurn>(row) : undefined;
      const summary = stored?.summary;
      const reported = stored?.reportedModel ? { reportedModel: stored.reportedModel } : {};

      return summary?.state === 'terminal'
        ? {
            session: true,
            ...reported,
            ending: {
              outcome: summary.outcome,
              ...(summary.error ? { error: summary.error } : {}),
              ...(stored!.cancelRequested ? { stopRequested: true } : {}),
              ...(stored!.neverDispatched ? { neverDispatched: true } : {}),
            },
          }
        : { session: true, ...reported };
    }

    if (c.op === 'limit-stops') {
      return recordedLimitStops({ all }, c);
    }

    if (c.op === 'brief-deliveries') {
      session(c.sessionId);

      return readBriefDeliveries({ get, all }, c.sessionId);
    }

    if (c.op === 'undelivered-answers') {
      // An answer is recorded on its question's Work when accepted; the Work completes only once
      // the provider took it (`response-delivered`).
      return all(
        'SELECT data FROM work WHERE session=? AND turn=? ORDER BY ordinal',
        c.sessionId,
        c.turnId,
      )
        .map((row) => decode<WorkSummary>(row))
        .flatMap((work) =>
          work.question && work.state !== 'completed'
            ? [work.question, ...(work.additionalQuestions ?? [])]
            : [],
        );
    }

    if (c.op === 'associate-tasks') {
      return transaction(() => {
        session(c.sessionId);

        return associations.associateTasks(c.sessionId, c.specId, c.taskIds, c.origin, Date.now());
      });
    }

    if (c.op === 'create') {
      return transaction(() => {
        // One project-scoped key for both create routes, fingerprinted over input and association.
        const fingerprint = createFingerprint(c.input, c.association);
        const cached = request(
          c.actor,
          'create',
          options.projectId,
          c.input.requestId,
          fingerprint,
        );
        if (cached) {
          return cached;
        }

        if (c.sessionId !== undefined && !UUID_PATTERN.test(c.sessionId)) {
          fail('SESSION_INPUT_INVALID', 'A preassigned Session id must be a UUID.');
        }

        // The trusted host's chosen id names one Session: created once, whoever repeats the create.
        if (c.sessionId !== undefined && get('SELECT id FROM sessions WHERE id=?', c.sessionId)) {
          return { sessionId: c.sessionId };
        }

        const id = c.sessionId ?? randomUUID(),
          date = now();
        const createdSeq =
          Number(get('SELECT value FROM meta WHERE key=?', CREATED_SEQ_KEY)?.value ?? 0) + 1;
        run('INSERT OR REPLACE INTO meta VALUES(?,?)', CREATED_SEQ_KEY, String(createdSeq));
        const s: StoredSession = {
          ordinal: 0,
          snapshot: {
            revision: 0,
            eventSeq: 0,
            entries: [],
            history: { hasOlder: false },
            session: {
              sessionId: id,
              projectId: options.projectId,
              providerId: c.input.providerId,
              mode: c.input.mode,
              ...(c.input.providerModeId ? { providerModeId: c.input.providerModeId } : {}),
              initialMode: c.input.mode,
              ...(c.input.providerModeId ? { initialProviderModeId: c.input.providerModeId } : {}),
              ...(c.input.modelId ? { modelId: c.input.modelId } : {}),
              ...(c.input.effort ? { effort: c.input.effort } : {}),
              ...(c.input.title ? { title: c.input.title } : {}),
              readiness: 'ready',
              capabilities: {
                view: true,
                manage: true,
                start: true,
                cancel: false,
                questions: true,
                permissions: true,
              },
              createdAt: date,
              updatedAt: date,
            },
          },
        };
        run(
          'INSERT INTO sessions(id,project,seq,ordinal,data,native,created_seq,archived_at,readiness,updated_at,provider,activity_at) VALUES(?,?,?,?,?,NULL,?,NULL,?,?,?,?)',
          id,
          options.projectId,
          0,
          0,
          JSON.stringify(s),
          createdSeq,
          s.snapshot.session.readiness,
          date,
          s.snapshot.session.providerId,
          date,
        );
        if (c.association) {
          associations.write(id, createdSeq, date, c.actor, c.association, Date.now());
        }

        telemetry.create(s);
        const result = { sessionId: id };
        remember(c.actor, 'create', options.projectId, c.input.requestId, fingerprint, result);

        return result;
      });
    }

    if (c.op === 'start') {
      return transaction(() => {
        const cached = request(c.actor, 'start', c.sessionId, c.input.requestId, c.input) as
          { turnId: string } | undefined;
        if (cached) {
          return { ...cached, fresh: false };
        }

        const s = session(c.sessionId),
          active = get("SELECT id FROM turns WHERE session=? AND state!='terminal'", c.sessionId);
        management.assertWritable(s);
        if (active) {
          throw new StoreFault('TURN_CONFLICT', 'Session already has a nonterminal Turn.', {
            turnId: String(active.id),
          });
        }

        const turnMode = c.effectiveMode ?? c.input.mode ?? s.snapshot.session.mode;
        const turnProviderModeId =
          c.effectiveMode !== undefined
            ? c.effectiveProviderModeId
            : (c.input.providerModeId ?? s.snapshot.session.providerModeId);
        const writing = isWritingSessionMode(turnMode);
        if (
          writing &&
          (!c.nativeWorkspace ||
            !c.nativeWorkspaceIdentity ||
            !c.effectBinding ||
            !/^[0-9a-f]{64}$/.test(c.effectBinding))
        ) {
          fail(
            'SESSION_INPUT_INVALID',
            'Writable execution requires a verified workspace and effect binding.',
          );
        }

        if (!writing && c.effectBinding) {
          fail('SESSION_INPUT_INVALID', 'Read-only execution cannot carry a write claim binding.');
        }

        if (
          c.ids !== undefined &&
          (!UUID_PATTERN.test(c.ids.turnId) ||
            !UUID_PATTERN.test(c.ids.invocationId) ||
            get('SELECT id FROM turns WHERE id=?', c.ids.turnId))
        ) {
          fail('SESSION_INPUT_INVALID', 'Preassigned Turn ids must be new UUIDs.');
        }

        const tid = c.ids?.turnId ?? randomUUID(),
          invocationId = c.ids?.invocationId ?? randomUUID(),
          date = now();
        let providerContext:
          { nativeSessionId: string; resume: boolean; scope: string } | undefined;
        if (c.nativeWorkspace !== undefined) {
          if (
            !isAbsolute(c.nativeWorkspace) ||
            c.nativeWorkspace.includes('\0') ||
            Buffer.byteLength(c.nativeWorkspace) > 8192 ||
            !c.nativeScope ||
            Buffer.byteLength(c.nativeScope) > 256
          ) {
            fail('SESSION_INPUT_INVALID', 'A verified native workspace is required.');
          }

          const previous = get('SELECT * FROM provider_contexts WHERE session=?', c.sessionId);
          if (
            c.nativeWorkspaceIdentity !== undefined &&
            !/^[0-9a-f]{64}$/.test(c.nativeWorkspaceIdentity)
          ) {
            fail('SESSION_INPUT_INVALID', 'Workspace incarnation identity is invalid.');
          }

          if (
            (previous || s.nativeWorkspaceIdentity) &&
            s.nativeWorkspaceIdentity !== c.nativeWorkspaceIdentity
          ) {
            fail(
              'SESSION_RECOVERY_REQUIRED',
              'Native workspace incarnation binding is missing or changed.',
            );
          }

          if (!previous && get('SELECT native FROM sessions WHERE id=?', c.sessionId)?.native) {
            fail(
              'SESSION_RECOVERY_REQUIRED',
              'Confirmed native context evidence is missing; replacement is forbidden.',
            );
          }

          if (c.nativeWorkspaceIdentity) {
            s.nativeWorkspaceIdentity = c.nativeWorkspaceIdentity;
          }

          if (previous && previous.workspace !== c.nativeWorkspace) {
            fail('SESSION_RECOVERY_REQUIRED', 'Native context belongs to another workspace.');
          }

          if (previous && previous.scope !== c.nativeScope) {
            fail(
              'SESSION_RECOVERY_REQUIRED',
              'Native context belongs to another provider account.',
            );
          }

          // A dispatch Claude never confirmed (it stopped before naming its context) belongs to a
          // Turn that has settled: no nonterminal Turn is left (checked above), so no process of it
          // runs on. Nothing of that native context was confirmed, so there is nothing to resume:
          // the next Turn starts a new native context under a new reservation (the old one may
          // exist natively and is never reused). A dispatch still unsettled stays TURN_CONFLICT.
          const reservation = previous?.confirmed ? String(previous.native) : randomUUID();
          let nativeSessionId = reservation;
          if (previous?.confirmed) {
            const correlated = correlatedContext(s);
            if (correlated === undefined) {
              fail('SESSION_RECOVERY_REQUIRED', 'Confirmed provider context is unavailable.');
            }

            nativeSessionId = correlated;
          }

          providerContext = {
            nativeSessionId,
            resume: !!previous?.confirmed,
            scope: c.nativeScope,
          };
          run(
            'INSERT OR REPLACE INTO provider_contexts VALUES(?,?,?,?,?,?)',
            c.sessionId,
            reservation,
            c.nativeWorkspace,
            previous?.confirmed ? 1 : 0,
            0,
            c.nativeScope,
          );
        }

        if (c.briefDelivery) {
          // Checked after the native context is admitted: composed against what this Turn resumes.
          admitBriefDelivery({ get, all }, c.sessionId, c.briefDelivery);
        }

        const t: StoredTurn = {
          ...(c.briefDelivery
            ? {
                briefDelivery: {
                  sections: c.briefDelivery.sections.map(({ section, sha256 }) => ({
                    section,
                    sha256,
                  })),
                },
              }
            : {}),
          ...(c.nativeContextMode ? { nativeContextMode: c.nativeContextMode } : {}),
          invocationId,
          ...(c.effectBinding ? { effectBinding: c.effectBinding } : {}),
          cancelRequested: false,
          ...(c.execution ? { execution: c.execution } : {}),
          ...(c.readOnlyFallback ? { readOnlyFallback: true } : {}),
          work: emptyWorkAggregate(),
          summary: {
            turnId: tid,
            mode: turnMode,
            ...(turnProviderModeId ? { providerModeId: turnProviderModeId } : {}),
            revision: 1,
            state: 'active',
            createdAt: date,
            updatedAt: date,
            userMessage: preview(body(c.sessionId, c.input.message)),
          },
        };
        run('INSERT INTO turns VALUES(?,?,?,?)', tid, c.sessionId, 'active', JSON.stringify(t));
        telemetry.start(s, t);
        refreshAttention(s, t);
        entry(
          s,
          tid,
          'request',
          t.summary.userMessage,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          c.origin,
        );
        for (const message of c.ownerMessages ?? []) {
          entry(
            s,
            tid,
            'request',
            preview(body(c.sessionId, message.text)),
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            message.origin,
            { messageId: message.messageId },
          );
        }

        emit(s, 'turn', { turn: t.summary, projection: projection(s) });
        const result = {
          turnId: tid,
          invocationId,
          ...(providerContext ? { providerContext } : {}),
          ...(writing && providerContext && s.toldReadOnly === providerContext.nativeSessionId
            ? { writingRestored: true as const }
            : {}),
        };
        remember(c.actor, 'start', c.sessionId, c.input.requestId, c.input, result);

        return { ...result, fresh: true };
      });
    }

    if (c.op === 'fact') {
      return transaction(() => applyFact(c));
    }

    if (c.op === 'dispatch-intent') {
      return transaction(() => {
        const t = turn(c.turnId, c.sessionId);
        if (
          t.invocationId !== c.invocationId ||
          t.summary.state !== 'active' ||
          t.cancelRequested
        ) {
          fail('SESSION_RECOVERY_REQUIRED', 'Invocation cannot dispatch.');
        }

        const context = get('SELECT * FROM provider_contexts WHERE session=?', c.sessionId);
        if (!context) {
          fail('SESSION_RECOVERY_REQUIRED', 'Native context is missing.');
        }

        if (t.nativeContextMode === 'provider-assigned' && !context.confirmed) {
          fail('SESSION_RECOVERY_REQUIRED', 'Provider-assigned context has not been bound.');
        }

        if (context.dispatched) {
          fail('SESSION_RECOVERY_REQUIRED', 'Invocation has already dispatched.');
        }

        run('UPDATE provider_contexts SET dispatched=1 WHERE session=?', c.sessionId);
        // The input is about to be sent: from here on the conversation may hold its note. Only a
        // completed writing Turn takes that back (`settle`).
        if (t.readOnlyFallback) {
          const s = session(c.sessionId);
          // A provider-assigned conversation is correlated by now; a reserved one is its own id.
          s.toldReadOnly = correlatedContext(s) ?? String(context.native);
          saveSession(s);
        }

        return true;
      });
    }

    if (c.op === 'process-identity') {
      return transaction(() => {
        const t = turn(c.turnId, c.sessionId);
        const identity = parseProcessIdentity(c.identity);
        const context = get(
          'SELECT dispatched FROM provider_contexts WHERE session=?',
          c.sessionId,
        );
        // Evidence precedes the dispatch barrier, once per invocation: a dispatched Turn without it
        // stays unknown rather than gaining evidence of a process recorded afterwards.
        if (
          !identity ||
          t.invocationId !== c.invocationId ||
          t.summary.state === 'terminal' ||
          t.summary.state === 'unknown' ||
          t.nativeProcess ||
          !context ||
          Number(context.dispatched) !== 0
        ) {
          fail('SESSION_RECOVERY_REQUIRED', 'Native process evidence cannot be recorded.');
        }

        t.nativeProcess = identity;
        saveTurn(c.sessionId, t);

        return true;
      });
    }

    if (c.op === 'cancel') {
      return transaction(() => {
        const input = { requestId: c.requestId };
        const scope = c.sessionId + ':' + c.turnId;
        const cached = request(c.actor, 'cancel', scope, c.requestId, input);
        if (cached) {
          return cached;
        }

        const s = session(c.sessionId),
          t = turn(c.turnId, c.sessionId);
        if (t.summary.state !== 'terminal') {
          if (t.summary.state === 'unknown') {
            fail(
              'SESSION_RECOVERY_REQUIRED',
              'Unknown execution requires recovery before cancellation.',
            );
          }

          t.cancelRequested = true;
          t.summary.state = 'cancelling';
          t.summary.revision++;
          refreshAttention(s, t);
          saveTurn(c.sessionId, t);
          emit(s, 'turn', { turn: t.summary, projection: projection(s) });
        }

        const result = { turnId: c.turnId };
        remember(c.actor, 'cancel', scope, c.requestId, input, result);

        return result;
      });
    }

    if (c.op === 'respond') {
      return transaction(() => {
        const scope = c.sessionId + ':' + c.interactionId;
        const cached = request(c.actor, 'respond', scope, c.input.requestId, c.input);
        if (cached) {
          return { ...cached, fresh: false };
        }

        const s = session(c.sessionId),
          i = s.snapshot.interaction;
        management.assertWritable(s);
        if (i?.interactionId !== c.interactionId) {
          fail('INTERACTION_EXPIRED', 'Interaction is no longer answerable.');
        }

        if (i.kind !== c.input.kind) {
          fail('INTERACTION_RESPONSE_INVALID', 'Wrong interaction response type.');
        }

        if (i.kind === 'question' && c.input.kind === 'question') {
          const error = questionAnswerError(i, c.input);
          if (error) {
            fail('INTERACTION_RESPONSE_INVALID', error);
          }
        }

        const t = turn(i.turnId, c.sessionId);
        if (
          t.summary.state === 'terminal' ||
          t.summary.state === 'unknown' ||
          t.summary.state === 'cancelling'
        ) {
          fail('INTERACTION_EXPIRED', 'Interaction operation has ended.');
        }

        // Removing attention acknowledges command admission, not native delivery.
        // Keep the Work waiting until the same live invocation confirms its write.
        run("UPDATE interactions SET state='admitted' WHERE id=?", c.interactionId);
        const w = decode<WorkSummary>(get('SELECT data FROM work WHERE id=?', i.workId));
        if (t.work) {
          t.work = countWorkTransition(t.work, w.state, 'waiting');
        }

        w.state = 'waiting';
        if (c.input.kind === 'permission') {
          w.decision = c.input.decision === 'allow' ? 'allowed' : 'denied';
        } else if (i.kind === 'question') {
          const { answer, additionalAnswers } = c.input;
          w.question = answeredQuestion(i, answer);
          if (i.additionalQuestions) {
            w.additionalQuestions = i.additionalQuestions.map((item, index) =>
              answeredQuestion(item, additionalAnswers![index]!),
            );
          }
        }

        w.revision++;
        w.updatedAt = now();
        run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
        t.summary.revision++;
        refreshAttention(s, t);
        saveTurn(c.sessionId, t);
        emit(s, 'interaction', { projection: projection(s) });
        const result = { turnId: i.turnId, interactionId: i.interactionId };
        remember(c.actor, 'respond', scope, c.input.requestId, c.input, result);

        return {
          ...result,
          fresh: true,
          nativeKey: String(get('SELECT native FROM work WHERE id=?', i.workId)!.native),
        };
      });
    }

    if (c.op === 'response-delivered') {
      return transaction(() => {
        const t = turn(c.turnId, c.sessionId);
        if (
          t.invocationId !== c.invocationId ||
          t.summary.state === 'unknown' ||
          t.summary.state === 'terminal'
        ) {
          return false;
        }

        if (c.nativeKeys.length > 32) {
          fail('SESSION_INPUT_INVALID', 'Too many delivered answers.');
        }

        const s = session(c.sessionId);
        let delivered = false;
        for (const nativeKey of c.nativeKeys) {
          const row = get(
            "SELECT i.data FROM interactions i JOIN work w ON w.id=json_extract(i.data,'$.workId') WHERE i.session=? AND i.turn=? AND i.state='admitted' AND w.native=?",
            c.sessionId,
            c.turnId,
            nativeKey,
          );
          if (!row) {
            continue;
          }

          const interaction = decode<Interaction>(row);
          const work = decode<WorkSummary>(
            get('SELECT data FROM work WHERE id=?', interaction.workId),
          );
          run("UPDATE interactions SET state='answered' WHERE id=?", interaction.interactionId);
          delivered = true;
          if (t.work) {
            t.work = countWorkTransition(t.work, work.state, 'completed');
          }

          work.state = 'completed';
          work.revision++;
          work.updatedAt = now();
          run('UPDATE work SET data=? WHERE id=?', JSON.stringify(work), work.workId);
          emit(s, 'work', { turnId: c.turnId, items: [work] });
        }

        if (delivered) {
          saveTurn(c.sessionId, t);
        }

        return true;
      });
    }

    return readQueries.execute(c);
  }

  port.on('message', (message: WorkerRequest) => {
    committedChanges.clear();
    readRows = 0;
    contentBytes = 0;
    try {
      const result = execute(message.command);
      port.postMessage({
        id: message.id,
        result,
        changed: [...committedChanges],
        metrics: { rows: readRows, contentBytes },
      });
      if (message.command.op === 'close') {
        port.close();
      }
    } catch (error) {
      const e =
        error instanceof StoreFault
          ? error
          : new StoreFault('SESSION_STORE_UNAVAILABLE', 'Session storage operation failed.');
      port.postMessage({
        id: message.id,
        error: { code: e.code, message: e.message, details: e.details },
      });
    }
  });
  port.postMessage({ id: 0, result: 'ready' });
}

if (!isMainThread && (workerData as { kind?: string })?.kind === 'session-store') {
  void runSessionWorker().catch((error) => {
    const e =
      error instanceof StoreFault
        ? error
        : new StoreFault('SESSION_STORE_UNAVAILABLE', 'Session store could not start.');
    parentPort?.postMessage({ id: 0, error: { code: e.code, message: e.message } });
    parentPort?.close();
  });
}
