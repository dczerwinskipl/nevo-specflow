import { useId, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Button,
  DescriptionList,
  Icon,
  MarkdownDocument,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Timeline,
  Typography,
  cn,
  type IconGlyph,
  type StatusTone,
} from '@nevo/ui';
import {
  isOwnerNoteSource,
  type AgentNoteEntry,
  type AgentNoteEvent,
  type AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMarkdownLabels } from '../../../i18n/useMarkdownLabels';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection, workspaceSectionDivider } from '../../../shared/workspace-section';
import { useOpenSession } from '../../tasks/execution/agent/useOpenSession';
import { CheckoutBusyNote } from '../decisions/CheckoutBusyNote';
import { NoteActions } from './NoteActions';
import type { DecisionActionKind, NoteActionKind } from './noteActionKinds';
import { NoteTaskLink } from './NoteNextLine';
import { closingEvent, inTasks, isConflict, noteNext, type NoteNext } from './noteEntries';
import { refText, type NoteText } from './useNoteText';
import {
  carrierNoteText,
  decidingHeld,
  ownerMoveOf,
  startsAskingAgent,
  type InterruptedResolution,
} from '../read-model';
import { interruptedSentence, interruptedStatus } from './interruptedMark';
import {
  decisionEvents,
  decisionPhaseOf,
  givenBackBy,
  isGiveBack,
  isOpenDecision,
  type CheckoutBusy,
  questionOf,
} from '../decisions/decisionRequests';

type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4';
type SectionTag = Exclude<HeadingTag, 'h1'>;

const below = (tag: HeadingTag): SectionTag => (tag === 'h1' ? 'h2' : tag === 'h2' ? 'h3' : 'h4');

const nextTone = {
  decide: 'attention',
  'came-back': 'neutral',
  new: 'neutral',
  executing: 'info',
  working: 'info',
  waiting: 'info',
  postponed: 'info',
  'left-open': 'neutral',
  done: 'success',
  outside: 'neutral',
  rejected: 'neutral',
} as const satisfies Record<NoteNext, StatusTone>;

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
 * what happens next, title); where it was found (the Session, with the Task, step and attempt) and
 * when; why it came back or that it was changed in two places with outcomes that disagree; what the
 * owner can do (on an ended Specification: why nothing can be changed); then the Tasks it is given to, or
 * how it was postponed or closed, before the observation; the places it names; and its history once
 * it has changed since it was recorded (Recorded alone repeats the facts above). The closing reason
 * is shown once, in Resolution; its History entry names who.
 */
