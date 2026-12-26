import {
  AGENT_NOTE_BODY_MAX_LENGTH,
  AGENT_NOTE_TITLE_MAX_LENGTH,
} from '@nevo/specflow-contracts/documents';

import { recordNote } from '../../notes/add';
import { isoNow } from '../../operations/loaded-execution';
import type { WorkflowStore } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  openTaskChangeOf,
  uuidOf,
  type AgentAttemptJournal,
  type AgentTaskChangeRecord,
} from '../journal/model';

/** The note's text; a proposed text that does not fit is cut, and the note says so. */
function bodyOf(taskId: string, { reason, after }: AgentTaskChangeRecord): string {
  const intro = `The agent asked to change the text of Task ${taskId}, and its attempt ended before you answered. Nothing was changed.\n\n${reason}\n\n`;
  const whole = `${intro}The proposed text of task.md:\n\n${after}`;
  if (whole.length <= AGENT_NOTE_BODY_MAX_LENGTH) {
    return whole;
  }

  const cut = `${intro}The proposed text of task.md is too long for a note. Only its beginning is here, the rest is cut off (the whole text has ${String(after.length)} characters):\n\n`;
  // Never half of a surrogate pair at the end.
  const beginning = after
    .slice(0, AGENT_NOTE_BODY_MAX_LENGTH - cut.length)
    .replace(/[\uD800-\uDBFF]$/u, '');

  return `${cut}${beginning}`;
}

/**
 * The attempt ends, whoever ends it, while the owner has not answered the Task change its agent
 * proposed: what it proposed stays as an ordinary note about the Specification. Recorded before the
 * end of the attempt is (a note comes only from an active one), in the caller's section, with
 * `store`: the attempt's own when its commit is to take the note. Run again, it finds the same note.
 */
export async function leaveTaskChangeAsNote(
  dependencies: AgentAttemptDependencies,
  store: WorkflowStore,
  journal: AgentAttemptJournal,
): Promise<AgentAttemptJournal> {
  const open = openTaskChangeOf(journal);
  if (!open || journal.subject.kind !== 'task') {
    return journal;
  }

  const { subject, actor } = journal;
  const noteId = uuidOf(`agent-task-change-note:${open.proposalId}`);
  await recordNote(
    { ...dependencies.workflow, store },
    {
      turn: {
        attemptId: journal.operationId,
        subject,
        sessionId: actor.details.sessionId ?? '',
        actor,
      },
      noteId,
      input: {
        kind: 'issue',
        title: `The text of Task ${subject.taskId} may need a change`.slice(
          0,
          AGENT_NOTE_TITLE_MAX_LENGTH,
        ),
        body: bodyOf(subject.taskId, open),
        refs: [],
      },
    },
  );
  const next: AgentAttemptJournal = {
    ...journal,
    taskChanges: journal.taskChanges!.map((change) =>
      change === open
        ? { ...change, state: 'closed' as const, closedAt: isoNow(dependencies.workflow), noteId }
        : change,
    ),
  };
  await dependencies.journal.publish(next);

  return next;
}
