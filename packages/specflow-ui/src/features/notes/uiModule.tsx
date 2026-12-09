import { useMemo } from 'react';
import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationWorkSections, type SpecificationWorkSectionContext } from '../specs';
import { AgentNotesSection } from './contributions/specification-work/AgentNotesSection';

function SpecificationAgentNotes({ specId, data }: SpecificationWorkSectionContext) {
  // Task titles from the workspace the Overview already read: no read per Task.
  const taskTitles = useMemo(
    () =>
      new Map(
        data.taskGroups.flatMap((group) =>
          group.tasks.map((task): [string, string] => [task.id, task.title]),
        ),
      ),
    [data.taskGroups],
  );

  return <AgentNotesSection specId={specId} taskTitles={taskTitles} />;
}

export const notesUiModule: UiModule = {
  id: 'specflow.notes',
  contributions: [
    contributeTo(specificationWorkSections, {
      id: 'specflow.notes.summary',
      // With the work itself, after Tasks: notes are what agents observed while doing it. The
      // section renders nothing until a note exists.
      slot: 'main',
      Component: SpecificationAgentNotes,
    }),
  ],
};
