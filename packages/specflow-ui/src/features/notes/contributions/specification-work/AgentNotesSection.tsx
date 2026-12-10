import { useId, useState } from 'react';
import { InformationList, MarkdownDocument } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import {
  isSessionNoteSource,
  type AgentNote,
  type AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { DisclosureToggle } from '../../../../shared/actions';
import { OperationalRow } from '../../../../shared/operational-list';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { useAgentNotes } from '../../read-model';

const NO_TITLES: ReadonlyMap<string, string> = new Map();

/** `src/a.ts:12-18`: where a note points, as the agent named it. */
function refText(ref: AgentNoteRef): string {
  if (ref.line === undefined) {
    return ref.path;
  }

  return ref.endLine === undefined
    ? `${ref.path}:${ref.line}`
    : `${ref.path}:${ref.line}-${ref.endLine}`;
}

/** A Task's title from the Overview's Tasks; its id when it is not among them (a removed Task). */
function taskName(
  titles: ReadonlyMap<string, string>,
  taskId: string | undefined,
): string | undefined {
  return taskId === undefined ? undefined : (titles.get(taskId) ?? taskId);
}

function NoteDetails({ note }: { readonly note: AgentNote }) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();
  const [expanded, setExpanded] = useState(false);
  const id = useId();

  return (
    <div className="grid min-w-0 justify-items-start gap-1">
      <DisclosureToggle
        expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? t('agentNotes.hideDetails') : t('agentNotes.showDetails')}
      </DisclosureToggle>
      <div id={id} hidden={!expanded} className="grid w-full min-w-0 gap-2">
        {expanded ? (
          <>
            <div className="min-w-0" data-agent-note-body="">
              {/* Under the section's h3 heading: the body's top heading level becomes an h4. */}
              <MarkdownDocument
                source={note.body}
                labels={labels}
                headingOffset={3}
                relativeHeadings
                textSize="compact"
                headingSize="compact"
              />
            </div>
            {note.refs.length > 0 ? (
              <ul
                aria-label={t('agentNotes.refs')}
                className="grid gap-0.5 text-body-sm text-content-secondary"
              >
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
  );
}

/** Where a note comes from: a workflow step's attempt (with its Task), or a conversation. */
function useNoteSource(
  note: AgentNote,
  taskTitles: ReadonlyMap<string, string>,
  sessionTitles: ReadonlyMap<string, string>,
): string {
  const { t } = useTranslation();
  const { source } = note;
  if (isSessionNoteSource(source)) {
    const session = sessionTitles.get(source.sessionId);

    return session
      ? t('agentNotes.source.session', { session })
      : t('agentNotes.source.sessionUntitled');
  }

  const sourceTask = taskName(taskTitles, source.taskId);
  const step = source.stepTitle ?? source.step;
  const attempt = source.attempt;

  return sourceTask
    ? t('agentNotes.source.task', { task: sourceTask, step, attempt })
    : t('agentNotes.source.specification', { step, attempt });
}

function AgentNoteRow({
  note,
  taskTitles,
  sessionTitles,
  now,
}: {
  readonly note: AgentNote;
  readonly taskTitles: ReadonlyMap<string, string>;
  readonly sessionTitles: ReadonlyMap<string, string>;
  readonly now: number;
}) {
  const { t, i18n } = useTranslation();
  const targetTask = taskName(taskTitles, note.target.taskId);
  const kind = note.kind === 'issue' ? t('agentNotes.kind.issue') : t('agentNotes.kind.idea');
  const source = useNoteSource(note, taskTitles, sessionTitles);
  const target = targetTask
    ? t('agentNotes.target.task', { task: targetTask })
    : t('agentNotes.target.specification');
  const time = formatRelativeTime(note.createdAt, now, i18n.language);

  return (
    <OperationalRow
      primary={note.title}
      titleAs="span"
      factsLayout="inline"
      // Short facts like the Sessions rows; where the note comes from and what it is about is the
      // supporting line, which wraps at every width so the step and attempt are never cut.
      compactFacts={time ? [kind, time] : [kind]}
      supporting={`${source} · ${target}`}
      details={<NoteDetails note={note} />}
      dataAttributes={{ 'data-agent-note': note.id }}
    />
  );
}

/**
 * Agent notes on Specification Overview (ADR 0031): the non-blocking observations agents recorded
 * during their attempts or in a conversation about the Specification (an issue outside their Task,
 * an idea), oldest first. Read only: a note has
 * no status and asks for nothing. Rows are the Overview's operational rows (inline facts like the
 * Sessions section); Show details opens the Markdown body and the places it points to. Without
 * notes the section renders nothing, so it leaves no band.
 */
export function AgentNotesSection({
  specId,
  taskTitles,
  sessionTitles = NO_TITLES,
}: {
  readonly specId: string;
  /** The Specification's Task titles by id, as the Overview already holds them. */
  readonly taskTitles: ReadonlyMap<string, string>;
  /**
   * The titles of the Specification's Sessions by id, as the Overview already holds them (a bounded
   * list): a conversation's note names its Session, or no Session when it is not among them.
   */
  readonly sessionTitles?: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  const { notes, total } = useAgentNotes(specId);
  const now = useNow();
  if (notes.length === 0) {
    return null;
  }

  const title = t('agentNotes.title');

  return (
    <WorkspaceSection aria-label={title}>
      <WorkspaceSection.Header title={title} icon={productIcons.agent} count={total} />
      <InformationList>
        {notes.map((note) => (
          <AgentNoteRow
            key={note.id}
            note={note}
            taskTitles={taskTitles}
            sessionTitles={sessionTitles}
            now={now}
          />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}
