import { useId, type ReactNode } from 'react';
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
  cn,
  type IconGlyph,
  type StatusTone,
} from '@nevo/ui';
import type {
  AgentNoteEntry,
  AgentNoteEvent,
  AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMarkdownLabels } from '../../../i18n/useMarkdownLabels';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection, workspaceSectionDivider } from '../../../shared/workspace-section';
import { closingEvent, isConflict } from './noteEntries';
import { refText, type NoteText } from './useNoteText';

export type NoteActionKind = 'resolve' | 'reject' | 'reopen' | 'retarget';

type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4';
type SectionTag = Exclude<HeadingTag, 'h1'>;

const below = (tag: HeadingTag): SectionTag => (tag === 'h1' ? 'h2' : tag === 'h2' ? 'h3' : 'h4');

/** The words of a fallback reason (`agentNotes.fallback.*`). */
const fallbackKey = {
  'task-removed': 'removed',
  'task-cancelled': 'cancelled',
  'task-finished': 'finished',
} as const satisfies Record<NonNullable<AgentNoteEntry['state']['fallback']>['reason'], string>;

function statusTone(entry: AgentNoteEntry): StatusTone {
  if (isConflict(entry) || entry.state.reopened) {
    return 'attention';
  }

  return entry.state.status === 'done'
    ? 'success'
    : entry.state.status === 'open'
      ? 'info'
      : 'neutral';
}

function Refs({
  refs,
  label,
  labelledBy,
}: {
  readonly refs: readonly AgentNoteRef[];
  readonly label?: string;
  readonly labelledBy?: string;
}) {
  return (
    <ul
      aria-label={label}
      aria-labelledby={labelledBy}
      className="grid gap-0.5 text-body-sm text-content-secondary"
    >
      {refs.map((ref) => (
        <li key={refText(ref)} className="font-mono [overflow-wrap:anywhere]">
          {refText(ref)}
        </li>
      ))}
    </ul>
  );
}

/**
 * A section of the details: the page section of the sibling Task page (its `section-title`, the
 * section divider with 16 px on each side, the 10 px rhythm inside), named by its heading. History
 * carries its icon, whose column lines up with the timeline's markers (as the Activity history).
 */
function Section({
  title,
  as,
  icon,
  headingId,
  children,
}: {
  readonly title: string;
  readonly as: SectionTag;
  readonly icon?: IconGlyph;
  /** The heading's id, when the section's content is labelled by it. */
  readonly headingId?: string;
  readonly children: ReactNode;
}) {
  const ownId = useId();
  const id = headingId ?? ownId;

  return (
    <WorkspaceSection
      ariaLabelledby={id}
      className={cn(workspaceSectionDivider, 'min-w-0 last:pb-0')}
      data-note-section=""
    >
      <WorkspaceSection.Header id={id} title={title} icon={icon} headingTag={as} />
      {children}
    </WorkspaceSection>
  );
}

/**
 * A note's details (#350 S2), read top to bottom as an item the owner manages: what it is (kind,
 * status, title); what it is about, where it was recorded (the Session, with the step and attempt)
 * and when; why it needs handling again (its resolving Task went away, derived at read time, so not
 * a history entry) or that it was changed in two places with outcomes that disagree; what the owner
 * can do (on an ended Specification: why nothing can be changed); then, for a done or rejected note,
 * how it was closed before the observation, else the observation first; the places it names; and
 * its history once it has changed since it was recorded (Recorded alone repeats the facts above).
 * The closing reason is shown once, in Resolution; its History entry names who.
 */
