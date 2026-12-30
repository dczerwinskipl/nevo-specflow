import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Icon, InlineNote, Typography, cn } from '@nevo/ui';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { GateList, type GateAction, type GateTaskLink } from './GateList';
import { TextAction } from '../../../shared/actions';
import { tasksWaitText } from './FinishTasksOpen';
import {
  actorLabel,
  agentOfActor,
  attemptLine,
  doneWhen,
  formatWhen,
  waitsForTasks,
  personLabel,
  stepTrack,
  transitionLabel,
  type DoneWhen,
} from './presentation';
import { FindingsRow } from './findings/FindingsRow';
import { LastHandoff } from './progress/LastHandoff';
import { StepProgress } from './progress/StepProgress';
import { handoffView, type HandoffCommit } from './progress/handoffView';
import { StartBlockerLines, type NowLinks } from './StartBlockerLines';
import { useViewer } from './useViewer';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { productIcons } from '../../../shared/product-icons';
import { useAgentTitles } from './agent/modelTitles';
import { NowExecutor } from './NowExecutor';
import { ReadinessLine } from './ReadinessLine';
import { getTaskStatePresentation } from '../read-model';
import { NowRow, nowToneText } from './now/NowRows';
import { CompletionHeldNote } from './now/CompletionHeldNote';
import { decisionsNotShown, doneWhenBeside, type NotesInNeedsYou } from './now/heldNotes';

/**
 * The in-progress status mark of every surface (a Task "In progress" in a list or Depends on): the
 * blue spinner, static under reduced motion. A state mark, never an entity icon.
 */
function ActiveMark() {
  const inProgress = getTaskStatePresentation('in-progress');

  return (
    <span className="mr-1.5 inline-flex h-[1lh] items-center align-top" data-now-active="">
      <Icon
        name={inProgress.icon ?? 'loader'}
        size="sm"
        aria-hidden="true"
        {...(inProgress.iconClassName ? { className: inProgress.iconClassName } : {})}
      />
    </span>
  );
}

/** An icon inside running text: on the text line, no flex box that would shift the line. */
function InlineIcon({ name }: { name: ComponentProps<typeof Icon>['name'] }) {
  return (
    <span className="mr-1 inline-flex h-[1lh] items-center align-top">
      <Icon name={name} size="sm" aria-hidden="true" />
    </span>
  );
}

/**
 * What finishes the active step: its exit gates as an open checklist (neutral: the step is being
 * worked on; the main action is the fix) and, for a Task, the step the work goes to next.
 */
function DoneWhenList({
  done,
  gateActionFor,
  gateDocument,
  gateTask,
}: {
  done: DoneWhen;
  gateActionFor?: (gate: GateStatus) => GateAction | undefined;
  gateDocument?: (gate: GateStatus) => string | undefined;
  gateTask?: GateTaskLink;
}) {
  const { t } = useTranslation();
  const heading = (result?: string) =>
    result
      ? t('workflowExecution.now.doneWhenWith', { result })
      : t('workflowExecution.now.doneWhen');
  // Without gates there is no "Done when" at all (never an empty heading); only "Then".
  const then = done.then ? (
    <p className="flex min-w-0 items-start gap-2 text-body-sm text-content-secondary">
      <span className="flex h-[1lh] shrink-0 items-center">
        <Icon name="arrow-right" size="sm" aria-hidden="true" className="text-content-muted" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {t('workflowExecution.now.then', { step: done.then })}
      </span>
    </p>
  ) : null;

  if (done.groups.length === 0) {
    return <div data-now-then="">{then}</div>;
  }

  return (
    <div className="grid gap-3" data-now-done-when="">
      {done.groups.map((group, index) => (
        <div key={group.result ?? index} className="grid gap-1.5">
          <Typography as="p" variant="label-sm" className="text-content-secondary">
            {heading(group.result)}
          </Typography>
          <GateList
            variant="checklist"
            gates={group.gates}
            label={heading(group.result)}
            actionFor={gateActionFor}
            {...(gateDocument ? { documentFor: gateDocument } : {})}
            {...(gateTask ? { taskLink: gateTask } : {})}
          />
          {index === done.groups.length - 1 ? then : null}
        </div>
      ))}
    </div>
  );
}

/** A step by its title; its id is detail (tooltip). */
function StepTitle({ step }: { step: { readonly id: string; readonly title: string } }) {
  return <span title={step.id}>{step.title || step.id}</span>;
}

