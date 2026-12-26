import {
  isAttemptResolved,
  type AgentAttemptJournal,
  type AgentTaskChangeRecord,
} from '../journal/model';

/** A proposed change without its texts, as the contract's `AgentTaskChange` carries it. */
export interface AgentTaskChange extends Omit<
  AgentTaskChangeRecord,
  'invocationId' | 'before' | 'baseRevision' | 'after' | 'actor'
> {
  readonly taskId: string;
  readonly turnId?: string;
}

/** One proposed change as every reader is told of it, without its texts. */
export function taskChangeOf(
  journal: AgentAttemptJournal,
  record: AgentTaskChangeRecord,
): AgentTaskChange {
  const { proposalId, invocationId, reason, proposedAt, closedAt, messageId, noteId } = record;
  const turnId = journal.turns.find((turn) => turn.invocationId === invocationId)?.turnId;

  return {
    proposalId,
    taskId: journal.subject.kind === 'task' ? journal.subject.taskId : '',
    reason,
    proposedAt,
    ...(turnId !== undefined ? { turnId } : {}),
    // An attempt that ended without an answer asks nobody any more.
    state: record.state === 'open' && isAttemptResolved(journal) ? 'closed' : record.state,
    ...(closedAt !== undefined ? { closedAt } : {}),
    ...(messageId !== undefined ? { messageId } : {}),
    ...(noteId !== undefined ? { noteId } : {}),
  };
}

/** Every change the attempt proposed, oldest first. */
export const taskChangesOf = (journal: AgentAttemptJournal): AgentTaskChange[] =>
  (journal.taskChanges ?? []).map((record) => taskChangeOf(journal, record));
