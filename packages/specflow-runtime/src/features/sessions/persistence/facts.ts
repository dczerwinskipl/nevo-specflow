import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import type {
  ContentRef,
  TextPreview,
  ConversationEntry,
  WorkSummary,
  Interaction,
  ToolActionSummary,
  SessionChange,
  LiveProjection,
  WorkDigest,
  TurnError,
} from '@nevo/specflow-contracts/sessions';
import { ARTIFACT_ADDRESS_MAX_LENGTH } from '@nevo/specflow-contracts/sessions';
import type { StoredSession, StoredTurn, StoreCommand, DriverFact } from './protocol';
import type { StoreDatabase } from './database';
import { transitionWork } from '../lifecycle/reducer';
import {
  countActionOpened,
  countActionTransition,
  countNotice,
  countWorkOpened,
  countWorkTransition,
  hasToolActions,
} from '../lifecycle/work-aggregate';
import { decode, fail, stable, prefix } from './encoding';
import { confirmBriefDelivery, confirmsDelivery, forgetBriefDeliveries } from './brief-deliveries';
import type { createSessionTelemetry } from './telemetry';

interface FactDependencies extends Pick<StoreDatabase, 'get' | 'all' | 'run'> {
  telemetry: ReturnType<typeof createSessionTelemetry>;
  now(this: void): string;
  session(this: void, id: string): StoredSession;
  turn(this: void, id: string, sessionId: string): StoredTurn;
  settle(
    this: void,
    session: StoredSession,
    turn: StoredTurn,
    outcome: 'completed' | 'failed' | 'cancelled' | 'interrupted',
    error?: TurnError,
  ): void;
  saveTurn(this: void, sessionId: string, turn: StoredTurn): void;
  refreshAttention(this: void, session: StoredSession, turn: StoredTurn): void;
  emit(this: void, session: StoredSession, kind: SessionChange['kind'], changes: unknown): void;
  projection(this: void, session: StoredSession): LiveProjection;
  body(this: void, sessionId: string, text: string, existing?: string): ContentRef;
  tail(this: void, contentId: string, length: number): string;
  preview(this: void, ref: ContentRef): TextPreview;
  /** Records the artifacts an answer shows and returns the new ones (`artifacts.ts`). */
  referTo(this: void, sessionId: string, text: string): string[];
  entry(
    this: void,
    session: StoredSession,
    turnId: string,
    kind: ConversationEntry['kind'],
    text: TextPreview,
    workId?: string,
    existing?: string,
    digest?: WorkDigest,
    error?: ConversationEntry['error'],
    notice?: ConversationEntry['notice'],
    origin?: ConversationEntry['origin'],
    delivered?: { readonly messageId: string },
  ): ConversationEntry;
  reviseWorkDigest(this: void, session: StoredSession, turn: StoredTurn): void;
}
/** Fact normalization mutates the caller's transaction; it never owns a connection or commit. */
export function createProviderFacts({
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
  referTo,
  entry,
  reviseWorkDigest,
  telemetry,
}: FactDependencies) {
  /**
   * While the current activity is this tool Work, it names the Work's newest action still running
   * (its title, operation and subject), so a client says it in its own words; once none runs, only
   * the Work itself (its title), never an action that has closed.
   */
  function nameRunningAction(s: ReturnType<typeof session>, w: WorkSummary): void {
    const activity = s.snapshot.currentActivity;
    if (activity?.workId !== w.workId || activity.kind !== 'tool') {
      return;
    }

    const live = get(
      "SELECT data FROM actions WHERE work=? AND json_extract(data,'$.state') IN ('queued','active','waiting') ORDER BY ordinal DESC LIMIT 1",
      w.workId,
    );
    const running = live ? decode<ToolActionSummary>(live) : undefined;
    s.snapshot.currentActivity = {
      turnId: activity.turnId,
      workId: activity.workId,
      kind: activity.kind,
      ...(running?.operation ? { operation: running.operation } : {}),
      ...(running?.subject ? { subject: running.subject } : {}),
      label: prefix(Buffer.from(running?.title.text ?? w.title.text, 'utf8'), 1024),
    };
  }

  function applyFact(c: Extract<StoreCommand, { op: 'fact' }>, effectVerified = false): boolean {
    const s = session(c.sessionId),
      t = turn(c.turnId, c.sessionId);
    if (t.summary.state === 'terminal' || t.invocationId !== c.invocationId) {
      return false;
    }

    const hash = createHash('sha256').update(stable(c.fact)).digest('hex');
    const old = get(
      'SELECT hash FROM facts WHERE invocation=? AND seq=?',
      c.invocationId,
      c.driverSeq,
    );
    if (old) {
      if (old.hash !== hash) {
        fail('SESSION_INPUT_INVALID', 'Driver sequence changed its payload.');
      }

      return false;
    }

    const latest = get(
      'SELECT seq FROM facts WHERE invocation=? ORDER BY seq DESC LIMIT 1',
      c.invocationId,
    );
    if (c.driverSeq !== Number(latest?.seq ?? 0) + 1) {
      fail('SESSION_INPUT_INVALID', 'Driver sequence is out of order.');
    }

    run('INSERT INTO facts VALUES(?,?,?)', c.invocationId, c.driverSeq, hash);
    const f: DriverFact = c.fact;
    if (f.kind === 'context-compacted') {
      forgetBriefDeliveries({ run }, c.sessionId, t);
    } else if (confirmsDelivery(f)) {
      // The model answered the Turn's request: its brief sections are in the native conversation.
      confirmBriefDelivery({ get, all, run }, c.sessionId, t, now());
    }

    if (f.kind === 'outcome') {
      if (t.effectBinding && !effectVerified) {
        fail(
          'SESSION_RECOVERY_REQUIRED',
          'Writable execution requires verified Engine settlement.',
        );
      }

      if (f.limitId !== undefined) {
        t.limitId = f.limitId;
      }

      settle(s, t, f.outcome, f.error);

      return true;
    }

    if (f.kind === 'owner-message') {
      // The owner's own words, at the point of the Turn where the provider delivered them; the
      // entry is the message's id, so its delivery is provable from the store after a restart.
      entry(
        s,
        c.turnId,
        'request',
        preview(body(c.sessionId, f.text)),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { messageId: f.key },
      );
    }

    if (f.kind === 'lost') {
      t.summary.state = 'unknown';
      // A later report of the same loss does not know more about the process than the driver did.
      const stop = f.stop ?? t.summary.error?.stop;
      t.summary.error = {
        code: 'OPERATION_UNKNOWN',
        message: f.message,
        ...(stop ? { stop } : {}),
      };
      run(
        "UPDATE interactions SET state='expired' WHERE turn=? AND state IN ('pending','admitted')",
        c.turnId,
      );
      // Nothing more is awaited from a lost invocation: what it never reported is missing.
      telemetry.terminal(s, t);
    }

    if (f.kind === 'correlation') {
      const context = get(
        'SELECT native,confirmed,dispatched FROM provider_contexts WHERE session=?',
        c.sessionId,
      );
      if (
        context &&
        t.nativeContextMode !== 'provider-assigned' &&
        context.native !== f.providerSessionId
      ) {
        fail('SESSION_RECOVERY_REQUIRED', 'Provider context differs from its durable admission.');
      }

      if (
        context &&
        t.nativeContextMode === 'provider-assigned' &&
        !context.confirmed &&
        context.dispatched
      ) {
        fail(
          'SESSION_RECOVERY_REQUIRED',
          'Provider-assigned context must be bound before dispatch.',
        );
      }

      const native = s.snapshot.session.providerId + '\u0000' + f.providerSessionId;
      const existing = get('SELECT native FROM sessions WHERE id=?', c.sessionId)?.native;
      if (existing && existing !== native) {
        fail('SESSION_RECOVERY_REQUIRED', 'Provider context cannot be rebound.');
      }

      run('UPDATE sessions SET native=? WHERE id=?', native, c.sessionId);
      if (context) {
        run('UPDATE provider_contexts SET confirmed=1 WHERE session=?', c.sessionId);
      }
    }

    // Free text of the provider that ends in a committed file and on the screen: one that is no plain
    // line counts as not reported.
    if (f.kind === 'model' && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(f.model)) {
      t.reportedModel = f.model;
    }

    if (f.kind === 'interaction-expired') {
      const row = get('SELECT data FROM work WHERE turn=? AND native=?', c.turnId, f.key);
      if (row) {
        const work = decode<WorkSummary>(row);
        if (work.kind !== 'interaction') {
          fail('SESSION_INPUT_INVALID', 'Expected interaction Work.');
        }

        run(
          "UPDATE interactions SET state='expired' WHERE turn=? AND state IN ('pending','admitted') AND json_extract(data,'$.workId')=?",
          c.turnId,
          work.workId,
        );
        const next = transitionWork(work, 'expired', now());
        if (t.work) {
          t.work = countWorkTransition(t.work, work.state, next.state);
        }

        run('UPDATE work SET data=? WHERE id=?', JSON.stringify(next), work.workId);
        emit(s, 'work', { turnId: c.turnId, items: [next] });
      }
    }

    if (f.kind === 'work-open') {
      if (get('SELECT id FROM work WHERE turn=? AND native=?', c.turnId, f.key)) {
        fail('SESSION_INPUT_INVALID', 'Work key already exists.');
      }

      const ordinal =
        Number(
          get('SELECT ordinal FROM work WHERE turn=? ORDER BY ordinal DESC LIMIT 1', c.turnId)
            ?.ordinal ?? 0,
        ) + 1;
      const w: WorkSummary = {
        workId: randomUUID(),
        ordinal,
        revision: 1,
        kind: f.workKind,
        state: 'active',
        title: { text: f.title, complete: true },
        ...(f.operation ? { operation: f.operation } : {}),
        ...(f.subject ? { subject: f.subject } : {}),
        createdAt: now(),
        updatedAt: now(),
      };
      run(
        'INSERT INTO work VALUES(?,?,?,?,?,?)',
        w.workId,
        c.sessionId,
        c.turnId,
        ordinal,
        f.key,
        JSON.stringify(w),
      );
      if (t.work) {
        t.work = countWorkOpened(t.work, f.workKind);
      }

      s.snapshot.currentActivity = {
        turnId: c.turnId,
        workId: w.workId,
        kind: f.workKind === 'interaction' ? 'attention' : f.workKind,
        label: prefix(Buffer.from(f.title, 'utf8'), 1024),
      };
      emit(s, 'work', { turnId: c.turnId, items: [w] });
      if (f.workKind === 'tool') {
        // The newest work-summary entry carries the Turn's digest from now on.
        const digest = t.work && hasToolActions(t.work.digest) ? t.work.digest : undefined;
        const summary = entry(s, c.turnId, 'work-summary', w.title, w.workId, undefined, digest);
        if (t.work) {
          t.workSummaryEntryId = summary.id;
        }
      }
    }

    if (f.kind === 'work-update') {
      const oldWork = decode<WorkSummary>(
        get('SELECT data FROM work WHERE turn=? AND native=?', c.turnId, f.key),
      );
      const w = transitionWork(oldWork, f.state, now());
      if (t.work) {
        t.work = countWorkTransition(t.work, oldWork.state, w.state);
      }

      if (
        s.snapshot.currentActivity?.workId === w.workId &&
        !['queued', 'active', 'waiting'].includes(w.state)
      ) {
        delete s.snapshot.currentActivity;
      }

      run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
      emit(s, 'work', { turnId: c.turnId, items: [w] });
    }

    if (f.kind === 'action-open') {
      const w = decode<WorkSummary>(
        get('SELECT data FROM work WHERE turn=? AND native=?', c.turnId, f.parentKey),
      );
      if (w.kind !== 'tool' || !['queued', 'active', 'waiting'].includes(w.state)) {
        fail('SESSION_INPUT_INVALID', 'ToolAction requires live tool Work.');
      }

      const ordinal =
        Number(
          get('SELECT ordinal FROM actions WHERE work=? ORDER BY ordinal DESC LIMIT 1', w.workId)
            ?.ordinal ?? 0,
        ) + 1;
      const action: ToolActionSummary = {
        actionId: randomUUID(),
        ordinal,
        revision: 1,
        state: 'active',
        title: { text: f.title, complete: true },
        operation: f.operation ?? 'other',
        ...(f.subject ? { subject: f.subject } : {}),
        createdAt: now(),
        updatedAt: now(),
      };
      run(
        'INSERT INTO actions VALUES(?,?,?,?,?,?,?)',
        action.actionId,
        c.sessionId,
        c.turnId,
        w.workId,
        ordinal,
        f.key,
        JSON.stringify(action),
      );
      w.actionCount = (w.actionCount ?? 0) + 1;
      // The Work is named by its first ToolAction.
      if (w.actionCount === 1) {
        w.operation = action.operation;
        if (action.subject) {
          w.subject = action.subject;
        }
      }

      nameRunningAction(s, w);

      w.revision++;
      w.updatedAt = now();
      run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
      emit(s, 'work', { turnId: c.turnId, items: [w] });
      if (t.work) {
        t.work = countActionOpened(t.work, action.operation ?? 'other');
        reviseWorkDigest(s, t);
      }
    }

    if (f.kind === 'action-update') {
      const row = get('SELECT * FROM actions WHERE turn=? AND native=?', c.turnId, f.key),
        action = decode<ToolActionSummary>(row);
      if (['queued', 'active', 'waiting'].includes(action.state)) {
        if (t.work) {
          const digest = t.work.digest;
          t.work = countActionTransition(
            t.work,
            action.operation ?? 'other',
            action.state,
            f.state,
          );
          if (t.work.digest !== digest) {
            reviseWorkDigest(s, t);
          }
        }

        action.state = f.state;
        action.subject ??= f.subject;
        if (f.state === 'failed' && f.error) {
          action.error = f.error;
        }

        action.revision++;
        action.updatedAt = now();
        run('UPDATE actions SET data=? WHERE id=?', JSON.stringify(action), action.actionId);
      }

      const w = decode<WorkSummary>(get('SELECT data FROM work WHERE id=?', String(row!.work)));
      if (action.ordinal === 1 && action.subject) {
        w.subject = action.subject;
      }

      nameRunningAction(s, w);
      // The Work's first failure names what failed and why, so its row can say it.
      if (action.state === 'failed' && f.error && !w.failure) {
        w.failure = {
          ...(action.subject ? { subject: action.subject } : {}),
          message: f.error.message,
          ...(f.error.reason ? { reason: f.error.reason } : {}),
        };
      }

      w.revision++;
      w.updatedAt = now();
      run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
      emit(s, 'work', { turnId: c.turnId, items: [w] });
    }

    if (f.kind === 'progress') {
      s.snapshot.currentActivity = { turnId: c.turnId, kind: f.activity, label: f.label };
    }

    if (f.kind === 'usage') {
      const hash = createHash('sha256')
        .update(
          stable({
            basis: f.basis,
            counters: f.counters,
            ...(f.baseline ? { baseline: true } : {}),
          }),
        )
        .digest('hex');
      const existing = get(
        'SELECT hash FROM usage_samples WHERE invocation=? AND sample=?',
        c.invocationId,
        f.sampleId,
      );
      if (existing && existing.hash !== hash) {
        fail('SESSION_INPUT_INVALID', 'Usage sample changed its meaning.');
      }

      if (!existing) {
        run('INSERT INTO usage_samples VALUES(?,?,?)', c.invocationId, f.sampleId, hash);
        telemetry.usage(s, t, f);
      }
    }

    if (f.kind === 'measurement') {
      telemetry.measurement(s, t, f, c.endedLimitStops);
    }

    if (f.kind === 'text') {
      const existing = get(
        'SELECT * FROM text_keys WHERE turn=? AND native=? AND channel=?',
        c.turnId,
        f.key,
        f.channel,
      );
      if (f.channel === 'answer') {
        // An address may be split between two pieces: the end of what is stored is read again.
        const before = existing ? tail(String(existing.content), ARTIFACT_ADDRESS_MAX_LENGTH) : '';
        for (const artifactId of referTo(c.sessionId, before + f.text)) {
          emit(s, 'artifacts', { artifactId });
        }
      }

      const ref = body(c.sessionId, f.text, existing ? String(existing.content) : undefined);
      let entryId = existing?.entry ? String(existing.entry) : undefined;
      const wrow = get('SELECT data FROM work WHERE turn=? AND native=?', c.turnId, f.key);
      if (wrow) {
        const w = decode<WorkSummary>(wrow);
        if (!['queued', 'active', 'waiting'].includes(w.state)) {
          fail('SESSION_INPUT_INVALID', 'Cannot append text to settled Work.');
        }

        // SpecFlow's own note (its first text carries the notice): counted apart from the agent's
        // progress notes.
        if (!existing && f.notice && w.kind === 'commentary' && t.work) {
          t.work = countNotice(t.work);
        }

        w.content = ref;
        // Narration Work reads as its own words (Work history shows its title), never a kind.
        if (w.kind === 'commentary' || w.kind === 'reasoning') {
          w.title = preview(ref);
        }

        w.revision++;
        w.updatedAt = now();
        run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
        emit(s, 'work', { turnId: c.turnId, items: [w] });
      }

      if (f.channel === 'answer' || f.channel === 'commentary') {
        entryId = entry(
          s,
          c.turnId,
          f.channel === 'answer' ? 'answer' : 'commentary',
          preview(ref),
          undefined,
          entryId,
          undefined,
          f.error,
          f.notice ? { severity: f.notice } : undefined,
        ).id;
        if (f.channel === 'answer') {
          t.summary.finalAnswer = preview(ref);
        }
      }

      if (f.channel === 'tool-input' || f.channel === 'tool-output') {
        const row = get('SELECT * FROM actions WHERE turn=? AND native=?', c.turnId, f.key);
        if (row) {
          const action = decode<ToolActionSummary>(row);
          if (!['queued', 'active', 'waiting'].includes(action.state)) {
            fail('SESSION_INPUT_INVALID', 'Cannot append output to settled ToolAction.');
          }

          if (f.channel === 'tool-input') {
            action.input = ref;
          } else {
            action.output = ref;
          }

          action.revision++;
          action.updatedAt = now();
          run('UPDATE actions SET data=? WHERE id=?', JSON.stringify(action), action.actionId);
          const parent = decode<WorkSummary>(
            get('SELECT data FROM work WHERE id=?', String(row.work)),
          );
          parent.revision++;
          run('UPDATE work SET data=? WHERE id=?', JSON.stringify(parent), parent.workId);
          emit(s, 'work', { turnId: c.turnId, items: [parent] });
        }
      }

      run(
        'INSERT OR REPLACE INTO text_keys VALUES(?,?,?,?,?)',
        c.turnId,
        f.key,
        f.channel,
        ref.contentId,
        entryId ?? null,
      );
    }

    if (f.kind === 'interaction') {
      const count = Number(
        get(
          "SELECT count(*) AS n FROM interactions WHERE session=? AND state='pending'",
          c.sessionId,
        )?.n ?? 0,
      );
      if (count >= 32) {
        fail('SESSION_PAYLOAD_TOO_LARGE', 'Too many pending interactions.');
      }

      const w = decode<WorkSummary>(
        get('SELECT data FROM work WHERE turn=? AND native=?', c.turnId, f.key),
      );
      const i: Interaction = {
        ...f.interaction,
        interactionId: randomUUID(),
        turnId: c.turnId,
        workId: w.workId,
        revision: 1,
      };
      // The Work says which kind of request it is (a client never guesses it from a title).
      w.interaction = f.interaction.kind === 'permission' ? 'permission' : 'question';
      w.revision++;
      run('UPDATE work SET data=? WHERE id=?', JSON.stringify(w), w.workId);
      emit(s, 'work', { turnId: c.turnId, items: [w] });
      run(
        'INSERT INTO interactions VALUES(?,?,?,?,?,?)',
        i.interactionId,
        c.sessionId,
        c.turnId,
        w.ordinal,
        'pending',
        JSON.stringify(i),
      );
    }

    t.summary.revision++;
    t.summary.updatedAt = now();
    refreshAttention(s, t);
    saveTurn(c.sessionId, t);
    emit(s, 'turn', { turn: t.summary, projection: projection(s) });

    return true;
  }

  return { applyFact };
}
