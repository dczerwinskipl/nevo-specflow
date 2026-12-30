import type { MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Alert, Button, InlineNote, Link, Skeleton, Typography } from '@nevo/ui';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type {
  ActiveWork,
  RecentResult,
  TaskOverview,
} from '@nevo/specflow-contracts/specs/workspace';
import type { NoteAction } from '../../../../app/navigation/noteAction';
import { useSpecificationWorkspace, type TaskProgressData } from '../../../specs/read-model';
import { TextAction } from '../../../../shared/actions';
import { ClosingProgress, NextActionButton, NextLine, PullRequestInNow } from '../../../git';
import { useCheckoutGitState } from '../../../git/read-model';
import {
  leftToOwnerOf,
  needsOwnerOf,
  openRequestOf,
  ownStartsOf,
} from '../automation/automationModel';
import { useAutomationControls } from '../automation/useAutomationControls';
import { useOverviewTaskList } from '../../list/useOverviewTaskList';
import { allTasksDone, terminalSummary } from '../../overview/progress';
import { NowTaskProgress, TaskProgress, taskWorkStatesOf } from '../progress/TaskProgress';
import { taskStepTitlesOf } from '../../read-model';
import { WorkflowNow } from '../WorkflowNow';
import { recentResultChanges, type OpenCommitChanges } from '../changes/commitChanges';
import type { FeedbackRef } from '../feedback/feedbackRef';
import type { NamedFindings } from '../findings/findingsModel';
import { documentGateFix, draftsGateFix, notesGateFix } from '../presentation';
import type { AttentionEntry } from '../now/AttentionWorkRow';
import { NowLastCompleted } from '../now/NowLastCompleted';
import { notesInNeedsYou } from '../now/heldNotes';
import {
  holdingUnknownWork,
  nextWorkOf,
  showsUnknownHold,
  taskListDigestOf,
} from '../now/nowModel';
import { NOW_STALE_REASON_ID, NowStaleProvider } from '../now/nowStale';
import { PhaseBar } from '../now/PhaseBar';
import { useDecisionsInNow } from '../now/useDecisionsInNow';
import { phaseBarOf } from '../now/phases';
import { SpecificationWorkGroups } from '../now/SpecificationWorkGroups';
import { isCheckoutInUse } from '../agent/agentAttempt';
import { ClosingAction, ClosingRefusal } from './close/ClosingAction';
import { useCheckoutFollowsWork } from './useCheckoutFollowsWork';
import {
  SPECIFICATION_NOW_HEADING,
  useSpecificationNowVisible,
  useSpecificationWorkflow,
} from './SpecificationWorkflow';

type StuckTask = NonNullable<TaskOverview['stuck']>[number];