export function NoteDetails({
  entry,
  text,
  specId,
  titleAs = 'h3',
  specEnded = false,
  onAction,
  commitNote,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly specId: string;
  /** The note title's level: `h3` under the split pane's "Note" (h2), `h1` on a stacked screen. */
  readonly titleAs?: HeadingTag;
  /** The Specification has ended: no actions, one line saying why. */
  readonly specEnded?: boolean;
  readonly onAction: (kind: NoteActionKind) => void;
  /** What the owner's commit after a change of this note left to say, under its actions. */
  readonly commitNote?: ReactNode;
}) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();
  const collection = useApplicationCollection();
  const filesHeading = useId();
  const { note, state, events } = entry;
  const sectionAs = below(titleAs);
  const closedBy = closingEvent(entry);
  const conflict = isConflict(entry);
  const conflictHeads = conflict
    ? (state.diverged?.heads ?? []).flatMap((head) =>
        events.filter((event) => event.id === head.eventId),
      )
    : [];
  const linkClassName =
    'text-content-link underline-offset-2 hover:underline [overflow-wrap:anywhere]';
  const taskLink = (taskId: string, storedTitle?: string) => (
    <Link
      to="/specs/$specId/tasks/$taskId"
      params={{ specId, taskId }}
      search={{ collection }}
      className={linkClassName}
    >
      {text.taskName(taskId, storedTitle)}
    </Link>
  );
  const source = text.sourceDetail(note, state.target.taskId);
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
        return t('agentNotes.history.retargeted', { target: text.target(change.targetTaskId) });
    }
  };

  const byLine = (event: AgentNoteEvent) =>
    t('agentNotes.page.byAt', { author: text.author(event.author), time: text.time(event.at) });
  const closed = state.status !== 'open' && closedBy !== undefined;

  const observation = (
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
    </Section>
  );
  const resolution = closed ? (
    <Section title={t('agentNotes.page.resolution')} as={sectionAs}>
      <ResolutionDetails event={closedBy} text={text} taskLink={taskLink} byLine={byLine} />
    </Section>
  ) : null;

  return (
    <article className="grid min-w-0 max-w-content-standard" data-note-details={note.id}>
      {/* The item: what it is, its context, why to act and what can be done, before its content. */}
      <div className="grid min-w-0 gap-4 pb-4">
        <header className="grid min-w-0 gap-1">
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
            variant="title-lg"
            className="text-content-primary [overflow-wrap:anywhere]"
          >
            {note.title}
          </Typography>
        </header>

        <DescriptionList layout="aligned" data-note-context="">
          <DescriptionList.Item>
            <DescriptionList.Term>{t('agentNotes.page.relatedTo')}</DescriptionList.Term>
            <DescriptionList.Detail>
              {state.target.taskId ? taskLink(state.target.taskId) : text.target(undefined)}
            </DescriptionList.Detail>
          </DescriptionList.Item>
          <DescriptionList.Item>
            <DescriptionList.Term>{t('agentNotes.page.source')}</DescriptionList.Term>
            {/* The Session opens where the Specification lists it; else only what recorded it. */}
            {source.session ? (
              <DescriptionList.Detail note={source.detail}>
                <Link
                  to="/sessions/$sessionId"
                  params={{ sessionId: source.session.id }}
                  search={{ collection }}
                  className={linkClassName}
                >
                  {source.session.title}
                </Link>
              </DescriptionList.Detail>
            ) : (
              <DescriptionList.Detail>{source.detail}</DescriptionList.Detail>
            )}
          </DescriptionList.Item>
          <DescriptionList.Item>
            <DescriptionList.Term>{t('agentNotes.page.recorded')}</DescriptionList.Term>
            <DescriptionList.Detail>{text.time(note.createdAt)}</DescriptionList.Detail>
          </DescriptionList.Item>
        </DescriptionList>

        {state.reopened ? (
          <Alert role="status" tone="attention" title={t('agentNotes.reopened.title')}>
            <Typography as="p" variant="body-sm">
              {t(
                state.reopened.reason === 'task-cancelled'
                  ? 'agentNotes.reopened.cancelled'
                  : 'agentNotes.reopened.removed',
                { task: text.taskName(state.reopened.taskId, state.reopened.taskTitle) },
              )}
            </Typography>
            {closedBy?.change.kind === 'resolve' ? (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('agentNotes.reopened.was', {
                  resolution: text.resolution(closedBy.change.resolution),
                  by: byLine(closedBy),
                })}
              </Typography>
            ) : null}
          </Alert>
        ) : null}

        {state.fallback ? (
          <Alert role="status" tone="info" title={t('agentNotes.fallback.title')}>
            <Typography as="p" variant="body-sm">
              {t(`agentNotes.fallback.${fallbackKey[state.fallback.reason]}`, {
                task: text.taskName(state.fallback.taskId, state.fallback.taskTitle),
              })}
            </Typography>
            {specEnded ? null : (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('agentNotes.fallback.next')}
              </Typography>
            )}
          </Alert>
        ) : null}

        {conflict ? (
          <Alert role="status" tone="attention" title={t('agentNotes.conflict.title')}>
            <Typography as="p" variant="body-sm">
              {t('agentNotes.conflict.body')}
            </Typography>
            <ul className="grid gap-1 text-body-sm">
              {conflictHeads.map((event) => (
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
                <Button size="sm" onClick={() => onAction('resolve')}>
                  {t('agentNotes.actions.resolve')}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onAction('reject')}>
                  {t('agentNotes.actions.reject')}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => onAction('reopen')}>
                {t('agentNotes.actions.reopen')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => onAction('retarget')}>
              {t('agentNotes.actions.retarget')}
            </Button>
          </div>
        )}

        {commitNote}
      </div>

      {/* A closed note answers "how was it handled" first (owner, 2026-12-10). */}
      {resolution}
      {observation}

      {note.refs.length > 0 ? (
        <Section title={t('agentNotes.page.sourceFiles')} as={sectionAs} headingId={filesHeading}>
          <Refs refs={note.refs} labelledBy={filesHeading} />
        </Section>
      ) : null}

      {/* Recorded alone repeats the context above: History once the note changed since. */}
      {events.length > 0 ? (
        <Section title={t('agentNotes.page.history')} as={sectionAs} icon={productIcons.history}>
          <Timeline size="md">
            <Timeline.Item>
              <Timeline.Marker tone="neutral" />
              <Timeline.Content
                title={t('agentNotes.history.recorded')}
                time={text.time(note.createdAt)}
              />
            </Timeline.Item>
            {events.map((event) => (
              <Timeline.Item key={event.id}>
                <Timeline.Marker
                  tone={
                    conflictHeads.some((head) => head.id === event.id) ? 'attention' : 'neutral'
                  }
                />
                {/* Who and why at the page's 12 px, as the Task history's entries. */}
                <Timeline.Content title={changeTitle(event)} time={text.time(event.at)}>
                  <div className="grid min-w-0 gap-1">
                    <Typography as="p" variant="body-sm" className="text-content-secondary">
                      {text.author(event.author)}
                    </Typography>
                    {event.change.reason && !(closed && event.id === closedBy?.id) ? (
                      <Reason text={event.change.reason} />
                    ) : null}
                  </div>
                </Timeline.Content>
              </Timeline.Item>
            ))}
          </Timeline>
        </Section>
      ) : null}
    </article>
  );
}

