import { useId, useState } from 'react';
import { InformationList } from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { AgentNote, AgentNoteRef } from '@nevo/specflow-contracts/notes';
import { DisclosureToggle } from '../../../../shared/actions';
import { OperationalRow } from '../../../../shared/operational-list';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { useAgentNotes } from '../../read-model';

/** `src/a.ts:12-18`: where a note points, as the agent named it. */
function refText(ref: AgentNoteRef): string {
  if (ref.line === undefined) {
    return ref.path;
  }

  return ref.endLine === undefined
    ? `${ref.path}:${ref.line}`
    : `${ref.path}:${ref.line}-${ref.endLine}`;
}

function sourceText(t: TFunction, note: AgentNote): string {
  const { step, attempt, taskId } = note.source;

  return taskId
    ? t('agentNotes.source.task', { task: taskId, step, attempt })
    : t('agentNotes.source.specification', { step, attempt });
}

function targetText(t: TFunction, note: AgentNote): string {
  return note.target.taskId
    ? t('agentNotes.target.task', { task: note.target.taskId })
    : t('agentNotes.target.specification');
}

function AgentNoteRow({ note, now }: { readonly note: AgentNote; readonly now: number }) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const kind = note.kind === 'issue' ? t('agentNotes.kind.issue') : t('agentNotes.kind.idea');
  const time = formatRelativeTime(note.createdAt, now, i18n.language);
  const facts = [kind, sourceText(t, note), targetText(t, note), time].filter(Boolean).join(' · ');

  return (
    <OperationalRow
      primary={note.title}
      titleAs="span"
      supporting={
        <div className="grid min-w-0 justify-items-start gap-1">
          <span className="text-content-muted">{facts}</span>
          <DisclosureToggle
            expanded={expanded}
            aria-controls={detailsId}
            className="pointer-events-auto"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('agentNotes.hideDetails') : t('agentNotes.showDetails')}
          </DisclosureToggle>
          <div id={detailsId} hidden={!expanded} className="grid w-full min-w-0 gap-2">
            {expanded ? (
              <>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-content-primary">
                  {note.body}
                </p>
                {note.refs.length > 0 ? (
                  <ul aria-label={t('agentNotes.refs')} className="grid gap-0.5">
                    {note.refs.map((ref) => (
                      <li key={refText(ref)} className="font-mono [overflow-wrap:anywhere]">
                        {refText(ref)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      }
      dataAttributes={{ 'data-agent-note': note.id }}
    />
  );
}

/**
 * Agent notes on Specification Overview (ADR 0031): the non-blocking observations agents recorded
 * during their attempts (an issue outside their Task, an idea), oldest first. Read only: a note has
 * no status and asks for nothing. Without notes the section renders nothing, so it leaves no band.
 */
export function AgentNotesSection({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const { notes } = useAgentNotes(specId);
  const now = useNow();
  if (notes.length === 0) {
    return null;
  }

  const title = t('agentNotes.title');

  return (
    <WorkspaceSection aria-label={title}>
      <WorkspaceSection.Header title={title} icon={productIcons.agent} count={notes.length} />
      <InformationList>
        {notes.map((note) => (
          <AgentNoteRow key={note.id} note={note} now={now} />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}
