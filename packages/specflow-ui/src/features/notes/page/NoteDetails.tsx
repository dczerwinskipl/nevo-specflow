import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Button,
  DescriptionList,
  Icon,
  MarkdownDocument,
  Timeline,
  Typography,
  type StatusTone,
} from '@nevo/ui';
import type { AgentNoteRef } from '@nevo/specflow-contracts/documents';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMarkdownLabels } from '../../../i18n/useMarkdownLabels';
import { productIcons } from '../../../shared/product-icons';
import type { AgentNoteEntry, AgentNoteEvent, AgentNoteResolutionKind } from './noteEntries';
import { refText, type NoteText } from './useNoteText';

export type NoteActionKind = 'resolve' | 'reject' | 'reopen' | 'retarget';

export interface NoteActionRequest {
  readonly kind: NoteActionKind;
  readonly noteId: string;
  /** Mock: Resolve opened with this kind already chosen (the Task picker story). */
  readonly resolution?: AgentNoteResolutionKind;
}

type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4';

const below = (tag: HeadingTag): HeadingTag => (tag === 'h1' ? 'h2' : tag === 'h2' ? 'h3' : 'h4');

function statusTone(entry: AgentNoteEntry): StatusTone {
  if (entry.state.diverged || entry.state.reopenedBy) {
    return 'attention';
  }

  return entry.state.status === 'done'
    ? 'success'
    : entry.state.status === 'open'
      ? 'info'
      : 'neutral';
}