export interface NowBlockProps {
  readonly projection: WorkflowActionProjection;
  /** The Specification whose Sessions name the agents (Now names an agent as the history does). */
  readonly specId?: string | undefined;
  readonly headingId: string;
  /** The subject's own status when it changes what can happen now (draft, on hold, abandoned). */
  readonly status?: ReactNode;
  readonly links: NowLinks;
  readonly gateActionFor?: (gate: GateStatus) => GateAction | undefined;
  /** The file name of a gate's document (`findings.md`), when the page knows it. */
  readonly gateDocument?: (gate: GateStatus) => string | undefined;
  /** Opens a draft Task an unmet `drafts` gate names. */
  readonly gateTask?: GateTaskLink;
  /** A transient line just above the actions (a kept finish draft, a post-action notice). */
  readonly note?: ReactNode;
  /**
   * The action row. It is the single attachment point of a later executor choice (Do it myself /
   * Run with agent) on the start action; nothing else in the block changes for it.
   */
  readonly actions?: ReactNode;
  /** Beside its heading: the Workflow inspector entry and the ⋯ menu of other workflow operations. */
  readonly menu?: ReactNode;
  /** Show the latest hand-off (default); the Specification Overview leaves it to the history. */
  readonly showHandoff?: boolean;
  /**
   * Replaces the default waiting lines (the Overview's progress and its work groups). As a function
   * it receives the step's own Needs you row (all Tasks settled: Re-evaluate wait), which then
   * carries the block's actions instead of the action row.
   */
  readonly waitingContent?: ReactNode | ((ownRow: ReactNode | undefined) => ReactNode);
  /**
   * The phase bar (O4 = D): the step's title becomes the block's heading and `content` (the phases,
   * then the Task progress) replaces the step line.
   */
  readonly phase?: { readonly title: string; readonly content: ReactNode };
  /** Last completed (B1): replaces the latest hand-off, after the actions. */
  readonly lastCompleted?: ReactNode;
  /**
   * The Specification's work groups away from its wait step (at the wait step they are inside
   * `waitingContent`), and after the position's supporting lines at any other step.
   */
  readonly activeWorks?: ReactNode;
  /**
   * The notes and note files the block's Needs you rows show: "Done when" and the refusal over
   * decision requests do not name them again.
   */
  readonly notesInNeedsYou?: NotesInNeedsYou | undefined;
  /** A line under the position's title (an abandonment's reason). */
  readonly titleNote?: ReactNode;
  /** What goes on now, in place of where the workflow stands: the closing of a Specification. */
  readonly state?: ReactNode;
  /** A summary under the position (a terminal Specification's Tasks). */
  readonly summary?: ReactNode;
  /** A start was sent and its new position is not read yet: say so instead of "Ready to start". */
  readonly starting?: boolean;
  /**
   * The subject is on hold: the block says so first ("On hold", then the reason) and where the
   * workflow stands becomes the quiet line under it ("Not started · First step · Implement").
   */
  readonly hold?: { readonly reason?: string };
  /**
   * Who works on the step: the shared executor row ({@link NowExecutor}) of an agent's attempt in
   * any of its states. It replaces the quiet position line. Without it, a step an agent holds
   * still shows the agent and its Session.
   */
  readonly executor?: ReactNode;
  /** What the attempt that handed over committed ("Work committed · 05f9d80"). */
  readonly handoffCommit?: HandoffCommit;
  /**
   * The agent's process runs (`useAgentAttemptNow`): the state line leads with the in-progress mark
   * and says so ("Agent working · Review"). A person's own attempt is marked the same way.
   */
  readonly activity?: 'agent-working' | 'agent-stopping' | undefined;
  /**
   * The Task's compact NOW (owner, 2026-12-11): the step is the heading with its place among the
   * work steps ("2 / 3") beside it, the state line and the actions share one row (content left,
   * actions right, under it only when the row is too narrow), and "Then" is left to the Workflow.
   */
  readonly stepHeading?: { readonly count?: string };
}

/** The step a position stands on or starts next, by its title (none once the run ended). */
function stepTitleOf(position: WorkflowActionProjection['position']): string | undefined {
  switch (position.kind) {
    case 'active':
    case 'awaiting-confirmation':
    case 'waiting':
      return position.step.title || position.step.id;
    case 'ready':
      return position.next.step.title || position.next.step.id;
    case 'not-started':
      return position.preview.firstStepTitle;
    case 'blocked':
      return position.next
        ? position.next.step.title || position.next.step.id
        : position.preview?.firstStepTitle;
    case 'terminal':
      return undefined;
  }
}