/** A reason an agent or the owner wrote: Markdown, as the sibling screens render free text. */
function Reason({ text }: { readonly text: string }) {
  const labels = useMarkdownLabels();

  return (
    <div className="min-w-0 [overflow-wrap:anywhere]" data-note-reason="">
      <MarkdownDocument source={text} labels={labels} textSize="compact" headingSize="compact" />
    </div>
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
  readonly taskLink: (taskId: string, storedTitle?: string) => ReactNode;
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
        <DescriptionList.Detail>
          <Reason text={change.reason} />
        </DescriptionList.Detail>
      </DescriptionList.Item>
      {change.kind === 'resolve' && change.taskId ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.task')}</DescriptionList.Term>
          <DescriptionList.Detail>
            {taskLink(change.taskId, change.taskTitle)}
          </DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
      <DescriptionList.Item>
        <DescriptionList.Term>{t('agentNotes.page.by')}</DescriptionList.Term>
        <DescriptionList.Detail>{byLine(event)}</DescriptionList.Detail>
      </DescriptionList.Item>
      {change.refs && change.refs.length > 0 ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.page.sourceFiles')}</DescriptionList.Term>
          <DescriptionList.Detail>
            <Refs refs={change.refs} label={t('agentNotes.page.sourceFiles')} />
          </DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
    </DescriptionList>
  );
}
