import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { InformationList, TooltipProvider } from '@nevo/ui';
import { useApplicationCollection } from '../../../../app/navigation/ApplicationLocation';
import { productIcons } from '../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { checkoutBusyOf } from '../../decisions/decisionRequests';
import { NoteRow } from '../../page/NoteRow';
import { previewNotes, viewOf } from '../../page/noteEntries';
import { useNoteText, type NoteNames } from '../../page/useNoteText';
import { attentionCount } from '../attentionCount';
import { useAgentNotes } from '../../read-model';
import { useSpecificationActions } from '../../../tasks/read-model';

/**
 * Agent notes on the Specification Overview (#350 S2): how many need the owner's attention, and at
 * most three notes in the list's order, each opening its note on the Notes page; All notes opens the
 * page (on Needs attention when a note needs it, else on All). No disclosure and no actions here: a
 * decision request is the Specification's own attention item, a workflow `notes` gate is shown in
 * NOW. Without notes (or while they cannot be read) the section renders nothing, so it leaves no
 * band.
 */
export function AgentNotesPreview({
  specId,
  names,
}: {
  readonly specId: string;
  /** The Specification's Task and Session titles, as the Overview already holds them. */
  readonly names: NoteNames;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const text = useNoteText(names);
  const { entries, counts } = useAgentNotes(specId);
  const actions = useSpecificationActions(specId).data;
  const specEnded = actions?.position.kind === 'terminal';
  if (entries.length === 0) {
    return null;
  }

  const title = t('agentNotes.title');

  return (
    <WorkspaceSection aria-labelledby="agent-notes-heading" data-agent-notes-preview="">
      <WorkspaceSection.Header
        id="agent-notes-heading"
        headingTag="h2"
        title={title}
        icon={productIcons.note.collection}
        count={attentionCount(t, counts.attention, entries.length)}
        viewAll={{
          label: t('agentNotes.preview.all'),
          onPress: () =>
            void navigate({
              to: '/specs/$specId/notes',
              params: { specId },
              search: { collection, ...(counts.attention > 0 ? {} : { show: 'all' as const }) },
            }),
        }}
      />
      <TooltipProvider delayDuration={300}>
        <InformationList aria-labelledby="agent-notes-heading">
          {previewNotes(entries, specEnded).map((entry) => (
            <NoteRow
              key={entry.note.id}
              entry={entry}
              text={text}
              specId={specId}
              specEnded={specEnded}
              held={checkoutBusyOf(actions) !== undefined}
              clampTitle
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
    </WorkspaceSection>
  );
}