export interface SpecificationNowProps {
  /** The Specification's documents, offered as finish artifacts. */
  readonly documents: readonly { readonly value: string; readonly label: string }[];
  /** The file name of a registered document (a gate's `specification.md`). */
  readonly documentName: (documentId: string) => string | undefined;
  readonly fallback: ReactNode;
  readonly progress?: TaskProgressData;
  /** The Tasks that can start now (the Runtime's "Ready to start" group count), when known. */
  readonly ready?: number;
  /** Tasks being worked on (the Runtime's "In progress" group), when known. */
  readonly inProgress?: number | undefined;
  /** Why the wait cannot continue (the Runtime's `tasks-stuck` Tasks). */
  readonly stuck?: TaskOverview['stuck'];
  /** The Tasks' open attempts (an agent's or a person's) and results waiting for the owner. */
  readonly activeWorks?: readonly ActiveWork[] | undefined;
  /** The Overview's attention entries; NOW keeps those that are their own Needs you rows. */
  readonly attention?: readonly AttentionEntry[];
  /** An attention source could not answer: NOW says so instead of an empty Needs you. */
  readonly attentionFailed?: boolean;
  /** The newest completed results of the Specification and its Tasks (B1). */
  readonly recentResults?: readonly RecentResult[];
  /** The workspace could not be refreshed (F6). */
  readonly stale?: boolean;
  readonly fullTaskHref: (taskId: string) => string;
  /** Opens the Task; `now` lands on its NOW (the step's own commands and dialogs). */
  readonly onOpenTask: (taskId: string, section?: 'now') => void;
  /**
   * Next's "View all": the Tasks page, filtered to the Tasks that can start unless Next holds a
   * started Task ready to continue (`continuations`), which that group does not list.
   */
  readonly onOpenReadyTasks?: (continuations: boolean) => void;
  readonly onOpenDocument: (documentId: string) => void;
  readonly onOpenHistory: () => void;
  /** Opens the Specification's Workflow inspector (the header's "Workflow"). */
  readonly onOpenWorkflow?: () => void;
  /** Opens the shared Feedback view at an attempt: the Specification's, or a Task's (`taskId`). */
  readonly onOpenFeedback: (ref: FeedbackRef, taskId?: string) => void;
  /** Opens the standalone Review result panel from Specification Overview. */
  readonly onReviewResult?: (target: {
    readonly taskId?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly stepId?: string | undefined;
    readonly attempt?: number | undefined;
    readonly result: string;
    readonly onSubjectScreen?: boolean | undefined;
  }) => void;
  /** Opens the Specification's own review findings ("View findings"). */
  readonly onOpenFindings: (named?: NamedFindings) => void;
  /** Opens the Notes page on the open notes (an unmet `notes` gate's fix), or on one of them. */
  readonly onOpenNotes?: (noteId?: string, action?: NoteAction) => void;
  /** A note's address, so an unmet `notes` gate links each note it names. */
  readonly noteHref?: (noteId: string) => string;
  /** Opens the uncommitted files on the Repository page (automation's "Review changes"). */
  readonly onReviewChanges?: () => void;
  /** Opens an attempt commit's Changes viewer (the last hand-off's and a result's View changes). */
  readonly onViewChanges?: OpenCommitChanges;
}

/**
 * The Specification's NOW on its Overview, in the preparation block's place: with a workflow
 * (project Runtime, current Specification) the block, else `fallback`. With phase facts the step is
 * the heading over the phase bar (O4 = D). At the wait step: the Task progress, then the work
 * groups (Needs you, In progress, Next) and why the wait cannot continue; Last completed closes
 * it. Once the workflow ended, it has the one next action of finished work (`nextAction`), and while
 * the Specification is being closed how far that got.
 */
export function SpecificationNow(props: SpecificationNowProps) {
  const { t } = useTranslation();
  const workflow = useSpecificationWorkflow();
  const visible = useSpecificationNowVisible();
  const projection = workflow?.projection;
  if (!workflow || !visible) {
    return props.fallback;
  }

  // One failed read changes nothing visible; reads that kept failing say so, with Retry (F6).
  const readFailure =
    !projection || workflow.readStale ? (
      workflow.readFailed ? (
        <Alert
          tone="attention"
          role={projection ? 'status' : 'alert'}
          // The reason of the disabled commands, unless the page's own stale notice says it.
          {...(props.stale === true ? {} : { id: NOW_STALE_REASON_ID })}
          title={t(
            projection ? 'workflowExecution.now.readStale' : 'workflowExecution.now.readFailed',
          )}
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={workflow.retrying}
            onClick={workflow.retryRead}
          >
            {t('workflowExecution.now.readRetry')}
          </Button>
        </Alert>
      ) : null
    ) : null;
  if (!projection) {
    // Loading: reserve NOW's footprint with a skeleton so it does not pop in; a failed read says
    // so, with Retry.
    return readFailure ?? <NowSkeleton label={t('workflowExecution.now.loading')} />;
  }

  const block = (
    <NowStaleProvider value={props.stale === true || workflow.readStale}>
      <SpecificationNowBlock {...props} projection={projection} />
    </NowStaleProvider>
  );

  // A failed refresh keeps the last projection; navigation stays reachable.
  return readFailure ? (
    <div className="grid gap-3">
      {readFailure}
      {block}
    </div>
  ) : (
    block
  );
}

