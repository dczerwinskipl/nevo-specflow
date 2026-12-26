import { Value } from 'typebox/value';
import {
  SessionListFilterSchema,
  SessionListLimits,
  type SessionInfo,
  type SessionListFilter,
  type SessionListItem,
  type SessionListOrder,
} from '@nevo/specflow-contracts/sessions';
import type { SQLInputValue } from 'node:sqlite';
import type { StoreDatabase } from './database';
import type { createSessionAssociations } from './associations';
import type { StoredSession } from './protocol';
import { decode, fail, type Row } from './encoding';

/** Store-derived identity of a Session: the only source of its authorization scope. */
export interface SessionIdentity {
  projectId: string;
  sessionId: string;
  /** The immutable home Specification; absent for a standalone Session. */
  specId?: string;
}
/** One scanned list index row, read from the projection columns without decoding `data`. */
export interface SessionListRow extends SessionIdentity {
  createdSeq: number;
  /** Present for an associated Session. */
  taskIds?: string[];
  readiness: SessionInfo['readiness'];
  archivedAt?: string;
  updatedAt: string;
  /** The last meaningful activity (`activity_at`), the `activity` order's key. */
  activityAt: string;
}
/** Where a keyset list continues: strictly after this row in the list's order. */
export interface SessionListPosition {
  createdSeq: number;
  /** Required with the `activity` order. */
  activityAt?: string;
}
export interface SessionListScan {
  rows: SessionListRow[];
  /** More index rows exist after the last scanned row. */
  hasMore: boolean;
}
/** A list item's Session facts; the caller adds the (possibly redacted) association. */
export type SessionListSummary = Omit<SessionListItem, 'association'>;
/**
 * A summary as stored: the stored readiness plus the mode facts its effective readiness reads, and
 * no catalogue titles. Never returned as is (`listedSession` projects it).
 */
export type StoredListSummary = Omit<
  SessionListSummary,
  'providerTitle' | 'modelTitle' | 'providerModeTitle'
> &
  Pick<SessionInfo, 'mode' | 'providerModeId'>;

const IDENTITIES_MAX = SessionListLimits.scanBudget;
const SUMMARIES_MAX = SessionListLimits.maxLimit;

interface Dependencies extends StoreDatabase {
  projectId: string;
  associations: ReturnType<typeof createSessionAssociations>;
}

function ids(sessionIds: readonly string[], max: number): void {
  if (
    !Array.isArray(sessionIds) ||
    sessionIds.length > max ||
    new Set(sessionIds).size !== sessionIds.length ||
    sessionIds.some((id) => typeof id !== 'string')
  ) {
    fail('SESSION_INPUT_INVALID', `At most ${max} unique Session IDs are allowed.`);
  }
}

const placeholders = (values: readonly unknown[]) => values.map(() => '?').join(',');

