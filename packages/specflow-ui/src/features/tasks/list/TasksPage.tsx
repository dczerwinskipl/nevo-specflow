import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import { Alert, Button, EmptyState, TextInput, Typography, cn } from '@nevo/ui';
import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import { FilterChip } from '../../../shared/operational-list';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { TaskProgress } from '../execution/progress/TaskProgress';
import type { EmptyTasks } from '../overview/tasksStepLine';
import { TaskGroupList } from './TaskGroupList';
import type { TaskListView } from './taskListModel';
import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import type { TaskStepTitle } from '../read-model';

export type TaskListState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly retry: () => void }
  | { readonly status: 'ready'; readonly view: TaskListView };

export interface TasksPageProps {
  readonly state: TaskListState;
  /** `?blocking=specification`: only the Tasks the Specification's `tasks-stuck` names. */
  readonly blocking: boolean;
  /**
   * `?group=<groupId>` (the Overview's "N more in <group>"): only the Tasks of that group, which the
   * page opens expanded. Never together with `blocking`.
   */
  readonly group?: string;
  readonly fullTaskHref: (taskId: string) => string;
  readonly onOpenTask: (taskId: string) => void;
  /** Clears the filter, blocking or group (replaces the history entry). */
  readonly onClearFilter: () => void;
  /** Present when the projection allows creating a Task. */
  readonly onNewTask?: () => void;
  /** A notice above the list (New task could not be checked). */
  readonly notice?: ReactNode;
  /** What the list without Tasks says (shared with the Overview); "No tasks yet" when absent. */
  readonly empty?: EmptyTasks;
  /** The Specification's title, named by a row its `tasks-stuck` keeps waiting. */
  readonly specificationTitle?: string;
  /** Names the step of each row (`type · step`), from the Specification projection. */
  readonly stepTitleOf?: TaskStepTitle;
  /** The state of a Task's open attempt (the workspace's `activeWorks`), for In progress rows. */
  readonly workStateOf?: (taskId: string) => ActiveWorkState | undefined;
  /** Visit-scoped key prefix (e.g. `specId`) to persist group collapse state across Overview and Tasks. */
  readonly choiceScope?: string;
  /** Whether to show the monospace Task key on each row (default true). */
  readonly showTaskKey?: boolean;
  /** The Tasks automation starts itself. */
  readonly queued?: ReadonlySet<string>;
  /** The way to automation's panel, named after its state; absent where it is not offered. */
  readonly automation?: { readonly label: string; readonly onOpen: () => void };
  /** Specification-wide In progress count (keeps progress bar consistent while filtering). */
  readonly inProgress?: number;
  /** Specification-wide Ready to start count (keeps progress bar consistent while filtering). */
  readonly ready?: number;
}

