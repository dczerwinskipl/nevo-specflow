import { useMemo } from 'react';
import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationWorkSections, type SpecificationWorkSectionContext } from '../specs';
import { AgentNotesPreview } from './contributions/specification-work/AgentNotesPreview';
import { AgentNotesSection } from './contributions/specification-work/AgentNotesSection';
import { useAgentNotesMockSource } from './page/NotesSource';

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

  // Session titles too: a note from a conversation names its Session.
  const sessionTitles = useMemo(
    () => new Map(data.sessions.map((session): [string, string] => [session.id, session.title])),
    [data.sessions],
  );

  // MOCK (#350 S2): a story's notes with their state show the preview; otherwise today's section.
  const mock = useAgentNotesMockSource();
  if (mock) {
    return (
      <AgentNotesPreview
        specId={specId}
        entries={mock.entries}
        names={{ taskTitles, sessionTitles }}
      />
    );
  }

  return (
    <AgentNotesSection specId={specId} taskTitles={taskTitles} sessionTitles={sessionTitles} />
  );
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
