import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

/** What a decision request holds: one Task (and those that depend on it), or everything. */
export type RequestScope =
  { readonly kind: 'task'; readonly taskId: string } | { readonly kind: 'everything' };

/**
 * What an open decision request holds; `undefined` for an ordinary note, a settled request (resolved,
 * rejected or given to a Task that does it) and one the owner decided in place: the run goes on with
 * the decision, and the step that carries it out may come after the Tasks. Its completion stays held
 * by the completion guard. One decided with a return holds until it is carried out.
 *
 * The author of the latest `escalate` counts, not the author of the note: a note may become a request
 * later. It holds one Task only when an attempt of a Task of the Specification asked, recommended no
 * return, and the decision in force sends the Specification nowhere. In every other case, also when
 * the history is forked or has no `escalate`, it holds everything: nothing is guessed from its text.
 */
export function requestScopeOf(
  entry: AgentNoteEntry,
  isTask: (taskId: string) => boolean,
): RequestScope | undefined {
  const { decision, status, diverged } = entry.state;
  if (status !== 'open' || decision?.phase === undefined) {
    return undefined;
  }

  // Changes of a forked history are not joined yet, so what the owner decided is not certain.
  if (decision.current?.route.kind === 'in-place' && diverged === undefined) {
    return undefined;
  }

  const author = entry.events.find((event) => event.id === decision.escalation?.eventId)?.author;
  const taskId = author?.kind === 'attempt' ? author.taskId : undefined;

  return taskId !== undefined &&
    isTask(taskId) &&
    diverged === undefined &&
    decision.escalation?.recommendedReturn === undefined &&
    decision.current?.route.kind !== 'return'
    ? { kind: 'task', taskId }
    : { kind: 'everything' };
}
