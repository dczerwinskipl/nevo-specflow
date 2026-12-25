import { useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, InformationList, TooltipProvider } from '@nevo/ui';
import { useApplicationCollection } from '../../../../app/navigation/ApplicationLocation';
import { productIcons } from '../../../../shared/product-icons';
import { checkoutBusyOf } from '../../decisions/decisionRequests';
import { NoteRow } from '../../page/NoteRow';
import { previewNotes, viewOf } from '../../page/noteEntries';
import { useNoteText } from '../../page/useNoteText';
import { attentionCount } from '../attentionCount';
import { useAgentNotes } from '../../read-model';
import { useSpecificationActions } from '../../../tasks/read-model';
import { OPEN_UP_TO, SupportSection, type TaskWorkSectionContext } from '../../../tasks';

/**
 * The Task screen's Notes (spec §5.5): the agent notes about this Task (the Specification's notes
 * read: the notes planned in the Task or about it, and the open ones that came back from it because
 * it was cancelled or finished, or its agent gave them back; their row says so), at most three on the shared note row in the
 * list's order, each opening its note on the Notes page; All notes opens the page. Hidden while the
 * Task has no note, as the Overview preview.
 */
export function TaskNotesSection({ specId, taskId, workspace }: TaskWorkSectionContext) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  // Task and Session titles from the workspace the screen already read: no read per note.
  const names = useMemo(
    () => ({
      taskTitles: new Map(
        (workspace?.taskGroups ?? []).flatMap((group) =>
          group.tasks.map((task): [string, string] => [task.id, task.title]),
        ),
      ),
      sessionTitles: new Map(
        (workspace?.sessions ?? []).map((session): [string, string] => [session.id, session.title]),
      ),
    }),
    [workspace?.taskGroups, workspace?.sessions],
  );
  const text = useNoteText(names);
  const { entries } = useAgentNotes(specId);
  const actions = useSpecificationActions(specId).data;
  const specEnded = actions?.position.kind === 'terminal';
  const own = entries.filter(
    ({ state }) =>
      state.target.taskId === taskId ||
      state.fallback?.taskId === taskId ||
      state.reopened?.taskId === taskId ||
      state.declined?.taskId === taskId ||
      state.plan?.tasks.some((task) => task.taskId === taskId),
  );
  if (own.length === 0) {
    return null;
  }

  const needed = own.filter((entry) => viewOf(entry, specEnded) === 'attention').length;

  const shown = previewNotes(own, specEnded);

  return (
    // A supporting section like Documents and Context: in one column it collapses like them.
    <SupportSection
      id="task-notes-heading"
      title={t('agentNotes.task.title')}
      icon={productIcons.note.collection}
      taskId={taskId}
      count={attentionCount(t, needed, own.length)}
      items={shown.length}
      openUpTo={OPEN_UP_TO.entries}
      actions={
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void navigate({
              to: '/specs/$specId/notes',
              params: { specId },
              search: { collection, ...(needed > 0 ? {} : { show: 'all' as const }) },
            })
          }
        >
          {t('agentNotes.preview.all')}
        </Button>
      }
    >
      <TooltipProvider delayDuration={300}>
        <InformationList aria-labelledby="task-notes-heading">
          {shown.map((entry) => (
            <NoteRow
              key={entry.note.id}
              entry={entry}
              text={text}
              specEnded={specEnded}
              held={checkoutBusyOf(actions) !== undefined}
              clampTitle
              specId={specId}
              // The screen is the Task's own: its notes do not link to it.
              ownTaskId={taskId}
              onOpen={(noteId) =>
                void navigate({
                  to: '/specs/$specId/notes/$noteId',
                  params: { specId, noteId },
                  search: { collection, show: viewOf(entry, specEnded) },
                })
              }
            />
          ))}
        </InformationList>
      </TooltipProvider>
    </SupportSection>
  );
}
