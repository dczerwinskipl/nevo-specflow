import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationWorkSections, type SpecificationWorkSectionContext } from '../specs';
import { AgentNotesSection } from './contributions/specification-work/AgentNotesSection';

function SpecificationAgentNotes({ specId }: SpecificationWorkSectionContext) {
  return <AgentNotesSection specId={specId} />;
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
