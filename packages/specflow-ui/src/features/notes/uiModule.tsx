import { useMemo } from 'react';
import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationWorkSections, type SpecificationWorkSectionContext } from '../specs';
import { taskWorkSections } from '../tasks';
import { AgentNotesPreview } from './contributions/specification-work/AgentNotesPreview';
import { TaskNotesSection } from './contributions/task-work/TaskNotesSection';

function SpecificationAgentNotes({ specId, data }: SpecificationWorkSectionContext) {
  // Task and Session titles from the workspace the Overview already read: no read per Task.
  const names = useMemo(
    () => ({
      taskTitles: new Map(
        data.taskGroups.flatMap((group) =>
          group.tasks.map((task): [string, string] => [task.id, task.title]),
        ),
      ),
      sessionTitles: new Map(
        data.sessions.map((session): [string, string] => [session.id, session.title]),
      ),
    }),
    [data.taskGroups, data.sessions],
  );

  return <AgentNotesPreview specId={specId} names={names} />;
}

export const notesUiModule: UiModule = {
  id: 'specflow.notes',
  contributions: [
    contributeTo(specificationWorkSections, {
      id: 'specflow.notes.summary',
      // In Secondary, after Documents and Documentation: notes are what agents observed while
      // working. The section renders nothing until a note exists.
      slot: 'context',
      Component: SpecificationAgentNotes,
    }),
    contributeTo(taskWorkSections, {
      id: 'specflow.notes.task',
      // The Task screen's Notes: the notes about this Task; nothing while it has none.
      Component: TaskNotesSection,
    }),
  ],
};