export function NoteDetails({
  entry,
  text,
  specId,
  titleAs = 'h3',
  specEnded = false,
  onAction,
  onCreateTasks,
  busy,
  starting = false,
  onDecisionAction,
  commitNote,
  interrupted,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly specId: string;
  /** The note title's level: `h3` under the split pane's "Note" (h2), `h1` on a stacked screen. */
  readonly titleAs?: HeadingTag;
  /** The Specification has ended: no actions, one line saying why. */
  readonly specEnded?: boolean;
  readonly onAction: (kind: NoteActionKind) => void;
  /** New Tasks for this note, when the workflow can go to the step that drafts them. */
  readonly onCreateTasks?: () => void;
  /** An agent Turn holds the Specification's checkout: every owner write of a note is refused. */
  readonly busy?: CheckoutBusy;
  /** The agent that carries out its decision is being started. */
  readonly starting?: boolean;
  /** Decide / Change decision, Requires decision, Run with agent (#328 S2). */
  readonly onDecisionAction?: (kind: DecisionActionKind) => void;
  /** What the owner's commit after a change of this note left to say, under its actions. */
  readonly commitNote?: ReactNode;
  /** Decided by an attempt the owner interrupted (ADR 0036, c1-design §6a): what backs it. */
  readonly interrupted?: InterruptedResolution;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMarkdownLabels();
  const collection = useApplicationCollection();
  const filesHeading = useId();
  const { note, state, events } = entry;
  const sectionAs = below(titleAs);
  const closedBy = closingEvent(entry);
  // The escalation recorded with the note (the Engine's link by id, never by time).
  const raisedWith = state.decision?.raisedWith;
  const conflict = isConflict(entry);
  const conflictHeads = conflict
    ? (state.diverged?.heads ?? []).flatMap((head) =>
        events.filter((event) => event.id === head.eventId),
      )
    : [];
  const linkClassName =
    'text-content-link underline-offset-2 hover:underline [overflow-wrap:anywhere]';
  const taskLink = (taskId: string, storedTitle?: string) => (
    <NoteTaskLink specId={specId} taskId={taskId} title={text.taskName(taskId, storedTitle)} />
  );
  const writesHeld = busy !== undefined;
  const situation = { specEnded, held: writesHeld };
  const next = noteNext(entry, situation);
  // A closed note names the Task it is about; an open one names the Tasks it is given to instead.
  const about = next === 'done' || next === 'rejected' ? state.target.taskId : undefined;
  const cameBack = specEnded ? undefined : state.attention?.reason;
  // The Task the note was given to and that no longer handles it; its agent may have said why. A
  // decision request that a Task gave back waits for the decision, and says so too.
  const declined = cameBack ? state.declined : undefined;
  // A decision request given to a Task comes back for the decision, not for the Task's reason.
  const lost = declined
    ? undefined
    : cameBack?.startsWith('task-')
      ? (state.reopened ?? state.fallback)
      : cameBack === 'decision-requested'
        ? state.reopened
        : undefined;
  // An agent of the Specification gave the owner's decision back instead of carrying it out.
  const givenBack = specEnded ? undefined : givenBackBy(entry);
  const question = questionOf(entry);
  const source = text.sourceDetail(note, about);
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
      case 'plan':
        return t('agentNotes.history.planned', {
          tasks: new Intl.ListFormat(i18n.language).format(
            change.taskIds.map((id, index) => text.taskName(id, change.taskTitles[index])),
          ),
        });
      case 'postpone':
        return t(`agentNotes.history.postponed.${change.until}`);
      case 'escalate':
        return t(
          isGiveBack(entry, event)
            ? 'agentNotes.decision.history.givenBack'
            : 'agentNotes.decision.history.escalated',
        );
      case 'decide':
        return decisionTitle(event);
    }
  };

  const byLine = (event: AgentNoteEvent) =>
    t('agentNotes.page.byAt', { author: text.author(event.author), time: text.time(event.at) });
  const closed = (next === 'done' || next === 'rejected') && closedBy !== undefined;
  const decision = state.decision;
  const phase = decisionPhaseOf(entry, specEnded);
  const openDecision = isOpenDecision(phase);
  // What the badge says of it: nothing on a note the Specification ended with.
  const unsure = phase || next === 'left-open' ? undefined : interrupted;
  const decided = decisionEvents(entry);
  // Who carries out the decision in force, as the Runtime says it.
  const carrier = phase === 'awaiting-execution' ? decision?.carrier : undefined;
  // Deciding it may be possible while an agent works; every other change of the note is not.
  const decideHeld = decidingHeld(decision, writesHeld);
  const move = ownerMoveOf(carrier, writesHeld, decideHeld);
  // The Session of the agent that ended without carrying the decision out.
  const endedSession = carrier?.kind === 'owner' ? carrier.sessionId : undefined;
  const openSession = useOpenSession();
  const decisionTitle = (event: AgentNoteEvent) =>
    event.change.kind === 'decide' && event.change.route.kind === 'return'
      ? t('agentNotes.decision.history.decidedReturn', {
          step: event.change.stepTitle ?? event.change.route.step,
        })
      : t('agentNotes.decision.history.decidedInPlace');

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
  const unverified = interrupted ? (
    <Typography
      as="p"
      variant="body-sm"
      className="text-status-attention"
      data-note-interrupted={interrupted.work}
    >
      {interruptedSentence(t, interrupted)}
    </Typography>
  ) : null;
  const resolution = closed ? (
    <Section title={t('agentNotes.page.resolution')} as={sectionAs}>
      {unverified}
      <ResolutionDetails event={closedBy} text={text} taskLink={taskLink} byLine={byLine} />
    </Section>
  ) : null;

  const waits = (held: boolean) =>
    held
      ? { disabled: true, description: t('agentNotes.decision.carrier.whenFinished') }
      : { disabled: false };
  const actionMenu = (align: 'start' | 'end') => (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <Button
          size="sm"
          variant="secondary"
          // A decided request says in the menu why nothing in it can be used now.
          disabled={decideHeld && phase === 'awaiting-owner'}
          aria-label={t('agentNotes.decision.moreActions')}
        >
          <Icon name="ellipsis" size="sm" />
        </Button>
      </MenuTrigger>
      <MenuContent align={align}>
        {phase === 'awaiting-execution' && move !== 'change' ? (
          <MenuItem {...waits(decideHeld)} onSelect={() => onDecisionAction?.('decide')}>
            {t('agentNotes.decision.changeDecision')}
          </MenuItem>
        ) : null}
        <MenuItem {...waits(writesHeld)} onSelect={() => onAction('resolve')}>
          {t('agentNotes.actions.resolve')}
        </MenuItem>
        <MenuItem {...waits(writesHeld)} onSelect={() => onAction('reject')}>
          {t('agentNotes.actions.reject')}
        </MenuItem>
        {endedSession && openSession ? (
          <MenuItem onSelect={() => openSession(endedSession)}>
            {t('workflowExecution.nowGrammar.openSession')}
          </MenuItem>
        ) : null}
      </MenuContent>
    </Menu>
  );
  // What the owner does next with the request; none while an agent carries the decision out by itself.
  const lead =
    specEnded || !openDecision ? undefined : phase === 'awaiting-owner' ? (
      <Button
        size="sm"
        variant={decideHeld ? 'secondary' : 'primary'}
        disabled={decideHeld}
        onClick={() => onDecisionAction?.('decide')}
      >
        {t('agentNotes.decision.decide')}
      </Button>
    ) : move === 'change' ? (
      <Button size="sm" onClick={() => onDecisionAction?.('decide')}>
        {t('agentNotes.decision.changeDecision')}
      </Button>
    ) : move === 'start' ? (
      <Button
        size="sm"
        variant={starting ? 'secondary' : 'primary'}
        disabled={starting}
        aria-busy={starting}
        onClick={() => onDecisionAction?.('run')}
      >
        {starting
          ? t('workflowExecution.agent.submitting')
          : t(
              // Three dots only where the agent choice opens first.
              startsAskingAgent(entry)
                ? 'workflowExecution.agent.submit'
                : 'workflowExecution.nowGrammar.runWithAgent',
            )}
      </Button>
    ) : carrier?.kind === 'session' && openSession ? (
      <Button
        size="sm"
        variant={carrier.state === 'asks' ? 'primary' : 'secondary'}
        onClick={() => openSession(carrier.sessionId)}
      >
        {t('workflowExecution.nowGrammar.openSession')}
      </Button>
    ) : undefined;
  const menuInHeader = !specEnded && openDecision && lead === undefined;
  const carrierText = carrier && carrierNoteText(t, { carrier, held: writesHeld });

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
            {decision ? (
              <span className="inline-flex items-center gap-1.5" data-decision-marker="">
                <span aria-hidden="true">·</span>
                <Icon name={productIcons.decisionRequest} size="sm" />
                {t('agentNotes.decision.marker')}
              </span>
            ) : null}
            <Badge tone={unsure ? 'attention' : nextTone[next]}>
              {phase && phase !== 'settled'
                ? t(
                    `agentNotes.decision.phase.${carrier?.kind === 'session' ? carrier.state : phase}`,
                  )
                : unsure
                  ? interruptedStatus(t, text.status(entry, situation), unsure)
                  : text.status(entry, situation)}
            </Badge>
            {menuInHeader ? <span className="ml-auto">{actionMenu('end')}</span> : null}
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
          {about ? (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('agentNotes.page.relatedTo')}</DescriptionList.Term>
              <DescriptionList.Detail>{taskLink(about)}</DescriptionList.Detail>
            </DescriptionList.Item>
          ) : null}
          <DescriptionList.Item>
            <DescriptionList.Term>
              {t(
                isOwnerNoteSource(note.source)
                  ? 'agentNotes.page.recordedBy'
                  : 'agentNotes.page.foundIn',
              )}
            </DescriptionList.Term>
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

        {declined ? (
          <Alert role="status" tone="info" title={t('agentNotes.cameBack.task-declined.title')}>
            <Typography as="p" variant="body-sm">
              {taskLink(declined.taskId, declined.taskTitle)}
            </Typography>
            <Reason text={declined.reason} />
          </Alert>
        ) : givenBack?.change.kind === 'escalate' ? (
          <Alert role="status" tone="info" title={t('agentNotes.cameBack.decision.title')}>
            <Typography as="p" variant="body-sm">
              {text.author(givenBack.author)}
            </Typography>
            <Reason text={givenBack.change.reason} />
          </Alert>
        ) : lost ? (
          <Alert role="status" tone="info" title={t(`agentNotes.cameBack.${lost.reason}.title`)}>
            <Typography as="p" variant="body-sm">
              {/* A removed Task has no page. */}
              {lost.reason === 'task-removed'
                ? text.taskName(lost.taskId, lost.taskTitle)
                : taskLink(lost.taskId, lost.taskTitle)}
            </Typography>
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t(`agentNotes.cameBack.${lost.reason}.body`)}
            </Typography>
          </Alert>
        ) : cameBack === 'postponed-due' ? (
          <Alert role="status" tone="info" title={t('agentNotes.cameBack.postponed-due.title')}>
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('agentNotes.cameBack.postponed-due.body')}
            </Typography>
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

        {/* Two decisions merged from two places: neither is in force, the owner decides again. */}
        {decision?.conflict && openDecision ? (
          <Alert role="status" tone="attention" title={t('agentNotes.conflict.title')}>
            <Typography as="p" variant="body-sm">
              {t('agentNotes.decision.conflict.body')}
            </Typography>
            <ul className="grid gap-1 text-body-sm">
              {events
                .filter((event) => decided.get(event.id) === 'conflicted')
                .map((event) => (
                  <li key={event.id} className="[overflow-wrap:anywhere]">
                    <span className="text-content-primary">{decisionTitle(event)}</span>
                    <span className="text-content-secondary">
                      {' · '}
                      {event.change.kind === 'decide' ? decisionText(t, event.change) : null}
                    </span>
                  </li>
                ))}
            </ul>
          </Alert>
        ) : null}

        {/*
          The checkout is held by an agent Turn: why nothing below can be used, before it is. A
          request that is decided, or can be decided now, says it at the action itself.
        */}
        {busy && !specEnded && phase !== 'awaiting-execution' && decideHeld ? (
          <CheckoutBusyNote busy={busy} />
        ) : null}

        {carrierText ? (
          <Typography as="p" variant="body-md" data-decision-carrier={carrier?.kind}>
            {carrierText}
          </Typography>
        ) : null}

        {specEnded ? (
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {t('agentNotes.actions.specificationEnded')}
          </Typography>
        ) : openDecision ? (
          lead ? (
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label={t('agentNotes.actions.label')}
            >
              {lead}
              {actionMenu('start')}
            </div>
          ) : null
        ) : (
          <NoteActions
            entry={entry}
            disabled={writesHeld}
            onAction={onAction}
            {...(onCreateTasks ? { onCreateTasks } : {})}
            {...(onDecisionAction ? { onDecisionAction } : {})}
          />
        )}

        {commitNote}
      </div>

      {/* A closed note answers "how was it handled" first (owner, 2026-12-10). */}
      {resolution}
      {inTasks(next) && state.plan ? (
        <Section
          title={t('agentNotes.plan.title', { count: state.plan.tasks.length })}
          as={sectionAs}
        >
          {unverified}
          <ul className="grid gap-2 text-body-sm">
            {state.plan.tasks.map((task) => (
              <li key={task.taskId} className="grid min-w-0 gap-0.5">
                <span className="[overflow-wrap:anywhere]">
                  {taskLink(task.taskId, task.taskTitle)}
                </span>
                <span className="text-content-secondary first-letter:uppercase">
                  {task.handled
                    ? t('agentNotes.next.part.handled')
                    : `${t(`agentNotes.next.part.${task.inWork ? 'in-work' : 'not-started'}`)} · ${t(
                        `agentNotes.next.progress.${task.progress}`,
                      )}`}
                </span>
              </li>
            ))}
          </ul>
          <Typography as="p" variant="body-sm" className="text-content-muted">
            {t('agentNotes.plan.help', { count: state.plan.tasks.length })}
          </Typography>
        </Section>
      ) : null}
      {state.postponed && (next === 'postponed' || next === 'outside') ? (
        <Section title={text.status(entry, situation)} as={sectionAs}>
          {state.postponed.reason ? <Reason text={state.postponed.reason} /> : null}
          <Typography as="p" variant="body-sm" className="text-content-muted">
            {t(`agentNotes.postponedHelp.${state.postponed.until}`)}
          </Typography>
        </Section>
      ) : null}
      {/* What is to be decided, or what was decided, before the observation. */}
      {decision && (question || decision.current || decision.escalation?.recommendedReturn) ? (
        <Section title={t('agentNotes.decision.section')} as={sectionAs}>
          <DecisionDetails entry={entry} text={text} />
        </Section>
      ) : null}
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
            {/* A note recorded as a decision request (agent or owner): one entry, its creation. */}
            {raisedWith !== undefined ? null : (
              <Timeline.Item>
                <Timeline.Marker tone="neutral" />
                <Timeline.Content
                  title={t('agentNotes.history.recorded')}
                  time={text.time(note.createdAt)}
                />
              </Timeline.Item>
            )}
            {events.map((event) => {
              const creation = event.id === raisedWith;
              const decidedAs = decided.get(event.id);
              const muted = decidedAs !== undefined && decidedAs !== 'current';

              return (
                <Timeline.Item key={event.id}>
                  <Timeline.Marker
                    tone={
                      conflictHeads.some((head) => head.id === event.id) ||
                      decidedAs === 'conflicted'
                        ? 'attention'
                        : 'neutral'
                    }
                  />
                  {/* Who and why at the page's 12 px, as the Task history's entries. */}
                  <Timeline.Content
                    title={creation ? t('agentNotes.decision.history.created') : changeTitle(event)}
                    time={text.time(event.at)}
                  >
                    <div className="grid min-w-0 gap-1">
                      <Typography as="p" variant="body-sm" className="text-content-secondary">
                        {text.author(event.author)}
                        {decidedAs === 'superseded'
                          ? ` · ${t('agentNotes.decision.superseded')}`
                          : decidedAs === 'given-back'
                            ? ` · ${t('agentNotes.decision.givenBack')}`
                            : decidedAs === 'conflicted'
                              ? ` · ${t('agentNotes.decision.history.conflicted')}`
                              : null}
                      </Typography>
                      {event.change.kind === 'escalate' &&
                      event.change.recommendedReturn !== undefined ? (
                        <Typography as="p" variant="body-sm" className="text-content-secondary">
                          {t('agentNotes.decision.history.recommended', {
                            step: event.change.stepTitle ?? event.change.recommendedReturn,
                          })}
                        </Typography>
                      ) : null}
                      {/* The decision in force is in Decision; a replaced one keeps its words here. */}
                      {event.change.kind === 'decide' && muted ? (
                        <div className="text-content-muted">
                          <Reason text={decisionText(t, event.change)} />
                        </div>
                      ) : null}
                      {event.change.kind !== 'decide' &&
                      event.id !== question?.id &&
                      event.id !== givenBack?.id &&
                      event.change.reason &&
                      !(closed && event.id === closedBy?.id) &&
                      event.id !== state.postponed?.eventId ? (
                        <Reason text={event.change.reason} />
                      ) : null}
                    </div>
                  </Timeline.Content>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </Section>
      ) : null}
    </article>
  );
}

