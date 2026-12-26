import {
  AGENT_NOTE_BODY_MAX_LENGTH,
  AGENT_NOTE_TITLE_MAX_LENGTH,
} from '@nevo/specflow-contracts/documents';

import { recordNote } from '../../notes/add';
import { isoNow } from '../../operations/loaded-execution';
import type { WorkflowStore } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import { openTaskChangeOf, uuidOf, type AgentAttemptJournal } from '../journal/model';

/**
 * The agent finished its step while the owner had not answered its proposed Task change: what it
 * proposed stays as an ordinary note about the Specification (its Task goes on without it), recorded
 * before the step is published, so the attempt commit takes it. Run again, it finds the same note.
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
  const body = `The agent asked to change the text of Task ${subject.taskId} and finished before you answered. Nothing was changed.\n\n${open.reason}\n\nThe proposed text of task.md:\n\n${open.after}`;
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
        body: body.slice(0, AGENT_NOTE_BODY_MAX_LENGTH),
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
