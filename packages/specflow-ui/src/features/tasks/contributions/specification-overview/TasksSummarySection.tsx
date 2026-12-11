import type { ReactNode } from 'react';
import { Alert, Button, EmptyState, InformationList, cn } from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { FeatureUnavailable } from '../../../../app/errors/FeatureUnavailable';
import { collectionContainer } from '../../../../shared/operational-list';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import type { SpecificationWorkSectionContext } from '../../../specs';
import { useSpecificationWorkflow } from '../../execution/specification/SpecificationWorkflow';
import { taskListDigestOf } from '../../execution/now/nowModel';
import { TaskGroupHeader } from '../../list/TaskGroupHeader';
import { useSupportSectionChoice } from '../../authoring/supportSectionState';
import { TaskRow } from '../../list/TaskRow';
import { taskListViewOf } from '../../list/taskListModel';
import { activeWorkStateOf } from '../../list/activeWorkState';
import { taskStepTitlesOf } from '../../read-model';
import { getGroupTone } from '../../list/presentation';
import { useOverviewTaskList } from '../../list/useOverviewTaskList';
import { emptyTasks } from '../../overview/tasksStepLine';
import { productIcons } from '../../../../shared/product-icons';
import { unreadableCauseOfSection, unreadableCopy } from '../../../../shared/unreadable/unreadable';

/** The visit-scoped choice key of one Overview Tasks group. */
const groupChoiceKey = (specId: string, groupId: string) => `overview/${specId}/tasks/${groupId}`;

/**
 * One group's open or collapsed state: the group's configured `collapsed` (Done, by default) until
 * the user toggles it; the toggle is remembered for the visit (`useSupportSectionChoice`), so
 * leaving the Overview and coming back keeps it.
 */
function GroupDisclosure({
  choiceKey,
  defaultOpen,
  children,
}: {
  readonly choiceKey: string;
  readonly defaultOpen: boolean;
  readonly children: (expanded: boolean, setExpanded: (open: boolean) => void) => ReactNode;
}) {
  const [choice, choose] = useSupportSectionChoice(choiceKey);

  return children(choice ?? defaultOpen, choose);
}

/**
 * The line of a Tasks section without Tasks: when the workflow creates them, else "No tasks yet";
 * a workflow that ended creates no more, so it never says "yet" there.
 */
export function emptyTasksLine(
  t: TFunction,
  projection: WorkflowActionProjection | undefined,
): string {
  const empty = emptyTasks(t, projection);

  return empty.line ?? empty.title;
}

/**
 * The Overview's Tasks (spec §5.5): the full list in the Runtime's configured grouping, read with
 * the Tasks page's own read (`GET /api/specs/:specId/tasks`, the one NOW's Next comes from, read
 * again when the polled workspace's Task groups or open attempts change). Every group shows under
 * the one group header of every grouped list with all its Tasks on the Tasks page's `TaskRow`,
 * without a column header; a group starts collapsed when the grouping says so (Done), and the
 * user's toggle is remembered for the visit. The shared section header holds the exact count, All
 * tasks and, when the projection allows it, New task as its `+` add control. Without Tasks the
 * section keeps its place with the line naming the workflow step that produces them.
 */