function Refs({ refs, label }: { readonly refs: readonly AgentNoteRef[]; readonly label: string }) {
  return (
    <ul aria-label={label} className="grid gap-0.5 text-body-sm text-content-secondary">
      {refs.map((ref) => (
        <li key={refText(ref)} className="font-mono [overflow-wrap:anywhere]">
          {refText(ref)}
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  as,
  children,
}: {
  readonly title: string;
  readonly as: HeadingTag;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid min-w-0 gap-2">
      <Typography as={as} variant="label-md" className="text-content-primary">
        {title}
      </Typography>
      {children}
    </section>
  );
}

/**
 * A note's details (#350 S2, MOCK): what it is and its state, why it needs handling again (P2) or
 * that it changed in two places (P5), what the owner can do (on an ended Specification: why nothing
 * can be changed), the observation, what it is about and where it comes from, how it was closed,
 * and its history. The closing reason is shown once, in Resolution; its History entry names who.
 */
export function NoteDetails({
  entry,
  text,
  specId,
  titleAs = 'h3',
  specEnded = false,
  onAction,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly specId: string;
  /** The note title's level: `h3` under the split pane's "Note" (h2), `h1` on a stacked screen. */
  readonly titleAs?: HeadingTag;
  /** The Specification has ended: no actions, one line saying why. */
  readonly specEnded?: boolean;
  readonly onAction: (request: NoteActionRequest) => void;
}) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();
  const collection = useApplicationCollection();
  const { note, state, events } = entry;
  const sectionAs = below(titleAs);
  const taskLink = (taskId: string) => (
    <Link
      to="/specs/$specId/tasks/$taskId"
      params={{ specId, taskId }}
      search={{ collection }}
      className="text-content-link underline-offset-2 hover:underline [overflow-wrap:anywhere]"
    >
      {text.taskName(taskId)}
    </Link>
  );
  const action = (kind: NoteActionKind) => () => onAction({ kind, noteId: note.id });
  const changeTitle = (event: AgentNoteEvent) => {
    const { change } = event;
    switch (change.kind) {
      case 'resolve':
        return t('agentNotes.history.resolved', { resolution: text.resolution(change.resolution) });
      case 'reject':
        return t('agentNotes.history.rejected');
      case 'reopen':
        return t('agentNotes.history.reopened');
      case 'retarget':
        return t('agentNotes.history.retargeted', { target: text.target(change.taskId) });
    }
  };

  const byLine = (event: AgentNoteEvent) =>
    t('agentNotes.page.byAt', { author: text.author(event.author), time: text.time(event.at) });

  return (
    <article
      className="grid min-w-0 max-w-content-standard gap-6 px-4 py-5 sm:px-6 sm:py-6"
      data-note-details={note.id}
    >
      <header className="grid min-w-0 gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-body-sm text-content-secondary">
          <Icon
            name={note.kind === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
            size="sm"
          />
          <span>{text.kind(note)}</span>
          <Badge tone={statusTone(entry)}>{text.status(entry)}</Badge>
        </div>
        <Typography
          as={titleAs}
          variant="title-md"
          className="text-content-primary [overflow-wrap:anywhere]"
        >
          {note.title}
        </Typography>
      </header>

      {state.reopenedBy && state.closedBy ? (
        <Alert role="status" tone="attention" title={t('agentNotes.reopened.title')}>
          <Typography as="p" variant="body-sm">
            {t(
              state.reopenedBy.reason === 'task-cancelled'
                ? 'agentNotes.reopened.cancelled'
                : 'agentNotes.reopened.removed',
              { task: text.taskName(state.reopenedBy.taskId) },
            )}
          </Typography>
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {t('agentNotes.reopened.was', {
              resolution:
                state.closedBy.change.kind === 'resolve'
                  ? text.resolution(state.closedBy.change.resolution)
                  : '',
              by: byLine(state.closedBy),
            })}
          </Typography>
        </Alert>
      ) : null}

      {state.diverged ? (
        <Alert role="status" tone="attention" title={t('agentNotes.conflict.title')}>
          <Typography as="p" variant="body-sm">
            {t('agentNotes.conflict.body')}
          </Typography>
          <ul className="grid gap-1 text-body-sm">
            {state.diverged.map((event) => (
              <li key={event.id} className="[overflow-wrap:anywhere]">
                <span className="text-content-primary">{changeTitle(event)}</span>
                <span className="text-content-secondary"> · {byLine(event)}</span>
              </li>
            ))}
          </ul>
          <Typography as="p" variant="body-sm">
            {t('agentNotes.conflict.decision')}
          </Typography>
        </Alert>
      ) : null}

      {specEnded ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('agentNotes.actions.specificationEnded')}
        </Typography>
      ) : (
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={t('agentNotes.actions.label')}
        >
          {state.status === 'open' ? (
            <>
              <Button size="sm" onClick={action('resolve')}>
                {t('agentNotes.actions.resolve')}
              </Button>
              <Button size="sm" variant="secondary" onClick={action('reject')}>
                {t('agentNotes.actions.reject')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={action('reopen')}>
              {t('agentNotes.actions.reopen')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={action('retarget')}>
            {t('agentNotes.actions.retarget')}
          </Button>
        </div>
      )}

      <Section title={t('agentNotes.page.observation')} as={sectionAs}>
        <div className="min-w-0" data-agent-note-body="">
          <MarkdownDocument
            source={note.body}
            labels={labels}
            headingOffset={Number(sectionAs.slice(1)) as 2 | 3 | 4}
            relativeHeadings
            textSize="compact"
            headingSize="compact"
          />
        </div>
        {note.refs.length > 0 ? <Refs refs={note.refs} label={t('agentNotes.refs')} /> : null}
      </Section>

      <DescriptionList layout="aligned" className="text-body-sm">
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.relatedTo')}</DescriptionList.Term>
          <DescriptionList.Detail>
            {state.target.taskId ? taskLink(state.target.taskId) : text.target(undefined)}
          </DescriptionList.Detail>
        </DescriptionList.Item>
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.source')}</DescriptionList.Term>
          <DescriptionList.Detail>{text.source(note)}</DescriptionList.Detail>
        </DescriptionList.Item>
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.recorded')}</DescriptionList.Term>
          <DescriptionList.Detail>{text.time(note.createdAt)}</DescriptionList.Detail>
        </DescriptionList.Item>
      </DescriptionList>

      {state.status !== 'open' && state.closedBy ? (
        <Section title={t('agentNotes.page.resolution')} as={sectionAs}>
          <ResolutionDetails
            event={state.closedBy}
            text={text}
            taskLink={taskLink}
            byLine={byLine}
          />
        </Section>
      ) : null}

      <Section title={t('agentNotes.page.history')} as={sectionAs}>
        <Timeline size="md">
          <Timeline.Item>
            <Timeline.Marker tone="neutral" />
            <Timeline.Content
              title={t('agentNotes.history.recorded')}
              time={text.time(note.createdAt)}
              description={text.source(note)}
            />
          </Timeline.Item>
          {events.map((event) => (
            <Timeline.Item key={event.id}>
              <Timeline.Marker
                tone={
                  state.diverged?.some((fork) => fork.id === event.id) ? 'attention' : 'neutral'
                }
              />
              <Timeline.Content
                title={changeTitle(event)}
                time={text.time(event.at)}
                description={
                  <span className="grid gap-0.5">
                    <span>{text.author(event.author)}</span>
                    {'reason' in event.change &&
                    event.change.reason &&
                    !(state.status !== 'open' && event.id === state.closedBy?.id) ? (
                      <span className="text-content-primary">{event.change.reason}</span>
                    ) : null}
                  </span>
                }
              />
            </Timeline.Item>
          ))}
          {state.reopenedBy ? (
            <Timeline.Item>
              <Timeline.Marker tone="attention" />
              <Timeline.Content
                title={t(
                  state.reopenedBy.reason === 'task-cancelled'
                    ? 'agentNotes.history.taskCancelled'
                    : 'agentNotes.history.taskRemoved',
                  { task: text.taskName(state.reopenedBy.taskId) },
                )}
                time={text.time(state.reopenedBy.at)}
                description={t('agentNotes.history.openAgain')}
              />
            </Timeline.Item>
          ) : null}
        </Timeline>
      </Section>
    </article>
  );
}

function ResolutionDetails({
  event,
  text,
  taskLink,
  byLine,
}: {
  readonly event: AgentNoteEvent;
  readonly text: NoteText;
  readonly taskLink: (taskId: string) => ReactNode;
  readonly byLine: (event: AgentNoteEvent) => string;
}) {
  const { t } = useTranslation();
  const { change } = event;
  if (change.kind !== 'resolve' && change.kind !== 'reject') {
    return null;
  }

  return (
    <DescriptionList layout="aligned" className="text-body-sm">
      <DescriptionList.Item>
        <DescriptionList.Term>{t('agentNotes.page.outcome')}</DescriptionList.Term>
        <DescriptionList.Detail>
          {change.kind === 'resolve'
            ? t('agentNotes.page.outcomeDone', { resolution: text.resolution(change.resolution) })
            : t('agentNotes.status.rejected')}
        </DescriptionList.Detail>
      </DescriptionList.Item>
      <DescriptionList.Item>
        <DescriptionList.Term>{t('agentNotes.page.reason')}</DescriptionList.Term>
        <DescriptionList.Detail className="[overflow-wrap:anywhere]">
          {change.reason}
        </DescriptionList.Detail>
      </DescriptionList.Item>
      {change.kind === 'resolve' && change.taskId ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.task')}</DescriptionList.Term>
          <DescriptionList.Detail>{taskLink(change.taskId)}</DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
      <DescriptionList.Item>
        <DescriptionList.Term>{t('agentNotes.page.by')}</DescriptionList.Term>
        <DescriptionList.Detail>{byLine(event)}</DescriptionList.Detail>
      </DescriptionList.Item>
      {event.commit ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.commit')}</DescriptionList.Term>
          <DescriptionList.Detail className="font-mono">{event.commit}</DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
      {change.refs && change.refs.length > 0 ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.places')}</DescriptionList.Term>
          <DescriptionList.Detail>
            <Refs refs={change.refs} label={t('agentNotes.page.places')} />
          </DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
    </DescriptionList>
  );
}