/**
 * The Now block of a Specification or a Task: where it stands in its workflow, why it cannot go on,
 * the latest hand-off and the one primary action. Everything comes from the workflow projection;
 * the block never branches on step ids.
 */
export function NowBlock({
  projection,
  headingId,
  status,
  links,
  gateActionFor,
  gateDocument,
  gateTask,
  note,
  actions,
  menu,
  showHandoff = true,
  waitingContent,
  phase,
  lastCompleted,
  activeWorks,
  notesInNeedsYou,
  titleNote,
  state,
  summary,
  starting = false,
  hold,
  executor: givenExecutor,
  handoffCommit,
  specId,
  activity: givenActivity,
  stepHeading,
}: NowBlockProps) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  const now = useNow();
  // Agents as every screen names them: their Session's titles, else the catalogue's.
  const titles = useAgentTitles(specId);
  const { position, handoff } = projection;
  const when = (at: string) => formatWhen(t, at, i18n.language);
  // A Specification's Now places the step among the workflow's steps (Tasks have no outline).
  const track = stepTrack(t, projection);
  // The compact Task NOW names the step in its heading; "Then" is the Workflow's.
  const headingStep = stepHeading ? stepTitleOf(position) : undefined;
  const compact = headingStep !== undefined;
  // Without a track, "Done when" names the step the work goes to.
  const done = doneWhenBeside(
    doneWhen(projection, { withThen: track === undefined && !compact }),
    notesInNeedsYou,
  );
  // The heading already names the step: the body's title line is said only when it is not the step.
  let currentIsStep = false;

  let current: ReactNode;
  let facts: string | undefined;
  let supporting: ReactNode;
  let executor = givenExecutor;
  // Actionable readiness before the lifecycle state: dependencies hold the start.
  let readiness: ReactNode;
  // The wait step's content was rendered (the Overview's progress and groups).
  let waitingShown = false;
  // The block's actions sit in the step's own Needs you row instead of the action row.
  let actionsInRow = false;
  const renderWaiting = (ownRow: ReactNode | undefined) => {
    waitingShown = true;

    return typeof waitingContent === 'function' ? waitingContent(ownRow) : waitingContent;
  };

  // Something runs on the step now: the state line leads with the in-progress mark.
  let activity: 'agent-working' | 'agent-stopping' | 'person-working' | undefined = givenActivity;
  switch (position.kind) {
    case 'not-started':
      current = t('workflowExecution.now.notStarted');
      // The first step is named in words, with or without a track: the track's label line says
      // "7 steps" and keeps the full position for its tooltip only. The compact heading names it.
      if (compact) {
        current = position.preview.firstStepTitle;
        facts = hold ? t('workflowExecution.now.notStarted') : t('workflowExecution.now.ready');
        currentIsStep = true;
      } else {
        facts = t('workflowExecution.now.firstStep', { title: position.preview.firstStepTitle });
      }

      break;
    case 'ready':
      current = <StepTitle step={position.next.step} />;
      facts = t('workflowExecution.now.ready');
      currentIsStep = true;
      break;
    case 'active':
      current = <StepTitle step={position.step} />;
      currentIsStep = true;
      if (compact && position.attempt.actor.class === 'human') {
        // Who works on it and since when, without the attempt (owner, 2026-12-11).
        const actor = personLabel(t, position.attempt.actor.details.actorId, viewer);
        facts = [
          actor === t('workflowExecution.actor.you')
            ? t('workflowExecution.now.activeWorks.state.owner-working')
            : t('workflowExecution.now.activeWorks.personWorking', { actor }),
          t('workflowExecution.now.activeWorks.time.owner-working', {
            ago: formatRelativeTime(position.attempt.startedAt, now, i18n.language) ?? '',
          }),
        ].join(' · ');
      } else {
        facts = attemptLine(t, {
          number: position.attempt.number,
          since: formatWhen(t, position.attempt.startedAt, i18n.language, { timeOnlyToday: true }),
          actor: actorLabel(t, position.attempt.actor, viewer, titles),
        });
      }

      if (position.attempt.takenOverFrom) {
        facts += ` · ${t('workflowExecution.now.takenOverFrom')}`;
      }

      if (position.attempt.actor.class === 'human') {
        activity = 'person-working';
      }

      // An agent holds the step: the same executor row as its attempt's other states.
      if (!executor && position.attempt.actor.class === 'agent') {
        activity = 'agent-working';
        executor = (
          <NowExecutor
            agent={{
              ...agentOfActor(position.attempt.actor, titles),
              provider: position.attempt.actor.details.provider,
            }}
            // The agent-work row of the Specification's NOW (owner, 2026-12-11).
            state="working"
            at={position.attempt.startedAt}
            sessionId={position.attempt.actor.details.sessionId}
            primary
          />
        );
      }

      break;
    case 'awaiting-confirmation':
      // The agent's result waits for the owner: the line names who finished it and when.
      current = <StepTitle step={position.step} />;
      currentIsStep = true;
      facts =
        position.answer?.state === 'saved'
          ? t(`workflowExecution.answer.saved.${position.answer.decision}`)
          : t('workflowExecution.confirmation.line', {
              at: when(position.attempt.endedAt ?? position.attempt.startedAt),
            });
      break;
    case 'waiting':
      current = <StepTitle step={position.step} />;
      currentIsStep = true;
      if (projection.attention?.reason === 'wait-transition-missing') {
        supporting = (
          <InlineNote tone="attention">
            {t('workflowExecution.now.waitTransitionMissing')}
          </InlineNote>
        );
        break;
      }

      if (projection.attention?.waitAttempt) {
        facts = t('workflowExecution.now.waitReadyToSettle');
        if (waitingContent !== undefined && actions) {
          // All Tasks settled: the step's own Needs you row, with Re-evaluate wait (§5.4a).
          actionsInRow = true;
          supporting = renderWaiting(
            <NowRow
              data="wait-ready-to-settle"
              mark={{ icon: 'circle-check', className: nowToneText.attention }}
              title={t('workflowExecution.nowGrammar.allSettled')}
              facts={<span className="text-content-secondary">{facts}</span>}
              commands={actions}
            />,
          );
          facts = undefined;
        }

        break;
      }

      // The Overview's Task progress says what the step waits for; no "continues by itself".
      facts = waitingContent !== undefined ? undefined : t('workflowExecution.now.waitingNote');
      supporting =
        waitingContent !== undefined ? (
          renderWaiting(undefined)
        ) : (
          <>
            <InlineNote tone="attention" icon="clock">
              <span className="font-medium text-content-primary">
                {t('workflowExecution.now.waitingFor', {
                  count: position.blockingTasks.count,
                  total: position.totalTasks,
                })}
              </span>
              {links.tasks ? (
                <>
                  {' '}
                  <TextAction className="ml-1" onClick={links.tasks}>
                    {t('workflowExecution.now.seeTasks')}
                  </TextAction>
                </>
              ) : null}
            </InlineNote>
            {position.attention ? (
              <InlineNote tone="attention">
                {t(`workflowExecution.now.attention.${position.attention.reason}`, {
                  ids: (position.attention.taskIds ?? []).join(', '),
                })}
              </InlineNote>
            ) : null}
          </>
        );
      break;
    case 'blocked':
      if (position.preview) {
        current = t('workflowExecution.now.notStarted');
        facts =
          track || compact
            ? undefined
            : t('workflowExecution.now.firstStep', { title: position.preview.firstStepTitle });
      } else if (position.next) {
        current = <StepTitle step={position.next.step} />;
        currentIsStep = true;
        facts = t('workflowExecution.now.cannotStart');
      } else {
        current = t('workflowExecution.now.cannotStartTitle');
      }

      {
        const waitingFor = position.blockers.flatMap((blocker) =>
          blocker.kind === 'dependencies' ? blocker.waitingFor : [],
        );
        if (waitingFor.length > 0 && !hold) {
          // "Waiting for dependencies" leads; where the workflow stands is the quiet line under it
          // and the count with its way to the dependencies closes the block's state.
          readiness = (
            <ReadinessLine
              text={t('workflowExecution.now.dependenciesRemaining', {
                count: waitingFor.length,
              })}
              action={
                links.dependencies
                  ? {
                      label: t('workflowExecution.now.viewDependencies'),
                      onPress: links.dependencies,
                    }
                  : undefined
              }
            />
          );
        }

        supporting = (
          <StartBlockerLines
            blockers={position.blockers}
            links={links}
            omitWaitingDependencies={readiness !== undefined}
          />
        );
      }

      break;
    case 'terminal':
      current = (
        <>
          <InlineIcon name={position.outcome === 'abandoned' ? 'archive' : 'circle-check'} />
          {t(
            // The work is done; the Specification itself is still to be closed.
            position.outcome === 'completed' && projection.subject.kind === 'specification'
              ? 'workflowExecution.now.terminal.workDone'
              : `workflowExecution.now.terminal.${position.outcome}`,
          )}
        </>
      );
      facts = position.abandonment
        ? t('workflowExecution.now.abandonedBy', {
            at: when(position.abandonment.at),
            actor: actorLabel(t, position.abandonment.actor, viewer, titles),
          })
        : undefined;
      break;
  }

  // A heading that names the step (the phase heading, the compact Task NOW) is not repeated by the
  // body's title line: the state line under it says how the step stands (owner, 2026-12-11).
  const headed = compact || phase !== undefined;
  if (activity && position.kind === 'active' && !headed) {
    const stepTitle = position.step.title || position.step.id;
    current = (
      <>
        <ActiveMark />
        {activity === 'person-working' ? (
          <StepTitle step={position.step} />
        ) : (
          <span title={position.step.id}>
            {t(
              activity === 'agent-stopping'
                ? 'workflowExecution.now.activityAgentStopping'
                : 'workflowExecution.now.activityAgentWorking',
              { step: stepTitle },
            )}
          </span>
        )}
      </>
    );
  }

  if (starting && (position.kind === 'ready' || position.kind === 'not-started')) {
    facts = t('workflowExecution.now.starting');
  }

  // On hold, the hold leads with its reason; where the workflow stands is the quiet line under it.
  let quiet: ReactNode = executor ? undefined : facts;
  let showCurrent = !(headed && currentIsStep);
  if (headed && activity === 'person-working' && quiet) {
    quiet = (
      <>
        <ActiveMark />
        {quiet}
      </>
    );
  }

  let titleTone =
    position.kind === 'terminal' && position.outcome === 'completed'
      ? 'text-status-success'
      : undefined;
  if (readiness) {
    quiet = (
      <>
        {current}
        {facts ? ` · ${facts}` : null}
      </>
    );
    current = (
      <>
        <InlineIcon name="clock" />
        {t('workflowExecution.now.waitingForDependencies')}
      </>
    );
    titleTone = 'text-status-attention';
    showCurrent = true;
  }

  if (hold) {
    showCurrent = true;
    quiet = (
      <>
        {current}
        {facts ? ` · ${facts}` : null}
      </>
    );
    current = (
      <>
        <InlineIcon name="circle-pause" />
        {t('workflowExecution.now.onHold')}
      </>
    );
  }

  // The results that would complete the Specification while Tasks are open, or enter a wait step
  // while Tasks are undecided, naming them.
  const tasksOpen =
    position.kind === 'active'
      ? (projection.actions.finish?.transitions ?? []).filter(waitsForTasks)
      : [];
  // The results that would complete it while decision requests are open (#328 S2), naming the ones the
  // block does not name yet. Other open notes have one entry in Needs you (`notes-open`).
  const heldByDecisions =
    position.kind === 'active' && projection.subject.kind === 'specification'
      ? (projection.actions.finish?.transitions ?? []).flatMap((transition) => {
          const decisions =
            transition.unavailable === 'decisions-open'
              ? decisionsNotShown(transition.openDecisions ?? [], notesInNeedsYou)
              : [];

          return decisions.length > 0 ? [{ transition, decisions }] : [];
        })
      : [];

  const quietLine = (
    <Typography
      as="p"
      variant={compact ? 'body-md' : 'body-sm'}
      className={cn(
        compact ? 'text-content-secondary' : 'text-content-muted',
        '[overflow-wrap:anywhere] empty:hidden',
      )}
      data-now-state-line=""
    >
      {quiet}
    </Typography>
  );
  const titleLine = showCurrent ? (
    <Typography as="p" variant="title-sm" className={cn(titleTone, '[overflow-wrap:anywhere]')}>
      {current}
    </Typography>
  ) : null;
  const actionRow =
    actions && !actionsInRow ? (
      // In the compact NOW the state takes the free space, so the actions sit right on one line
      // and start at the left once they wrap below it (owner, 2026-12-11).
      <div
        // 24 px from the facts: what comes next is a group of its own. A step that waits for
        // something else has no action, and then no empty row.
        className={cn('flex flex-wrap gap-2 empty:hidden', !compact && 'mt-4')}
        data-slot="workflow-actions"
      >
        {actions}
      </div>
    ) : null;
  // The Overview's wait step leads with its Task progress; "continues by itself" follows it.
  const quietAfterWaiting = position.kind === 'waiting' && waitingShown;
  const handoffChanges = handoffCommit?.changes;
  const lastHandoff =
    !lastCompleted && showHandoff && handoff && position.kind !== 'terminal'
      ? handoffView(t, handoff, { locale: i18n.language, viewer, titles })
      : undefined;

  return (
    // Below a 40rem page the block is a flush band across the body padding, not a card in the sheet.
    <AccentBlock aria-labelledby={headingId} role="region" bleed="narrow" data-workflow-now="">
      <div className="grid gap-2">
        {/* The shared section title, with Now's own icon; with phases or the compact Task NOW
            the step is the title. */}
        <WorkspaceSection.Header
          id={headingId}
          title={phase ? phase.title : (headingStep ?? t('workflowExecution.now.heading'))}
          {...(phase || compact ? {} : { icon: productIcons.now })}
          {...(compact && stepHeading?.count ? { count: stepHeading.count } : {})}
          headingTag="h2"
          actions={menu}
        />
        {status}
        {/* The compact NOW: the state (or who works on it) left, the actions right (owner, 2026-12-11). */}
        <div
          className={cn(compact && 'flex flex-wrap items-center gap-x-4 gap-y-2')}
          data-now-state-row={compact ? '' : undefined}
        >
          {/* A polite live region: a refresh after an action announces the new position. */}
          <div
            className={cn(
              'grid',
              track || phase ? 'gap-2' : 'gap-0.5',
              compact && 'min-w-0 flex-1 basis-48',
            )}
            aria-live="polite"
          >
            {state !== undefined ? (
              state
            ) : phase ? (
              <>
                {phase.content}
                {/* The heading names the step; the wait step's progress says the rest. */}
                {position.kind === 'waiting' ? null : titleLine}
              </>
            ) : track ? (
              // The step and where it sits among the steps, on one line, the track under it.
              <StepProgress title={current} track={track} titleClassName={titleTone} />
            ) : (
              titleLine
            )}
            {state === undefined ? titleNote : null}
            {hold?.reason ? (
              <Typography
                as="p"
                variant="body-md"
                className="text-content-primary [overflow-wrap:anywhere]"
                data-now-hold-reason=""
              >
                {hold.reason}
              </Typography>
            ) : null}
            {quietAfterWaiting || state !== undefined ? null : quietLine}
            {compact ? executor : null}
          </div>
          {compact ? actionRow : null}
        </div>
        {compact ? null : executor}
        {summary}
        {readiness}
        {done ? (
          <DoneWhenList
            done={done}
            {...(gateActionFor ? { gateActionFor } : {})}
            {...(gateDocument ? { gateDocument } : {})}
            {...(gateTask ? { gateTask } : {})}
          />
        ) : null}
        {supporting}
        {waitingShown ? null : activeWorks}
        {/* A wait step: what it waits for first (the Task progress), then how it continues. */}
        {quietAfterWaiting ? quietLine : null}
        {tasksOpen.map((transition) => (
          <InlineNote key={transition.id} tone="attention" data-now-tasks-open="">
            {tasksWaitText(t, transition)}
            {links.tasks ? (
              <>
                {' '}
                <TextAction className="ml-1" onClick={links.tasks}>
                  {t('workflowExecution.now.seeTasks')}
                </TextAction>
              </>
            ) : null}
          </InlineNote>
        ))}
        {heldByDecisions.map(({ transition, decisions }) => (
          <CompletionHeldNote
            key={transition.id}
            specId={projection.subject.specId}
            result={transitionLabel(transition)}
            decisions={decisions}
          />
        ))}
        {lastHandoff ? (
          <LastHandoff
            heading={t('workflowExecution.now.lastHandoff')}
            outcome={lastHandoff.outcome}
            lines={lastHandoff.lines}
            tone={lastHandoff.tone}
            {...(handoffCommit ? { commit: handoffCommit.line } : {})}
            {...(handoffChanges && links.changes
              ? {
                  onViewChanges: {
                    sha: handoffChanges.source.sha,
                    open: () => links.changes?.(handoffChanges),
                  },
                }
              : {})}
            {...(lastHandoff.hasFeedback && links.feedback && handoff
              ? {
                  onOpenFeedback: () =>
                    links.feedback?.(
                      handoff.kind === 'transition'
                        ? { step: handoff.from.step, attempt: handoff.from.attempt }
                        : { returnedAt: handoff.at },
                    ),
                }
              : {})}
          />
        ) : null}
        {note}
        {compact ? null : actionRow}
        {lastCompleted}
        <FindingsRow
          projection={projection}
          onOpen={links.findings && (() => links.findings?.())}
        />
      </div>
    </AccentBlock>
  );
}
