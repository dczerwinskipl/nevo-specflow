import type { AgentAttemptJournal, AgentWorkLeftBy, WorkflowSubject } from '@nevo/specflow-engine';

/**
 * The ended agent attempt whose work a dirty checkout's uncommitted paths are, when its journal says
 * so: an attempt of `candidates` (the last agent attempt of each subject) in the same checkout that
 * the owner took over, or that is still open with its last Turn ended (stopped without a result),
 * and whose dirty set, recorded when that Turn settled, holds every path. Only when every path is
 * named (`count` of them) and the dirty set is complete: anything else is not attributed. Git-free.
 */
export async function workLeftBy(
  dirty: { readonly paths: readonly string[]; readonly count: number },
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

  for (const attemptId of candidates) {
    const journal = await sources.journal(attemptId);
    const dirtySet = journal?.dirtySet;
    if (journal?.workspaceId !== workspaceId || !dirtySet || dirtySet.truncated) {
      continue;
    }

    const ended = endedOf(journal);
    const left = new Set(dirtySet.paths.map((entry) => entry.path));
    if (ended === undefined || !dirty.paths.every((path) => left.has(path))) {
      continue;
    }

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

  return undefined;
}

/** How the attempt ended without a result: taken over, or stopped (open, its last Turn ended). */
function endedOf(journal: AgentAttemptJournal): AgentWorkLeftBy['ended'] | undefined {
  if (journal.takeOver !== undefined) {
    return 'taken-over';
  }

  const resolved =
    journal.proposal?.state === 'finalized' || journal.returnRequest?.state === 'applied';

  return !resolved && journal.turns.at(-1)?.finalizedAt !== undefined ? 'stopped' : undefined;
}
