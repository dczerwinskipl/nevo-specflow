import { type AgentAttemptJournal, hasOpenTaskChange } from '@nevo/specflow-engine';

/** A Session stored as waiting for the answer to a change of its Task. */
export interface MarkedSession {
  readonly sessionId: string;
  readonly specId?: string;
}

export interface TaskChangeMarks {
  marked(): Promise<readonly MarkedSession[]>;
  openJournals(): Promise<readonly AgentAttemptJournal[]>;
  /** The Sessions of the Specification that wait: only the active attempt of a run does. */
  waitsOf(specId: string): Promise<ReadonlyMap<string, string>>;
  announce(sessionId: string, waits: boolean): Promise<void>;
  /** The Specification could not be read; its marks stay as they are. */
  unreadable(specId: string, error: unknown): void;
}

/**
 * After a restart: marks the Sessions the journals of the open attempts say wait for the answer to a
 * change of their Task, and only those. The Runtime may have stopped between a proposal, an answer or
 * the end of an attempt, and saying so.
 */
export async function syncTaskChangeMarks(marks: TaskChangeMarks): Promise<void> {
  const marked = await marks.marked();
  const specIds = new Set(
    (await marks.openJournals()).filter(hasOpenTaskChange).map(({ subject }) => subject.specId),
  );
  const waiting = new Set<string>();
  const unread = new Set<string>();
  for (const specId of specIds) {
    try {
      for (const sessionId of (await marks.waitsOf(specId)).keys()) {
        waiting.add(sessionId);
      }
    } catch (error) {
      unread.add(specId);
      marks.unreadable(specId, error);
    }
  }

  for (const { sessionId, specId } of marked) {
    if (!waiting.has(sessionId) && !(specId !== undefined && unread.has(specId))) {
      await marks.announce(sessionId, false);
    }
  }

  const known = new Set(marked.map(({ sessionId }) => sessionId));
  for (const sessionId of waiting) {
    if (!known.has(sessionId)) {
      await marks.announce(sessionId, true);
    }
  }
}