export function TasksPage({
  state,
  blocking,
  group: focusGroup,
  fullTaskHref,
  onOpenTask,
  onClearFilter,
  onNewTask,
  notice,
  empty,
  specificationTitle,
  stepTitleOf,
  workStateOf,
  choiceScope,
  showTaskKey = true,
  queued,
  automation,
  inProgress,
  ready,
}: TasksPageProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  const actions =
    onNewTask || automation ? (
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {automation ? (
          <Button size="sm" variant="secondary" leadingIcon={Zap} onClick={automation.onOpen}>
            {automation.label}
          </Button>
        ) : null}
        {onNewTask ? (
          <Button size="sm" variant="secondary" leadingIcon="plus" onClick={onNewTask}>
            {t('taskAuthoring.tasks.newTask')}
          </Button>
        ) : null}
      </div>
    ) : null;

  if (state.status === 'loading') {
    return <LoadingPresentation shape="list" label={t('taskOverview.page.loading')} fetching />;
  }

  if (state.status === 'failed') {
    return (
      <Alert role="alert" tone="attention" title={t('taskOverview.page.failed')}>
        <Button variant="secondary" size="sm" onClick={state.retry}>
          {t('common.retry')}
        </Button>
      </Alert>
    );
  }

  const { view } = state;
  // The Tasks the rows' facts name (the Runtime's `taskTitles`, also when a filter leaves them
  // out), else the listed Tasks: "Waiting for <title>", "after <title>", "holds up <title>".
  const titles = new Map(
    view.groups.flatMap((group) => group.rows.map((row) => [row.id, row.title] as const)),
  );
  const titleOf = (taskId: string) => view.taskTitles?.[taskId] ?? titles.get(taskId);
  const needle = query.trim().toLowerCase();
  const groups = view.groups
    .map((group) => ({
      ...group,
      rows: needle
        ? group.rows.filter(
            (row) =>
              row.id.toLowerCase().includes(needle) ||
              (row.title ?? '').toLowerCase().includes(needle),
          )
        : group.rows,
    }))
    .filter((group) => group.rows.length > 0);
  const listed = view.groups.reduce((count, group) => count + group.rows.length, 0);
  const visible = groups.reduce((count, group) => count + group.rows.length, 0);
  // Filtering/search match count ("N of M shown") stays separate from the Specification-wide progress bar.
  const filteredCount = view.filter
    ? t('taskOverview.page.shown', { matched: visible, total: view.filter.total })
    : needle && listed > 0
      ? t('taskOverview.page.shown', { matched: visible, total: listed })
      : undefined;
  // Cancelled Tasks are no part of the progress: with nothing else there is no progress to show.
  const progressCount = view.progress ? view.progress.total + (view.progress.ended ?? 0) : 0;
  const showProgress = Boolean(view.progress && progressCount > 0);
  const inProgressCount =
    inProgress ??
    (!view.filter
      ? view.groups.find((group) => group.id === 'in-progress')?.rows.length
      : undefined);
  const readyCount =
    ready ??
    (!view.filter ? view.groups.find((group) => group.id === 'ready')?.rows.length : undefined);
  const matched = view.filter?.matched ?? 0;
  // The group's name is the Runtime's (the one group listed); none when nothing matches now.
  const groupName = focusGroup
    ? view.groups.find((group) => group.id === focusGroup)?.name
    : undefined;
  const filterChip = blocking
    ? {
        text:
          matched > 0
            ? t('taskOverview.page.blocking', { count: matched })
            : t('taskOverview.page.nothingBlocks'),
        clear: t('taskOverview.page.clearBlocking'),
      }
    : focusGroup
      ? {
          // The name only: the section count says how many ("1 of 5 shown").
          text: groupName ?? t('taskOverview.page.groupUnnamed'),
          clear: groupName
            ? t('taskOverview.page.clearGroup', { group: groupName })
            : t('taskOverview.page.clearGroupUnnamed'),
        }
      : undefined;
  // Nothing to search before the Specification has a Task (running or ended alike).
  const searchable = (view.filter?.total ?? listed) > 0;

  return (
    <div className="grid gap-4" data-tasks-page="">
      {searchable || filterChip ? (
        <div className="grid w-full gap-3">
          {searchable ? (
            <TextInput
              aria-label={t('taskOverview.page.filterLabel')}
              placeholder={t('taskOverview.page.filterPlaceholder')}
              className="w-full"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {filterChip || filteredCount ? (
            <div className="flex flex-wrap items-center gap-3">
              {filterChip ? (
                <FilterChip
                  text={filterChip.text}
                  clearLabel={filterChip.clear}
                  onClear={onClearFilter}
                  dataAttributes={
                    blocking
                      ? { 'data-blocking-filter': '' }
                      : { 'data-group-filter': focusGroup ?? '' }
                  }
                />
              ) : null}
              {filteredCount ? (
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {filteredCount}
                </Typography>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {notice}
      <WorkspaceSection aria-label={t('specification.tasksHeading')}>
        {showProgress || actions ? (
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-4">
            {showProgress && view.progress ? (
              <div className={cn('min-w-0 flex-1', automation && 'basis-60')}>
                <TaskProgress
                  progress={view.progress}
                  {...(inProgressCount !== undefined ? { inProgress: inProgressCount } : {})}
                  {...(readyCount !== undefined ? { ready: readyCount } : {})}
                />
              </div>
            ) : (
              <span />
            )}
            {actions}
          </div>
        ) : null}
        {listed === 0 && !filterChip ? (
          <EmptyState
            variant="inline"
            title={empty?.title ?? t('specification.tasksEmptyTitle')}
            // The step that creates the Tasks, and that New task creates them now when offered
            // (whatever the stage); an ended workflow promises nothing.
            description={
              onNewTask
                ? empty?.line
                  ? `${empty.line} ${t('taskAuthoring.tasks.emptyDescription')}`
                  : t('taskAuthoring.tasks.emptyDescriptionAlone')
                : (empty?.line ??
                  (empty?.ended ? undefined : t('specification.tasksEmptyDescription')))
            }
          />
        ) : groups.length === 0 && (needle || focusGroup) ? (
          <Typography variant="body-sm" className="text-content-secondary">
            {needle ? t('taskOverview.page.noMatch') : t('taskOverview.page.groupEmpty')}
          </Typography>
        ) : (
          <TaskGroupList
            groups={groups}
            fullTaskHref={fullTaskHref}
            onOpenTask={onOpenTask}
            {...(specificationTitle ? { specificationTitle } : {})}
            titleOf={titleOf}
            {...(stepTitleOf ? { stepTitleOf } : {})}
            {...(workStateOf ? { workStateOf } : {})}
            {...(queued ? { queued } : {})}
            {...(choiceScope ? { choiceScope } : {})}
            searching={Boolean(needle)}
            {...(focusGroup ? { focusGroup } : {})}
            showTaskKey={showTaskKey}
          />
        )}
      </WorkspaceSection>
    </div>
  );
}
