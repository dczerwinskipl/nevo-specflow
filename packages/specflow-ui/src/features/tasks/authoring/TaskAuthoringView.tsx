import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { Alert, Button, Icon, InlineNote, Typography, cn } from '@nevo/ui';
import {
  mainColumnItem,
  mainSecondaryGrid,
  secondaryInline,
  singleColumn,
  useMainSecondaryLayout,
  workspaceSectionDivider,
} from '../../../shared/workspace-section';
import { DisclosureToggle } from '../../../shared/actions';
import type { TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SpecificationWorkspaceData } from '../../specs/read-model';
import { TaskSessionsSection } from '../../sessions';
import { useUiModules } from '../../../app/ui-modules/UiModulesProvider';
import { taskWorkSections } from '../extensions/taskWorkSections';
import type { FullTaskData } from '../read-model/model';
import { TaskContextSection } from './context/TaskContextSection';
import type { ContextNames } from './context/contextPresentation';
import type { ContextView, TaskContextEntry } from './context/contextModel';
import { TaskDependenciesSection } from './dependencies/TaskDependenciesSection';
import type { DependencyTask } from './dependencies/dependencyModel';
import { TaskDocumentsSection } from './documents/TaskDocumentsSection';
import { TaskScopeRow } from './identity/TaskScopeRow';
import { CheckoutRepository } from '../../git';
import { RefusalAlert } from './RefusalAlert';
import { StashDropFailed, stashDropFailedText } from '../execution/secured-work/stashDropFailed';
import { TaskNow, type LifecyclePrimary } from '../execution/TaskNow';
import type { FeedbackRef } from '../execution/feedback/feedbackRef';
import type { OpenCommitChanges } from '../execution/changes/commitChanges';
import { CopyableIdentifier } from '../../../shared/clipboard/CopyableIdentifier';
import { productIcons } from '../../../shared/product-icons';
import { NOW_STALE_REASON_ID } from '../execution/now/nowStale';

export interface TaskAuthoringViewProps {
  readonly specId: string;
  readonly task: FullTaskData;
  readonly resource: TaskResourceFacts;
  readonly typeTitle: string;
  readonly projection: WorkflowActionProjection | undefined;
  readonly projectionFailed: boolean;
  readonly onRetryProjection: () => void;
  readonly workspace: SpecificationWorkspaceData | undefined;
  readonly contextView: ContextView;
  readonly contextNames: ContextNames;
  /** A lifecycle action that acted directly (Approve, Resume) and was refused. */
  readonly lifecycleError: unknown;
  /** Approve or Resume: the Now block's one primary action. */
  readonly lifecyclePrimary?: LifecyclePrimary;
  readonly onCancelTask?: () => void;
  readonly onRemoveTask?: () => void;
  readonly onOpenDocument: (documentId: string) => void;
  /** Opens the Task history (Now's attempt link; the page header has it too). */
  readonly onOpenHistory?: () => void;
  /** Opens the Task's Workflow inspector (Now's "Workflow"). */
  readonly onOpenWorkflow?: () => void;
  /** Opens the Task history at an attempt, its feedback open. */
  readonly onOpenFeedback?: (ref: FeedbackRef) => void;
  /** Opens a committed attempt's changes from Now ("View changes"). */
  readonly onViewChanges?: OpenCommitChanges;
  readonly onReload: () => void;
}

/** The secondary column's first section opens it without a divider. */
const opensColumn = '[&>*:first-child]:border-t-0 [&>*:first-child]:pt-0';

/**
 * The project-mode Task screen (spec §5.2): the identity (title, "Task · type" with the copyable
 * key, the one-line summary, the Task scope row) above Main and Secondary. Main reads NOW →
 * Sessions; Secondary reads Depends on → Documents → Context → Notes → Repository. From 1040 px of
 * content width (down to 1024 px shrinking) they stand side by side (`useMainSecondaryLayout`);
 * below it one column keeps that order with Secondary last. Every edit is allowed by the Task
 * projection; the Engine decides and refuses, the page only renders.
 *
 * The identity, Main and Secondary stay keyed children of one parent, so a crossing moves them
 * without remounting, and focus is kept.
 */