/** Batch identity, bounded keyset list and list summaries over the indexed projection. */
export function createSessionCatalogue({ get, all, projectId, associations }: Dependencies) {
  function identity(row: Row): SessionIdentity {
    return {
      projectId: String(row.project),
      sessionId: String(row.id),
      ...(row.spec !== null && row.spec !== undefined ? { specId: String(row.spec) } : {}),
    };
  }

  return {
    identity(sessionId: string): SessionIdentity {
      const row = get(
        'SELECT s.id,s.project,a.spec FROM sessions s LEFT JOIN session_associations a ON a.session=s.id WHERE s.id=?',
        sessionId,
      );

      return row ? identity(row) : fail('SESSION_NOT_FOUND', 'Session not found.');
    },
    /** One indexed query; unknown Session IDs are omitted. */
    identities(sessionIds: readonly string[]): SessionIdentity[] {
      ids(sessionIds, IDENTITIES_MAX);
      if (!sessionIds.length) {
        return [];
      }

      return all(
        `SELECT s.id,s.project,a.spec FROM sessions s LEFT JOIN session_associations a ON a.session=s.id WHERE s.id IN (${placeholders(sessionIds)})`,
        ...sessionIds,
      ).map(identity);
    },
    /**
     * Scans at most `scanBudget` index rows after `after`, newest first: by `created_seq`, or with
     * the `activity` order by `activity_at` and then `created_seq`. Activity never decreases, so a
     * row already scanned can only move above `after`, never below it. The caller authorizes each
     * row; a filter only selects.
     */
    list(
      filter: SessionListFilter,
      order: SessionListOrder,
      after: SessionListPosition | undefined,
      scanBudget: number,
    ): SessionListScan {
      if (
        !Value.Check(SessionListFilterSchema, filter) ||
        (order !== 'created' && order !== 'activity') ||
        !Number.isInteger(scanBudget) ||
        scanBudget < 1 ||
        scanBudget > SessionListLimits.scanBudget ||
        (after !== undefined &&
          (!Number.isSafeInteger(after.createdSeq) ||
            after.createdSeq < 1 ||
            (order === 'activity' && (typeof after.activityAt !== 'string' || !after.activityAt))))
      ) {
        fail('SESSION_INPUT_INVALID', 'Invalid Session list request.');
      }

      const where: string[] = ['s.project=?'];
      const args: SQLInputValue[] = [projectId];
      // A Specification filter scans the association copies, each with its own index.
      const table = 'specId' in filter ? 'a' : 's';
      const sequence = `${table}.created_seq`;
      const activity = `${table}.activity_at`;
      if (after !== undefined) {
        if (order === 'activity') {
          where.push(`(${activity},${sequence})<(?,?)`);
          args.push(after.activityAt!, after.createdSeq);
        } else {
          where.push(`${sequence}<?`);
          args.push(after.createdSeq);
        }
      }

      if (filter.archived === 'exclude') {
        where.push('s.archived_at IS NULL');
      } else if (filter.archived === 'only') {
        where.push('s.archived_at IS NOT NULL');
      }

      let from = 'sessions s LEFT JOIN session_associations a ON a.session=s.id';
      if ('specId' in filter) {
        from = 'session_associations a JOIN sessions s ON s.id=a.session';
        where.push('a.spec=?');
        args.push(filter.specId);
        if (filter.taskId !== undefined) {
          where.push(
            'EXISTS(SELECT 1 FROM session_association_tasks t WHERE t.session=a.session AND t.task=?)',
          );
          args.push(filter.taskId);
        }
      } else if ('standalone' in filter) {
        where.push('a.session IS NULL');
      }

      const orderBy =
        order === 'activity' ? `${activity} DESC,${sequence} DESC` : `${sequence} DESC`;
      const scanned = all(
        `SELECT s.id,s.project,a.spec,${sequence} AS created_seq,${activity} AS activity_at,s.readiness,s.archived_at,s.updated_at FROM ${from} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ?`,
        ...args,
        scanBudget + 1,
      );
      const page = scanned.slice(0, scanBudget);
      const tasks = associations.tasksOf(
        page.filter((row) => row.spec !== null).map((row) => String(row.id)),
      );

      return {
        rows: page.map((row) => ({
          ...identity(row),
          createdSeq: Number(row.created_seq),
          ...(row.spec !== null ? { taskIds: tasks.get(String(row.id)) ?? [] } : {}),
          readiness: row.readiness as SessionInfo['readiness'],
          ...(row.archived_at !== null ? { archivedAt: String(row.archived_at) } : {}),
          updatedAt: String(row.updated_at),
          activityAt: String(row.activity_at),
        })),
        hasMore: scanned.length > scanBudget,
      };
    },
    /** The associated Sessions stored as waiting for the answer to a change of their Task. */
    taskChangeSessions(): SessionIdentity[] {
      return all(
        "SELECT s.id,s.project,a.spec FROM sessions s JOIN session_associations a ON a.session=s.id WHERE json_extract(s.data,'$.taskChangeOpen')=1",
      ).map(identity);
    },
    /** Decodes only the Sessions a page returns; unknown Session IDs are omitted. */
    summaries(sessionIds: readonly string[]): StoredListSummary[] {
      ids(sessionIds, SUMMARIES_MAX);
      if (!sessionIds.length) {
        return [];
      }

      const order = new Map(sessionIds.map((id, index) => [id, index]));

      return all(
        `SELECT id,data,activity_at FROM sessions WHERE id IN (${placeholders(sessionIds)})`,
        ...sessionIds,
      )
        .sort((a, b) => order.get(String(a.id))! - order.get(String(b.id))!)
        .map((row) => {
          const { snapshot, taskChangeOpen } = decode<StoredSession>(row);
          const { session, activeTurn } = snapshot;
          const { readiness } = session;

          return {
            sessionId: session.sessionId,
            ...(session.title ? { title: session.title } : {}),
            providerId: session.providerId,
            ...(session.modelId ? { modelId: session.modelId } : {}),
            ...(session.effort ? { effort: session.effort } : {}),
            mode: session.mode,
            ...(session.providerModeId ? { providerModeId: session.providerModeId } : {}),
            // As the Session's own read says it (`withAgentAttempt`).
            readiness:
              taskChangeOpen && (readiness === 'ready' || readiness === 'busy')
                ? 'requiresAttention'
                : readiness,
            ...(activeTurn
              ? { activeTurn: { turnId: activeTurn.turnId, state: activeTurn.state } }
              : {}),
            ...(session.archivedAt ? { archivedAt: session.archivedAt } : {}),
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            lastActivityAt: String(row.activity_at),
          };
        });
    },
  };
}
