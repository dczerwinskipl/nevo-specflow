import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Icon, InlineNote, Typography, cn } from '@nevo/ui';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { GateList, type GateAction } from './GateList';
import { TextAction } from '../../../shared/actions';
import { closableInFinishDialog } from './FinishTasksOpen';
import {
  actorLabel,
  agentOfActor,
  attemptLine,
  doneWhen,
  formatWhen,
  openTasksText,
  stepTrack,
  transitionLabel,
  type DoneWhen,
} from './presentation';
import { LastHandoff } from './progress/LastHandoff';
import { StepProgress } from './progress/StepProgress';
import { handoffView } from './progress/handoffView';
import { StartBlockerLines, type NowLinks } from './StartBlockerLines';
import { useViewer } from './useViewer';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { productIcons } from '../../../shared/product-icons';
import { useAgentTitles } from './agent/modelTitles';
import { NowExecutor } from './NowExecutor';
import { ReadinessLine } from './ReadinessLine';
import { getTaskStatePresentation } from '../read-model';
import { NowRow, nowToneText } from './now/NowRows';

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
}: {
  done: DoneWhen;
  gateActionFor?: (gate: GateStatus) => GateAction | undefined;
  gateDocument?: (gate: GateStatus) => string | undefined;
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
  /** A line under the position's title (an abandonment's reason). */
  readonly titleNote?: ReactNode;
  /** A summary under the position (the step's purpose or Goal, a terminal Specification's Tasks). */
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
  readonly handoffCommit?: string;
  /**
   * The agent's process runs (`useAgentAttemptNow`): the state line leads with the in-progress mark
   * and says so ("Agent working · Review"). A person's own attempt is marked the same way.
   */
  readonly activity?: 'agent-working' | 'agent-stopping' | undefined;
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
  note,
  actions,
  menu,
  showHandoff = true,
  waitingContent,
  phase,
  lastCompleted,
  activeWorks,
  titleNote,
  summary,
  starting = false,
  hold,
  executor: givenExecutor,
  handoffCommit,
  specId,
  activity: givenActivity,
}: NowBlockProps) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  // Agents as every screen names them: their Session's titles, else the catalogue's.
  const titles = useAgentTitles(specId);
  const { position, handoff } = projection;
  const when = (at: string) => formatWhen(t, at, i18n.language);
  // A Specification's Now places the step among the workflow's steps (Tasks have no outline).
  const track = stepTrack(t, projection);
  // Without a track, "Done when" names the step the work goes to.
  const done = doneWhen(projection, { withThen: track === undefined });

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
      // "7 steps" and keeps the full position for its tooltip only.
      facts = t('workflowExecution.now.firstStep', { title: position.preview.firstStepTitle });
      break;
    case 'ready':
      current = <StepTitle step={position.next.step} />;
      facts = t('workflowExecution.now.ready');
      break;
    case 'active':
      current = <StepTitle step={position.step} />;
      facts = attemptLine(t, {
        number: position.attempt.number,
        since: formatWhen(t, position.attempt.startedAt, i18n.language, { timeOnlyToday: true }),
        actor: actorLabel(t, position.attempt.actor, viewer, titles),
      });
      if (position.attempt.takenOverFrom) {
        facts += ` · ${t('workflowExecution.now.takenOverFrom')}`;
      }

      if (position.attempt.actor.class === 'human') {
        activity = 'person-working';
      }

      // An agent holds the step: the same executor row as its attempt's other states.
      if (!executor && position.attempt.actor.class === 'agent') {
        activity = 'agent-working';
        const since = formatWhen(t, position.attempt.startedAt, i18n.language, {
          timeOnlyToday: true,
        });
        executor = (
          <NowExecutor
            agent={{
              ...agentOfActor(position.attempt.actor, titles),
              provider: position.attempt.actor.details.provider,
            }}
            state={
              position.attempt.number > 1
                ? t('workflowExecution.now.agentWorkingAttempt', {
                    attempt: position.attempt.number,
                    since,
                  })
                : t('workflowExecution.now.agentWorking', { since })
            }
            tone="info"
            sessionId={position.attempt.actor.details.sessionId}
          />
        );
      }

      break;
    case 'awaiting-confirmation':
      // The agent's result waits for the owner: the line names who finished it and when.
      current = <StepTitle step={position.step} />;
      facts = t('workflowExecution.confirmation.line', {
        at: when(position.attempt.endedAt ?? position.attempt.startedAt),
      });
      break;
    case 'waiting':
      current = <StepTitle step={position.step} />;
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

      facts = t('workflowExecution.now.waitingNote');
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
        facts = track
          ? undefined
          : t('workflowExecution.now.firstStep', { title: position.preview.firstStepTitle });
      } else if (position.next) {
        current = <StepTitle step={position.next.step} />;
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
          {t(`workflowExecution.now.terminal.${position.outcome}`)}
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

  if (activity && position.kind === 'active') {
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
  }

  if (hold) {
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

  // The results that would complete the Specification while Tasks are open, naming them.
  const tasksOpen =
    position.kind === 'active'
      ? (projection.actions.finish?.transitions ?? []).filter(
          (transition) => transition.unavailable === 'tasks-open',
        )
      : [];

  const quietLine = (
    <Typography
      as="p"
      variant="body-sm"
      className="text-content-muted [overflow-wrap:anywhere] empty:hidden"
    >
      {quiet}
    </Typography>
  );
  // The Overview's wait step leads with its Task progress; "continues by itself" follows it.
  const quietAfterWaiting = position.kind === 'waiting' && waitingShown;
  const lastHandoff =
    !lastCompleted && showHandoff && handoff && position.kind !== 'terminal'
      ? handoffView(t, handoff, { locale: i18n.language, viewer, titles })
      : undefined;

  return (
    // Below a 40rem page the block is a flush band across the body padding, not a card in the sheet.
    <AccentBlock aria-labelledby={headingId} role="region" bleed="narrow" data-workflow-now="">
      <div className="grid gap-3">
        {/* The shared section title, with Now's own icon like every other section. */}
        {/* The shared section title, with Now's own icon; with phases the step is the title. */}
        <WorkspaceSection.Header
          id={headingId}
          title={phase ? phase.title : t('workflowExecution.now.heading')}
          {...(phase ? {} : { icon: productIcons.now })}
          headingTag="h2"
          actions={menu}
        />
        {status}
        {/* A polite live region: a refresh after an action announces the new position. */}
        <div className={cn('grid', track || phase ? 'gap-2' : 'gap-0.5')} aria-live="polite">
          {phase ? (
            <>
              {phase.content}
              {/* The heading names the step; an ordinary step still says what happens on it. */}
              {position.kind === 'waiting' ? null : (
                <Typography
                  as="p"
                  variant="title-sm"
                  className={cn(titleTone, '[overflow-wrap:anywhere]')}
                >
                  {current}
                </Typography>
              )}
            </>
          ) : track ? (
            // The step and where it sits among the steps, on one line, the track under it.
            <StepProgress title={current} track={track} titleClassName={titleTone} />
          ) : (
            <Typography
              as="p"
              variant="title-sm"
              className={cn(titleTone, '[overflow-wrap:anywhere]')}
            >
              {current}
            </Typography>
          )}
          {titleNote}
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
          {quietAfterWaiting ? null : quietLine}
        </div>
        {executor}
        {summary}
        {readiness}
        {done ? (
          <DoneWhenList
            done={done}
            {...(gateActionFor ? { gateActionFor } : {})}
            {...(gateDocument ? { gateDocument } : {})}
          />
        ) : null}
        {supporting}
        {waitingShown ? null : activeWorks}
        {/* A wait step: what it waits for first (the Task progress), then how it continues. */}
        {quietAfterWaiting ? quietLine : null}
        {tasksOpen.map((transition) => (
          <InlineNote key={transition.id} tone="attention" data-now-tasks-open="">
            {closableInFinishDialog(transition)
              ? t('workflowExecution.now.tasksOpenDrafts', {
                  result: transitionLabel(transition),
                  tasks: (transition.openTasks ?? []).map((task) => task.taskId).join(', '),
                })
              : t('workflowExecution.now.tasksOpen', {
                  result: transitionLabel(transition),
                  tasks: openTasksText(t, transition.openTasks ?? []),
                })}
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
        {lastHandoff ? (
          <LastHandoff
            heading={t('workflowExecution.now.lastHandoff')}
            outcome={lastHandoff.outcome}
            lines={lastHandoff.lines}
            tone={lastHandoff.tone}
            {...(handoffCommit ? { commit: handoffCommit } : {})}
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
        {actions && !actionsInRow ? (
          <div className="flex flex-wrap gap-2" data-slot="workflow-actions">
            {actions}
          </div>
        ) : null}
        {lastCompleted}
      </div>
    </AccentBlock>
  );
}
