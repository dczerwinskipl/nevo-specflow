import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, InformationList } from '@nevo/ui';
import { useApplicationCollection } from '../../../../app/navigation/ApplicationLocation';
import { productIcons } from '../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { NoteRow } from '../../page/NoteRow';
import { countNotes, previewNotes, type AgentNoteEntry } from '../../page/noteEntries';
import { useNoteText, type NoteNames } from '../../page/useNoteText';

/**
 * Agent notes on the Specification Overview (#350 S2, MOCK): the counts and at most three notes
 * (open ones first, newest first; then the latest closed ones), each opening its note on the Notes
 * page; All notes opens the page (on Open when a note is open). No disclosure and no actions here.
 * Without notes the section renders nothing, as today.
 */
export function AgentNotesPreview({
  specId,
  entries,
  names,
}: {
  readonly specId: string;
  readonly entries: readonly AgentNoteEntry[];
  readonly names: NoteNames;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const text = useNoteText(names);
  if (entries.length === 0) {
    return null;
  }

  const counts = countNotes(entries);
  const title = t('agentNotes.title');

  return (
    <WorkspaceSection aria-labelledby="agent-notes-heading" data-agent-notes-preview="">
      <WorkspaceSection.Header
        id="agent-notes-heading"
        headingTag="h2"
        title={title}
        icon={productIcons.note.collection}
        count={t('agentNotes.preview.counts', { count: counts.open, total: counts.total })}
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void navigate({
                to: '/specs/$specId/notes',
                params: { specId },
                search: { collection, ...(counts.open > 0 ? {} : { status: 'all' as const }) },
              })
            }
          >
            {t('agentNotes.preview.all')}
          </Button>
        }
      />
      <InformationList aria-labelledby="agent-notes-heading">
        {previewNotes(entries).map((entry) => (
          <NoteRow
            key={entry.note.id}
            entry={entry}
            text={text}
            onOpen={(noteId) =>
              void navigate({
                to: '/specs/$specId/notes/$noteId',
                params: { specId, noteId },
                search: {
                  collection,
                  ...(entry.state.status === 'open' ? {} : { status: entry.state.status }),
                },
              })
            }
          />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}