/** The decision in words: one left to the agent is stored with an instruction for that agent. */
const decisionText = (
  t: TFunction,
  { answer, instruction }: { readonly answer?: string; readonly instruction: string },
) => (answer === 'delegated' ? t('agentNotes.decision.delegated') : instruction);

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

/**
 * A decision request's Decision section: what is to be decided first; while it waits for the owner,
 * the agent's recommendation; once decided, the instruction in force and its route (a return is applied
 * with the decision, so it is a fact with its time). Who carries it out is said with the actions.
 */
function DecisionDetails({
  entry,
  text,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
}) {
  const { t } = useTranslation();
  const decision = entry.state.decision!;
  const { escalation, current } = decision;
  const recommended = escalation?.recommendedReturn;
  const recommendation =
    typeof escalation?.recommendation === 'object' ? escalation.recommendation : undefined;
  const question = questionOf(entry);

  return (
    <DescriptionList layout="aligned" className="text-body-sm" data-decision-details="">
      {question?.change.kind === 'escalate' ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.decision.toDecide')}</DescriptionList.Term>
          <DescriptionList.Detail>
            <Reason text={question.change.reason} />
          </DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
      {(recommended || recommendation) && !current ? (
        <DescriptionList.Item>
          <DescriptionList.Term>{t('agentNotes.decision.recommended')}</DescriptionList.Term>
          <DescriptionList.Detail>
            {recommendation ? (
              <>
                <Reason text={recommendation.text} />
                <div className="mt-1 [&_p]:text-content-muted" data-recommendation-reason="">
                  <Reason text={recommendation.reason} />
                </div>
              </>
            ) : null}
            {recommended
              ? t('agentNotes.decision.returnTo', { step: recommended.title ?? recommended.step })
              : null}
          </DescriptionList.Detail>
        </DescriptionList.Item>
      ) : null}
      {current ? (
        <>
          <DescriptionList.Item>
            <DescriptionList.Term>{t('agentNotes.decision.yourDecision')}</DescriptionList.Term>
            <DescriptionList.Detail className="font-medium text-content-primary [&_p]:text-content-primary">
              <Reason text={decisionText(t, current)} />
            </DescriptionList.Detail>
          </DescriptionList.Item>
          <DescriptionList.Item>
            <DescriptionList.Term>{t('agentNotes.decision.route')}</DescriptionList.Term>
            <DescriptionList.Detail className="text-content-secondary">
              {current.route.kind === 'return'
                ? t('agentNotes.decision.returnedTo', {
                    step: current.route.title ?? current.route.step,
                    time: text.time(current.at),
                  })
                : t('agentNotes.decision.inPlace')}
            </DescriptionList.Detail>
          </DescriptionList.Item>
        </>
      ) : null}
    </DescriptionList>
  );
}
