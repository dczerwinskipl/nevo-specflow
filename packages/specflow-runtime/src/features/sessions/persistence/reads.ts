import {
  PROVIDER_LIMIT_REASON,
  SESSION_HANDOFF_FEEDBACK_MAX_CHARS,
  type ConversationEntry,
  type Interaction,
  type SessionChange,
  type ToolActionSummary,
  type WorkSummary,
} from '@nevo/specflow-contracts/sessions';
import type { StoreCommand, StoredSession, StoredTurn } from './protocol';
import type { StoreDatabase } from './database';
import type { createSessionCursors } from './cursors';
import type { createContentStorage } from './content';
import { boundedPage, decode, fail } from './encoding';
import { createLegacyWork } from './legacy-work';

interface ReadDependencies extends StoreDatabase {
  session(this: void, id: string): StoredSession;
  turn(this: void, id: string, sessionId: string): StoredTurn;
  cursors: ReturnType<typeof createSessionCursors>;
  content: ReturnType<typeof createContentStorage>;
}
export function createSessionReads({
  get,
  all,
  session,
  turn,
  cursors,
  content,
}: ReadDependencies) {
  const { cursor, boundary } = cursors;
  const legacy = createLegacyWork({ get, all }, content);
  /**
   * A notice of a provider's error recorded before notices kept it: with the error of its Turn when a
   * limit ended it, so a reader who may not see limits is not told by the notice either.
   */
  function withLimitError(entry: ConversationEntry): ConversationEntry {
    if (entry.notice?.severity !== 'error' || entry.error) {
      return entry;
    }

    const row = get('SELECT data FROM turns WHERE id=?', entry.turnId);
    const error = row ? decode<StoredTurn>(row).summary.error : undefined;

    return error?.reason === PROVIDER_LIMIT_REASON ? { ...entry, error } : entry;
  }

  function history<Envelope extends object>(
    sid: string,
    actor: string,
    upper: number,
    limit: number,
    envelope: Envelope,
  ) {
    const rows = all(
      'SELECT data FROM entries WHERE session=? AND ordinal<? ORDER BY ordinal DESC LIMIT ?',
      sid,
      upper,
      limit + 1,
    );
    const hasOlder = rows.length > limit;
    const items = rows
      .slice(0, limit)
      .map((r) => normalizeEntry(withLimitError(decode<ConversationEntry>(r))))
      .reverse();

    return boundedPage(items, hasOlder, (entries, older) => ({
      ...envelope,
      entries,
      history: {
        hasOlder: older,
        ...(older ? { before: cursor(sid, actor, 'conversation', entries[0]!.ordinal) } : {}),
      },
    }));
  }

  function normalizeEntry(entry: ConversationEntry): ConversationEntry {
    if (
      entry.kind === 'request' &&
      entry.origin?.kind === 'specflow-step-brief' &&
      entry.origin.handoff?.feedback !== undefined &&
      entry.origin.handoff.feedback.length > SESSION_HANDOFF_FEEDBACK_MAX_CHARS
    ) {
      return {
        ...entry,
        origin: {
          ...entry.origin,
          handoff: {
            ...entry.origin.handoff,
            feedback:
              entry.origin.handoff.feedback.slice(0, SESSION_HANDOFF_FEEDBACK_MAX_CHARS - 1) + '…',
          },
        },
      };
    }

    return entry;
  }

  function execute(c: StoreCommand): unknown {
    if (c.op === 'snapshot') {
      const s = session(c.sessionId);

      return {
        snapshot: history(c.sessionId, c.actor, Number.MAX_SAFE_INTEGER, 40, s.snapshot),
      };
    }

    if (c.op === 'history') {
      const s = session(c.sessionId);

      return history(
        c.sessionId,
        c.actor,
        boundary(c.before, c.sessionId, c.actor, 'conversation'),
        c.limit,
        { sessionId: c.sessionId, eventSeq: s.snapshot.eventSeq },
      );
    }

    if (c.op === 'work' || c.op === 'actions') {
      const s = session(c.sessionId),
        isWork = c.op === 'work',
        parent = isWork ? c.turnId : c.workId;
      const upper = c.before
        ? boundary(c.before, c.sessionId, c.actor, c.op, parent)
        : Number.MAX_SAFE_INTEGER;
      if (isWork) {
        turn(parent, c.sessionId);
      } else if (!get('SELECT id FROM work WHERE id=? AND session=?', parent, c.sessionId)) {
        fail('SESSION_RESOURCE_NOT_FOUND', 'Work not found.');
      }

      const rows = isWork
        ? all(
            'SELECT data FROM work WHERE session=? AND turn=? AND ordinal<? ORDER BY ordinal DESC LIMIT ?',
            c.sessionId,
            parent,
            upper,
            c.limit + 1,
          )
        : all(
            'SELECT data FROM actions WHERE session=? AND work=? AND ordinal<? ORDER BY ordinal DESC LIMIT ?',
            c.sessionId,
            parent,
            upper,
            c.limit + 1,
          );
      const decoded = rows.slice(0, c.limit).reverse();
      // Claude Work recorded before it carried its own subject is named from what was stored.
      const items: { ordinal: number }[] = isWork
          ? legacy.work(
              c.sessionId,
              decoded.map((r) => decode<WorkSummary>(r)),
            )
          : legacy.actions(
              c.sessionId,
              decoded.map((r) => decode<ToolActionSummary>(r)),
            ),
        hasOlder = rows.length > c.limit;
      const stored = isWork ? turn(parent, c.sessionId) : undefined;
      // The aggregate is maintained with every Work write; omitted for Turns that predate it.
      const envelope = {
        sessionId: c.sessionId,
        eventSeq: s.snapshot.eventSeq,
        ...(stored
          ? { turn: stored.summary, ...(stored.work ? { counts: stored.work.counts } : {}) }
          : { workId: parent }),
      };

      return boundedPage(items, hasOlder, (pageItems, older) => ({
        ...envelope,
        items: pageItems,
        history: {
          hasOlder: older,
          ...(older
            ? { before: cursor(c.sessionId, c.actor, c.op, pageItems[0]!.ordinal, parent) }
            : {}),
        },
      }));
    }

    if (c.op === 'content') {
      session(c.sessionId);

      return content.read(c);
    }

    if (c.op === 'events') {
      const latest = session(c.sessionId).snapshot.eventSeq;
      // Events are appended in sequence order with their append time, so the one right after the
      // cursor is the oldest the replay needs: past the 24 h retention, the replay is gone. Read by
      // the primary key only; a search by age scans every retained event of the Session per batch.
      const rows = all(
        'SELECT at,data FROM events WHERE session=? AND seq>? ORDER BY seq LIMIT 3',
        c.sessionId,
        c.after,
      );

      return {
        latest,
        expired: c.after < latest && (!rows.length || Number(rows[0]!.at) < Date.now() - 86400000),
        events: rows.map((r) => {
          const event = decode<SessionChange>(r);

          return event.kind === 'conversation'
            ? {
                ...event,
                changes: { ...event.changes, entries: event.changes.entries.map(withLimitError) },
              }
            : event;
        }),
      };
    }

    if (c.op === 'notification-context') {
      const s = session(c.sessionId);
      const t = c.turnId
        ? (() => {
            const row = get(
              'SELECT data FROM turns WHERE id=? AND session=?',
              c.turnId,
              c.sessionId,
            );

            return row ? decode<StoredTurn>(row) : undefined;
          })()
        : undefined;
      const pendingRows = all(
        "SELECT data FROM interactions WHERE session=? AND state='pending' ORDER BY ordinal ASC",
        c.sessionId,
      );
      const pendingInteractions = pendingRows.map((r) => {
        const i = decode<Interaction>(r);

        return {
          interactionId: i.interactionId,
          turnId: i.turnId,
          kind: i.kind === 'permission' ? ('permission' as const) : ('question' as const),
        };
      });

      const provider = s.snapshot.session.providerTitle ?? s.snapshot.session.providerId;

      return {
        sessionId: c.sessionId,
        ...(s.snapshot.session.title ? { title: s.snapshot.session.title } : {}),
        ...(provider ? { provider } : {}),
        ...(t
          ? {
              turn: {
                turnId: t.summary.turnId,
                ...(t.summary.state !== 'active' && t.summary.state !== 'unknown'
                  ? { outcome: t.summary.state }
                  : {}),
                ...(t.summary.error?.reason !== undefined
                  ? { errorReason: t.summary.error.reason }
                  : {}),
                ...(t.execution ? { execution: t.execution } : {}),
              },
            }
          : {}),
        pendingInteractions,
      };
    }

    if (c.op === 'pending-notification-interactions') {
      const rows = all(
        "SELECT session, data FROM interactions WHERE state='pending' ORDER BY ordinal ASC LIMIT 200",
      ) as unknown as { session: string; data: string }[];

      return rows.map((r) => {
        const i = JSON.parse(r.data) as Interaction;

        return {
          sessionId: r.session,
          turnId: i.turnId,
          interactionId: i.interactionId,
          kind: i.kind === 'permission' ? ('permission' as const) : ('question' as const),
        };
      });
    }

    return fail('SESSION_INPUT_INVALID', 'Unknown store command.');
  }

  return { execute };
}
