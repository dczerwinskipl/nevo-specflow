import type { AgentAttemptJournal, AgentWorkLeftBy, WorkflowSubject } from '@nevo/specflow-engine';

/** A dirty path as the checkout holds it now: its bytes' sha256 (`null` when gone). */
export interface CurrentDirtyPath {
  readonly path: string;
  readonly sha256: string | null;
  readonly oversize?: true;
}

/**
 * The ended agent attempt whose work a dirty checkout's uncommitted paths are, when its journal says
 * so: an attempt of `candidates` (the last agent attempt of each subject) in the same checkout that
 * the owner took over, or that is still open with its last Turn ended and no result proposed
 * (stopped), and whose dirty set, recorded when that Turn settled, holds every path with the bytes
 * the checkout holds now (the same sha256; nobody changed them since). Of several, the one recorded
 * last. Only when every path is named (`count` of them) and the dirty set is complete: anything else
 * is not attributed. Git-free: `current` is what the caller read of the checkout.
 */
export async function workLeftBy(
  dirty: { readonly paths: readonly string[]; readonly count: number },
  current: readonly CurrentDirtyPath[],
  workspaceId: string,
  candidates: readonly string[],
  sources: {
    journal(attemptId: string): Promise<AgentAttemptJournal | undefined>;
    title(subject: WorkflowSubject): Promise<string>;
  },
): Promise<AgentWorkLeftBy | undefined> {
  if (dirty.paths.length === 0 || dirty.count !== dirty.paths.length) {
    return undefined;
  }

  const now = new Map(current.map((entry) => [entry.path, entry]));
  let found: { journal: AgentAttemptJournal; ended: AgentWorkLeftBy['ended'] } | undefined;
  for (const attemptId of candidates) {
    const journal = await sources.journal(attemptId);
    const dirtySet = journal?.dirtySet;
    if (journal?.workspaceId !== workspaceId || !dirtySet || dirtySet.truncated) {
      continue;
    }

    const ended = endedOf(journal);
    const left = new Map(dirtySet.paths.map((entry) => [entry.path, entry]));
    const unchanged = dirty.paths.every((path) => {
      const recorded = left.get(path);
      const held = now.get(path);

      return (
        recorded !== undefined &&
        held !== undefined &&
        recorded.oversize !== true &&
        held.oversize !== true &&
        recorded.sha256 === held.sha256
      );
    });
    if (ended === undefined || !unchanged) {
      continue;
    }

    if (!found || dirtySet.recordedAt > found.journal.dirtySet!.recordedAt) {
      found = { journal, ended };
    }
  }

  if (!found) {
    return undefined;
  }

  const { journal, ended } = found;
  const { subject } = journal;

  return {
    ended,
    subject: {
      specId: subject.specId,
      ...(subject.kind === 'task' ? { taskId: subject.taskId } : {}),
      title: await sources.title(subject),
    },
    sessionId: journal.actor.details.sessionId ?? '',
  };
}

/**
 * How the attempt ended without a result: taken over, interrupted, or stopped (open, its last Turn ended, no
 * result proposed). One whose proposal is pending or was refused is neither: not attributed.
 */
function endedOf(journal: AgentAttemptJournal): AgentWorkLeftBy['ended'] | undefined {
  if (journal.takeOver !== undefined) {
    return 'taken-over';
  }

  // Interrupted by the owner (ADR 0036): its work is committed unless that commit waits or failed.
  if (journal.interruption !== undefined) {
    return 'interrupted';
  }

  return journal.proposal === undefined &&
    journal.returnRequest?.state !== 'applied' &&
    journal.turns.at(-1)?.finalizedAt !== undefined
    ? 'stopped'
    : undefined;
}