const NO_REQUESTS: NonNullable<WorkflowActionProjection['decisions']>['requests'] = [];

function SpecificationNowBlock({
  documents,
  progress,
  ready,
  inProgress,
  stuck,
  activeWorks = [],
  attention = [],
  attentionFailed = false,
  recentResults = [],
  fullTaskHref,
  onOpenTask,
  onOpenReadyTasks,
  onOpenDocument,
  onOpenHistory,
  onOpenWorkflow,
  onOpenFeedback,
  onReviewResult,
  onOpenFindings,
  onOpenNotes,
  noteHref,
  onReviewChanges,
  onViewChanges,
  documentName,
  projection,
}: SpecificationNowProps & { readonly projection: WorkflowActionProjection }) {
  const { t } = useTranslation();
  const workflow = useSpecificationWorkflow()!;
  const specId = workflow.specId;
  const workspace = useSpecificationWorkspace(specId);
  const taskGroups = workspace.data?.taskGroups ?? [];
  // Next follows the Tasks list: read again whenever a Task's group, status or mark, or an open
  // attempt's state changes in the workspace (§4.6); never polled.
  const list = useOverviewTaskList(specId, taskListDigestOf({ groups: taskGroups, activeWorks }));
  // Idle Tasks' steps by title, from the task types the Specification projection lists.
  const stepTitleOf = taskStepTitlesOf(projection.specification?.taskTypes);
  // Another subject's agent attempt holds the checkout (working, or its outcome unknown): the start
  // command refuses every agent start (`checkout-busy`) until it is settled.
  const startHeld = projection.checkoutHold !== undefined;
  const checkoutInUse = isCheckoutInUse(projection);
  useCheckoutFollowsWork(specId, activeWorks, projection.attemptCommit, checkoutInUse);
  const { position } = projection;
  const terminal = position.kind === 'terminal';
  const git = useCheckoutGitState(specId);
  const decided = useDecisionsInNow({
    specId,
    requests: (terminal ? undefined : projection.decisions?.requests) ?? NO_REQUESTS,
    attention,
    readAt: workspace.dataUpdatedAt,
    held: checkoutInUse,
    noteHref,
    onOpenNote: onOpenNotes,
  });
  const items = decided.attention.map(({ item }) => item);
  const request = openRequestOf(items);
  const automation = useAutomationControls({
    specId,
    enabled: !terminal,
    waiting: position.kind === 'waiting',
    step: projection.outline?.current?.title,
    activeWorks,
    attention: items,
    request:
      request && onOpenNotes
        ? { title: request.title, onOpen: () => onOpenNotes(request.noteId) }
        : undefined,
    onOpenTask: (taskId) => onOpenTask(taskId),
    ...(git.state && onReviewChanges ? { onReviewChanges } : {}),
  });
  // Off, and nothing to say about it: the Tasks' own line offers it.
  const automate =
    automation.open && !automation.look ? (
      <TextAction className="text-body-sm" onClick={automation.open}>
        {t('automation.open.off')}
      </TextAction>
    ) : undefined;
  const next =
    list.data !== undefined
      ? nextWorkOf(list.data, recentResults, stepTitleOf, {
          // Also while the workspace and the Tasks are read again one after the other.
          shownElsewhere: new Set([
            ...leftToOwnerOf(items, automation.automation),
            ...activeWorks.map(({ taskId }) => taskId),
          ]),
          needsOwner: needsOwnerOf(items, automation.automation),
        })
      : list.isError
        ? ('failed' as const)
        : undefined;
  // Agent work that runs now versus owner work and Tasks started and idle.
  const { running, ownerWorking, started } = taskWorkStatesOf(activeWorks, inProgress);
  const readyCount = next !== undefined && next !== 'failed' ? next.count : (ready ?? 0);

  const abandonment = terminal ? position.abandonment : undefined;
  const phases = terminal ? undefined : phaseBarOf(projection.outline);
  const taskLink = (task: StuckTask) => (
    <Link
      href={fullTaskHref(task.taskId)}
      className="font-medium"
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onOpenTask(task.taskId);
      }}
    >
      {task.title ?? task.taskId}
    </Link>
  );
  // The result's feedback in the one Feedback view, a Task's read from that Task's history.
  const openFeedback = (item: RecentResult) =>
    onOpenFeedback(
      { step: item.step.id, attempt: item.attempt },
      item.subject.kind === 'task' ? item.subject.taskId : undefined,
    );
  // An unknown outcome holds every agent start in the checkout, the step's own too (SD5).
  const heldBy = holdingUnknownWork(activeWorks)?.taskTitle;

  // The pull request matters here once the work itself is finished; before that it is the Repository
  // block's alone. An ended workflow is finished also when it made no Tasks, or all were cancelled.
  const isWorkDone = terminal ? !abandonment : progress !== undefined && allTasksDone(progress);
  const hasChanges = isWorkDone && workspace.data?.hasCheckout === true;
  const going = workflow.closing;
  const pullRequest =
    !hasChanges || going ? undefined : terminal ? (
      <NextLine specId={specId} />
    ) : (
      <PullRequestInNow specId={specId} />
    );
  const openClose = () => workflow.openExit('close');

  const waitingContent = (ownRow: ReactNode | undefined) => (
    <>
      {progress && progress.total > 0 ? (
        phases ? (
          <NowTaskProgress
            progress={progress}
            running={running}
            ownerWorking={ownerWorking}
            started={started}
            ready={readyCount}
            action={automate}
          />
        ) : (
          <TaskProgress
            progress={progress}
            {...(ready ? { ready } : {})}
            {...(inProgress ? { inProgress } : {})}
            action={automate}
          />
        )
      ) : null}
      {pullRequest}
      {attentionFailed ? (
        <InlineNote tone="attention" data-now-attention-unreadable="">
          {t('workflowExecution.nowGrammar.attentionUnreadable')}
        </InlineNote>
      ) : null}
      <SpecificationWorkGroups
        specId={specId}
        specTitle={workspace.data?.title}
        activeWorks={activeWorks}
        attention={decided.attention}
        decisions={decided.rows}
        next={next}
        readAt={workspace.dataUpdatedAt}
        ownRow={ownRow}
        fullTaskHref={fullTaskHref}
        onOpenTask={onOpenTask}
        {...(onReviewResult
          ? {
              onReviewResult: (work) =>
                onReviewResult({
                  taskId: work.taskId,
                  stepId: work.step.id,
                  attempt: work.attempt,
                  ...(work.sessionId ? { sessionId: work.sessionId } : {}),
                  result: work.taskTitle,
                }),
            }
          : {})}
        {...(onOpenReadyTasks ? { onOpenReadyTasks } : {})}
        startHeld={startHeld}
        holdUnknown={projection.checkoutHold?.kind === 'agent-outcome-unknown'}
        automation={automation.row}
        automationStarting={automation.automation?.starting === true}
        queued={automation.queued}
        ownStarts={ownStartsOf(automation.automation)}
      />
      {stuck && stuck.length > 0 ? (
        <InlineNote tone="attention" data-now-stuck="">
          {t('taskOverview.stuck.before')}{' '}
          {stuck.map((task, index) => (
            <span key={task.taskId}>
              {index > 0 ? ', ' : null}
              {taskLink(task)} {t(`taskOverview.stuck.cause.${task.cause}`)}
            </span>
          ))}{' '}
          {t('taskOverview.stuck.after')}
        </InlineNote>
      ) : null}
    </>
  );
  // Away from the wait step the Tasks' open attempts still show, after the step's own lines; so does
  // automation, except that it finished.
  const rowElsewhere = automation.look === 'finished' ? undefined : automation.row;
  const otherWork =
    position.kind !== 'waiting' &&
    !terminal &&
    (activeWorks.length > 0 ||
      decided.attention.length > 0 ||
      decided.rows.length > 0 ||
      rowElsewhere) ? (
      <SpecificationWorkGroups
        specId={specId}
        specTitle={workspace.data?.title}
        activeWorks={activeWorks}
        attention={decided.attention}
        decisions={decided.rows}
        next={{ rows: [], count: 0 }}
        // The step offers nothing while a Task's agent is unknown, unless an agent worked on it.
        // Nor while the owner's answer to its result is saved.
        ownPrimary={
          position.kind === 'awaiting-confirmation'
            ? position.answer?.state !== 'saved'
            : heldBy === undefined || projection.agentAttempt !== undefined
        }
        readAt={workspace.dataUpdatedAt}
        fullTaskHref={fullTaskHref}
        onOpenTask={onOpenTask}
        {...(onReviewResult
          ? {
              onReviewResult: (work) =>
                onReviewResult({
                  taskId: work.taskId,
                  stepId: work.step.id,
                  attempt: work.attempt,
                  ...(work.sessionId ? { sessionId: work.sessionId } : {}),
                  result: work.taskTitle,
                }),
            }
          : {})}
        automation={rowElsewhere}
      />
    ) : undefined;
  const terminalText =
    terminal && !going && progress ? terminalSummary(progress, position.outcome, t) : undefined;
  // The step's purpose lives on the Workflow panel's current step card, not in Now: Now says
  // where the work is and what to do next.
  const summary =
    terminalText || (pullRequest && position.kind !== 'waiting') ? (
      <div className="grid gap-2 empty:hidden">
        {terminalText ? (
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {terminalText}
          </Typography>
        ) : null}
        {pullRequest}
      </div>
    ) : undefined;
  const gateAction = (gate: GateStatus) => {
    // The breakdown's drafts: open the first one that fails, where its scope is prepared.
    const drafts = draftsGateFix(t, gate);
    if (drafts) {
      return {
        label: drafts.label,
        ...(drafts.hint !== undefined ? { hint: drafts.hint } : {}),
        onSelect: () => onOpenTask(drafts.taskId),
      };
    }

    // Open notes: the Notes page, where each is resolved, rejected or moved to a Task.
    const notes = notesGateFix(t, gate);
    if (notes) {
      return onOpenNotes ? { ...notes, onSelect: () => onOpenNotes() } : undefined;
    }

    if (gate.type !== 'document' || gate.scope.kind !== 'specification' || !gate.documentId) {
      return undefined;
    }

    const documentId = gate.documentId;

    return {
      ...documentGateFix(t, gate, documentName(documentId) ?? documentId),
      onSelect: () => onOpenDocument(documentId),
    };
  };

  const lastCompleted =
    recentResults.length > 0 ? (
      <NowLastCompleted
        items={recentResults}
        specId={specId}
        showSubject
        taskHref={fullTaskHref}
        onOpenTask={onOpenTask}
        onOpenFeedback={openFeedback}
        // The Specification's and its Tasks' results: their commit comes with the workspace.
        changesOf={(item) => recentResultChanges(specId, item)}
        {...(onViewChanges ? { onViewChanges } : {})}
      />
    ) : undefined;

  return (
    <>
      {automation.panel}
      {decided.dialog}
      <WorkflowNow
        subject={{ specId }}
        projection={projection}
        headingId={SPECIFICATION_NOW_HEADING}
        links={{
          tasks: () => workflow.openTasks(),
          attempt: onOpenHistory,
          feedback: (ref) => onOpenFeedback(ref),
          ...(onReviewResult
            ? {
                reviewResult: (ref) =>
                  onReviewResult({
                    stepId: ref.step,
                    attempt: ref.attempt,
                    result: ref.result,
                    onSubjectScreen: true,
                  }),
              }
            : {}),
          findings: onOpenFindings,
          ...(onViewChanges ? { changes: onViewChanges } : {}),
        }}
        primaryAction={
          terminal && projection.specification?.exit ? (
            going ? (
              <ClosingAction
                specId={specId}
                title={workspace.data?.title ?? specId}
                closing={going.closing}
                commands={going.commands}
              />
            ) : projection.specification.exit.close.kind === 'unavailable' ? (
              <Typography as="p" variant="body-sm" className="text-content-muted">
                {t('workflowExecution.close.noRepository')}
              </Typography>
            ) : hasChanges ? (
              <NextActionButton
                specId={specId}
                title={workspace.data?.title ?? specId}
                onClose={openClose}
              />
            ) : (
              <Button onClick={openClose}>{t('workflowExecution.close.action')}</Button>
            )
          ) : undefined
        }
        artifactOptions={documents}
        gateAction={gateAction}
        gateTask={{
          href: fullTaskHref,
          onOpen: (taskId) => onOpenTask(taskId),
          ...(onOpenNotes && noteHref
            ? { note: { href: noteHref, onOpen: (noteId: string) => onOpenNotes(noteId) } }
            : {}),
        }}
        gateDocument={(gate) =>
          gate.type === 'document' && gate.scope.kind === 'specification' && gate.documentId
            ? documentName(gate.documentId)
            : undefined
        }
        {...(onOpenWorkflow ? { onOpenWorkflow } : {})}
        {...(summary ? { summary } : {})}
        {...(phases
          ? {
              phase: {
                title: projection.outline?.current?.title ?? t('workflowExecution.now.heading'),
                content: (
                  <PhaseBar
                    phases={phases}
                    stepLabel={t('workflowExecution.now.track.current', {
                      position: projection.outline?.current?.position,
                      total: projection.outline?.stepCount,
                      title: projection.outline?.current?.title,
                    })}
                  />
                ),
              },
            }
          : {})}
        {...(lastCompleted ? { lastCompleted } : {})}
        specification={{
          specId,
          ...(workflow.openNewTask ? { onNewTask: workflow.openNewTask } : {}),
          waitingContent,
          holdShown: !terminal && showsUnknownHold(projection.checkoutHold, specId, activeWorks),
          ...(heldBy !== undefined ? { agentHeldBy: heldBy } : {}),
          ...(otherWork ? { activeWorks: otherWork } : {}),
          notesInNeedsYou: notesInNeedsYou(decided.attention, activeWorks, decided.shown),
          ...(going
            ? {
                state: (
                  <div className="grid gap-2" data-now-closing="">
                    <Typography as="p" variant="title-sm">
                      {t('git.next.closing.title')}
                    </Typography>
                    <ClosingProgress specId={specId} closing={going.closing} />
                    <ClosingRefusal refusal={going.commands.refusal} />
                  </div>
                ),
              }
            : {}),
          ...(abandonment
            ? {
                // One archive icon, on the title; the reason under it, said once.
                titleNote: (
                  <Typography as="p" variant="body-sm" className="text-content-primary">
                    {abandonment.reason}
                  </Typography>
                ),
              }
            : {}),
        }}
      />
    </>
  );
}

function NowSkeleton({ label }: { readonly label: string }) {
  return (
    <AccentBlock
      role="status"
      aria-label={label}
      aria-busy="true"
      bleed="narrow"
      data-now-loading=""
    >
      <div className="grid gap-3" aria-hidden="true">
        {/* Phase header + track */}
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="grid gap-1.5">
          <Skeleton className="h-2 w-full rounded-full" />
          <div className="flex justify-between">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        </div>
        {/* Task progress */}
        <div className="grid gap-2 border-t border-divider pt-3">
          <div className="flex items-baseline justify-between gap-3">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3.5 w-28" />
          </div>
          <Skeleton className="h-2 w-full rounded-full" />
        </div>
        {/* Representative work group + 2 rows */}
        <div className="grid gap-2.5 pt-1">
          <Skeleton className="h-3.5 w-24" />
          {[0, 1].map((row) => (
            <div key={row} className="flex items-center justify-between gap-4 py-1">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <Skeleton className="mt-0.5 size-4 shrink-0 rounded-full" />
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3.5 w-2/5" />
                </div>
              </div>
              <Skeleton className="h-8 w-28 shrink-0 rounded-control" />
            </div>
          ))}
        </div>
      </div>
    </AccentBlock>
  );
}