export function TaskAuthoringView({
  specId,
  task,
  resource,
  typeTitle,
  projection,
  projectionFailed,
  onRetryProjection,
  workspace,
  contextView,
  contextNames,
  lifecycleError,
  lifecyclePrimary,
  onCancelTask,
  onRemoveTask,
  onOpenDocument,
  onOpenHistory,
  onOpenWorkflow,
  onOpenFeedback,
  onViewChanges,
  onReload,
}: TaskAuthoringViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const lifecycle = projection?.task;
  // O5 (ADR 0036): while an interrupted attempt's work in progress waits for its own commit, the
  // Repository's Commit waits too, and says why. A failed one leaves it open: the owner's commit is
  // the recovery (Commit as owner…, ADR 0029).
  const interruptedCommit = projection?.interrupted;
  const interruptedCommitHeld =
    interruptedCommit?.commit.state === 'pending'
      ? t('switchAgent.repository.pending', { attempt: interruptedCommit.attempt })
      : undefined;
  const otherTasks: DependencyTask[] = (workspace?.taskGroups ?? []).flatMap((group) =>
    group.tasks.map((other) => ({
      id: other.id,
      title: other.title,
      statusLabel: other.statusId
        ? t(`taskAuthoring.status.${other.statusId}`, { defaultValue: other.statusId })
        : other.status,
      ...(other.typeTitle ? { typeTitle: other.typeTitle } : {}),
      ...(other.statusId ? { statusId: other.statusId } : {}),
    })),
  );
  const openTarget = (entry: TaskContextEntry) => {
    if (entry.kind === 'task-document') {
      return () => onOpenDocument(entry.id);
    }

    if (
      entry.kind === 'specification-document' &&
      contextNames.specificationDocuments.has(entry.id)
    ) {
      return () =>
        void navigate({
          to: '/specs/$specId/documents/$documentId',
          params: { specId, documentId: entry.id },
          search: { collection },
        });
    }

    return undefined;
  };

  const statusChangeReason = resource.statusChange?.reason;
  // The Now block leads with an on-hold Task's hold and its reason; the header does not repeat it.
  const nowShown = projection !== undefined && resource.status !== 'cancelled';
  const { twoColumns, secondaryReady, setRoot, setSentinel, setSecondary } =
    useMainSecondaryLayout(true);
  // Sections other features add (the Task's agent notes), after Context.
  const contributed = useUiModules().get(taskWorkSections);

  const identity = (
    <div
      key="identity"
      className={cn('grid gap-1 pb-4 @min-[40rem]/task:pb-5', twoColumns && 'col-span-2')}
    >
      <Typography
        as="h1"
        tabIndex={-1}
        data-page-title
        variant="title-lg"
        className="text-content-primary outline-none [overflow-wrap:anywhere]"
      >
        {task.title}
      </Typography>
      {/* What the page is: its type, by icon and name, and the Task type, then its key with a copy
        action on the same line (interaction-model.md "Page identity"). */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
        <Typography
          variant="body-sm"
          className="flex min-w-0 items-center gap-1.5 text-content-muted"
          data-page-kind=""
        >
          <Icon name={productIcons.task.item} size="sm" className="text-content-secondary" />
          <span className="min-w-0">
            <span className="font-medium text-content-secondary">
              {t('taskAuthoring.page.kind')}
            </span>
            {` · ${typeTitle}`}
          </span>
        </Typography>
        <CopyableIdentifier
          value={task.id}
          copyLabel={t('taskAuthoring.page.copyKey')}
          copiedLabel={t('taskAuthoring.page.keyCopied')}
          failedLabel={t('taskAuthoring.page.keyCopyFailed')}
        />
      </div>
      {/* The status with its own glyph and a neutral tone: a status alone is not attention. */}
      {resource.status === 'draft' ? (
        <InlineNote icon="edit" className="mt-2">
          <span className="font-medium text-content-primary">{t('taskAuthoring.page.draft')}</span>
          {` · ${t('taskAuthoring.page.draftNotice')}`}
        </InlineNote>
      ) : (resource.status === 'on-hold' && !nowShown) || resource.status === 'cancelled' ? (
        <InlineNote
          icon={resource.status === 'on-hold' ? 'circle-pause' : 'close'}
          className="mt-2"
        >
          <span className="font-medium text-content-primary">
            {resource.status === 'on-hold'
              ? t('taskAuthoring.page.onHold')
              : t('taskAuthoring.page.cancelled')}
          </span>
          {statusChangeReason ? `: ${statusChangeReason}` : null}
        </InlineNote>
      ) : null}
      {task.snapshot?.summary ? <TaskSummary text={task.snapshot.summary} /> : null}
      <TaskScopeRow
        specId={specId}
        taskId={task.id}
        taskTitle={task.title || task.id}
        onEdit={onOpenDocument}
      />
      {lifecycleError ? (
        <div className="mt-3">
          {lifecycleError instanceof StashDropFailed ? (
            <Alert role="alert" tone="danger">
              {stashDropFailedText(t, lifecycleError)}
            </Alert>
          ) : (
            <RefusalAlert error={lifecycleError} />
          )}
        </div>
      ) : null}
      {projectionFailed ? (
        <Alert
          id={NOW_STALE_REASON_ID}
          className="mt-3"
          tone="attention"
          title={t('taskAuthoring.page.loadFailed')}
          actions={
            <Button size="sm" variant="secondary" onClick={onRetryProjection}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : null}
    </div>
  );
  // The Now block, directly under the identity; a cancelled Task has no workflow section.
  const now =
    projection && nowShown ? (
      <div key="now" className={cn('min-w-0', twoColumns && mainColumnItem)}>
        <TaskNow
          specId={specId}
          taskId={task.id}
          typeTitle={typeTitle}
          resource={resource}
          projection={projection}
          {...(lifecyclePrimary ? { primary: lifecyclePrimary } : {})}
          {...(onCancelTask ? { onCancelTask } : {})}
          {...(onRemoveTask ? { onRemoveTask } : {})}
          onOpenDocument={onOpenDocument}
          {...(onOpenHistory ? { onOpenHistory } : {})}
          {...(onOpenWorkflow ? { onOpenWorkflow } : {})}
          {...(onOpenFeedback ? { onOpenFeedback } : {})}
          {...(onViewChanges ? { onViewChanges } : {})}
          onOpenNotes={() =>
            void navigate({
              to: '/specs/$specId/notes',
              params: { specId },
              search: { collection },
            })
          }
        />
      </div>
    ) : null;
  // Sessions follow NOW; below a 40rem page NOW is a flush band whose edge separates them (A1).
  const sessions = (
    <div
      key="sessions"
      className={cn(
        workspaceSectionDivider,
        'empty:hidden',
        now ? '@max-[40rem]/app-content:border-t-0' : 'border-t-0 pt-0',
        twoColumns && mainColumnItem,
      )}
    >
      <TaskSessionsSection specId={specId} taskId={task.id} workspace={workspace} />
    </div>
  );
  // One Secondary element in both arrangements: a crossing moves it without remounting.
  const secondary = secondaryReady ? (
    <div
      key="secondary"
      ref={setSecondary}
      className={
        twoColumns ? cn('col-start-2 row-span-3 row-start-2 min-w-0', opensColumn) : secondaryInline
      }
      data-task-column="secondary"
    >
      <TaskDependenciesSection
        specId={specId}
        taskId={task.id}
        taskTitle={task.title || task.id}
        revision={resource.revision}
        dependsOn={resource.dependsOn}
        tasks={otherTasks}
        candidates={projection?.taskAuthoring?.dependencyCandidates ?? []}
        editable={lifecycle?.editDependencies.kind === 'allowed'}
        started={resource.position.state !== 'not-started'}
        onOpenTask={(taskId) =>
          void navigate({
            to: '/specs/$specId/tasks/$taskId',
            params: { specId, taskId },
            search: { collection },
          })
        }
        onLoadLatest={onReload}
      />
      <TaskDocumentsSection
        specId={specId}
        taskId={task.id}
        ownContext={contextView.explicit}
        onOpenDocument={onOpenDocument}
      />
      <TaskContextSection
        specId={specId}
        specTitle={workspace?.title ?? specId}
        taskId={task.id}
        revision={resource.revision}
        view={contextView}
        names={contextNames}
        specificationDocuments={(workspace?.documents ?? []).map((document) => ({
          id: document.id,
          title: document.title,
          ...(document.filename ? { filename: document.filename } : {}),
        }))}
        editable={lifecycle?.editContext.kind === 'allowed'}
        openTarget={openTarget}
        onLoadLatest={onReload}
        started={resource.position.state !== 'not-started'}
      />
      {/* Each brings its own band; one that renders nothing (a Task without notes) leaves none. */}
      {contributed.map(({ id, Component }) => (
        <Component key={id} specId={specId} taskId={task.id} workspace={workspace} />
      ))}
      {/* The Specification's checkout, where the Task's work is uncommitted (B2). */}
      <div className={cn(workspaceSectionDivider, 'empty:hidden')}>
        <CheckoutRepository
          specId={specId}
          title={workspace?.title ?? specId}
          commitHeld={interruptedCommitHeld}
        />
      </div>
    </div>
  ) : null;

  return (
    <div ref={setRoot} className="@container/task min-w-0" data-task-columns={twoColumns ? 2 : 1}>
      {/* Measured instead of the content, whose height changes with the arrangement. */}
      <div ref={setSentinel} aria-hidden="true" className="h-0" data-task-sentinel="" />
      {/* The same keyed children in both arrangements; only the boxes change. The last grid row is
        flexible, so Secondary (spanning the rows under the identity) never stretches Main's rows. */}
      <div
        className={
          twoColumns ? cn(mainSecondaryGrid, 'grid-rows-[auto_auto_auto_1fr]') : singleColumn
        }
      >
        {identity}
        {now}
        {sessions}
        {secondary}
      </div>
    </div>
  );
}

/**
 * The Task's summary on one line (SD2): "Show more" appears only when it runs past that line and
 * shows it in full; "Show less" folds it back.
 */
function TaskSummary({ text }: { readonly text: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || expanded) {
      return;
    }

    const measure = () => setOverflowing(node.scrollWidth > node.clientWidth + 1);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    measure();

    return () => observer?.disconnect();
  }, [text, expanded]);

  return (
    <div className="mt-2 grid min-w-0 justify-items-start gap-1" data-task-summary="">
      <Typography
        ref={ref}
        id={id}
        as="p"
        variant="body-md"
        className={cn(
          'w-full min-w-0 text-content-secondary',
          expanded ? '[overflow-wrap:anywhere]' : 'truncate',
        )}
      >
        {text}
      </Typography>
      {overflowing || expanded ? (
        <DisclosureToggle
          expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('taskDetails.showLess') : t('taskDetails.showMore')}
        </DisclosureToggle>
      ) : null}
    </div>
  );
}