export function TasksSummarySection({ specId, data, actions }: SpecificationWorkSectionContext) {
  const { t } = useTranslation();
  const workflow = useSpecificationWorkflow();
  const stepTitleOf = taskStepTitlesOf(workflow?.projection?.specification?.taskTypes);
  const list = useOverviewTaskList(
    specId,
    taskListDigestOf({ groups: data.taskGroups, activeWorks: data.activeWorks ?? [] }),
  );
  const workStateOf = activeWorkStateOf(data.activeWorks);
  const availability = data.sectionAvailability?.tasks;
  if (
    availability === 'unavailable' &&
    data.sectionUnavailableReason?.tasks === 'not_implemented'
  ) {
    return <FeatureUnavailable className="border-none" />;
  }

  if (availability === 'forbidden') {
    return (
      <Alert tone="attention" title={t('specification.resourceAccessDeniedTitle')}>
        {t('specification.resourceAccessDeniedDescription')}
      </Alert>
    );
  }

  if (availability === 'unavailable') {
    // The Runtime could not read the Tasks now: `source_busy` (busy or recovering from a stop) or
    // `source_unavailable` (also a file it cannot read). Transient, so it says so and offers Retry.
    return (
      <Alert tone="attention" role="status" title={t('specification.tasksUnreadableTitle')}>
        <p>
          {t(
            unreadableCopy(unreadableCauseOfSection(data.sectionUnavailableReason?.tasks))
              .description,
          )}
        </p>
        <Button
          className="mt-3"
          variant="secondary"
          size="sm"
          onClick={() => void actions.refresh()}
        >
          {t('common.retry')}
        </Button>
      </Alert>
    );
  }

  const view = list.data ? taskListViewOf(list.data) : undefined;
  const groups = view?.groups.filter((group) => group.rows.length > 0) ?? [];
  const total = groups.reduce((count, group) => count + group.rows.length, 0);
  const openNewTask = workflow?.openNewTask;
  const header = (
    <WorkspaceSection.Header
      id="tasks-summary-heading"
      headingTag="h2"
      title={t('specification.tasksHeading')}
      icon={productIcons.task.collection}
      {...(total > 0 ? { count: total } : {})}
      viewAll={{ label: t('taskOverview.summary.allTasks'), onPress: () => actions.openTasks() }}
      {...(openNewTask
        ? { add: { label: t('taskAuthoring.tasks.newTask'), onPress: openNewTask } }
        : {})}
    />
  );

  if (!view) {
    return (
      <WorkspaceSection aria-labelledby="tasks-summary-heading" data-tasks-summary="">
        {header}
        {/* Before the first answer the section keeps its place: no false empty state. */}
        {list.isError ? (
          <Alert role="alert" tone="attention" title={t('taskOverview.page.failed')}>
            <Button variant="secondary" size="sm" onClick={() => void list.refetch()}>
              {t('common.retry')}
            </Button>
          </Alert>
        ) : null}
      </WorkspaceSection>
    );
  }

  if (groups.length === 0) {
    return (
      <WorkspaceSection aria-labelledby="tasks-summary-heading" data-tasks-summary="">
        {header}
        <EmptyState variant="inline" title={emptyTasksLine(t, workflow?.projection)} />
      </WorkspaceSection>
    );
  }

  // The titles of the Tasks the rows' facts name (the Runtime's `taskTitles`), else the listed
  // Tasks: "Waiting for <title>".
  const titles = new Map(
    groups.flatMap((group) => group.rows.map((row) => [row.id, row.title] as const)),
  );
  const titleOf = (taskId: string) => view.taskTitles?.[taskId] ?? titles.get(taskId);

  return (
    <WorkspaceSection aria-labelledby="tasks-summary-heading" data-tasks-summary="">
      {header}
      {/*
       * One divider style throughout: the groups are divided like the rows inside them (the list
       * item's divider, on the same rounded box), so a group boundary reads like a row boundary.
       */}
      <div className={cn(collectionContainer, 'grid min-w-0 divide-y divide-border-subtle')}>
        {groups.map((group) => {
          const headingId = `tasks-summary-group-${group.id}`;
          const bodyId = `${headingId}-rows`;

          return (
            <GroupDisclosure
              key={group.id}
              choiceKey={groupChoiceKey(data.id, group.id)}
              defaultOpen={!group.collapsed}
            >
              {(expanded, setExpanded) => (
                <section
                  className="grid min-w-0 gap-1 rounded-control pt-3"
                  aria-labelledby={headingId}
                  data-summary-group={group.id}
                >
                  {/* The group's name and count lead it, in the one group header of every grouped
                  list (the Tasks page's, the Specifications list's): its rows never repeat the state. */}
                  <TaskGroupHeader
                    // The Runtime's group name, as configured: no copy of the UI's own.
                    name={group.name}
                    count={group.rows.length}
                    isCollapsed={!expanded}
                    tone={getGroupTone(group)}
                    controlsId={bodyId}
                    headingId={headingId}
                    onToggle={() => setExpanded(!expanded)}
                  />
                  {expanded ? (
                    <div id={bodyId} className="grid min-w-0 gap-1">
                      <InformationList aria-labelledby={headingId}>
                        {group.rows.map((row) => (
                          <TaskRow
                            key={row.id}
                            row={row}
                            fullTaskHref={actions.fullTaskHref(row.id)}
                            onOpen={(taskId) => actions.openTask(taskId)}
                            specificationTitle={data.title}
                            titleOf={titleOf}
                            stepTitleOf={stepTitleOf}
                            workStateOf={workStateOf}
                            inGroup
                          />
                        ))}
                      </InformationList>
                    </div>
                  ) : null}
                </section>
              )}
            </GroupDisclosure>
          );
        })}
      </div>
    </WorkspaceSection>
  );
}
