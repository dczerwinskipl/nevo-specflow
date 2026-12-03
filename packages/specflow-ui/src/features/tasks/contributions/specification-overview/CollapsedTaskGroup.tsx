import { InformationList, Typography } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TaskGroupHeader } from '../../list/TaskGroupHeader';
import { TaskRow } from '../../list/TaskRow';
import { getGroupTone } from '../../list/presentation';
import { useTaskListState } from '../../list/useTaskListState';
import type { SpecificationWorkSectionContext } from '../../../specs';

/**
 * A group the Overview summarises by its count only (`TaskOverview.compact`: Done, Cancelled): the
 * same banded group header as the other groups, collapsed by default (owner, 2026-11-30). Opened,
 * it shows its Tasks in place, read with the Tasks page's own group filter (`?group=<id>`), so the
 * rows are the Tasks page's rows and nothing is read while it stays closed.
 */
export function CollapsedTaskGroup({
  specId,
  group,
  expanded,
  onToggle,
  actions,
  specificationTitle,
}: {
  readonly specId: string;
  readonly group: { readonly groupId: string; readonly name: string; readonly count: number };
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly actions: SpecificationWorkSectionContext['actions'];
  readonly specificationTitle: string;
}) {
  const headingId = `tasks-summary-group-${group.groupId}`;
  const bodyId = `${headingId}-rows`;

  return (
    <section
      className="grid min-w-0 gap-1 rounded-control pt-3"
      aria-labelledby={headingId}
      data-summary-group={group.groupId}
      data-summary-compact=""
    >
      <TaskGroupHeader
        // The Runtime's group name, as configured: no copy of the UI's own.
        name={group.name}
        count={group.count}
        isCollapsed={!expanded}
        tone={getGroupTone({ id: group.groupId, name: group.name, collapsed: true, rows: [] })}
        controlsId={bodyId}
        headingId={headingId}
        onToggle={onToggle}
      />
      {expanded ? (
        <div id={bodyId} className="grid min-w-0 gap-1">
          <GroupRows
            specId={specId}
            groupId={group.groupId}
            headingId={headingId}
            actions={actions}
            specificationTitle={specificationTitle}
          />
        </div>
      ) : null}
    </section>
  );
}

function GroupRows({
  specId,
  groupId,
  headingId,
  actions,
  specificationTitle,
}: {
  readonly specId: string;
  readonly groupId: string;
  readonly headingId: string;
  readonly actions: SpecificationWorkSectionContext['actions'];
  readonly specificationTitle: string;
}) {
  const { t } = useTranslation();
  const state = useTaskListState(specId, { group: groupId });
  if (state.status !== 'ready') {
    return (
      <Typography
        as="p"
        variant="body-sm"
        className="px-2 py-2 text-content-secondary"
        role={state.status === 'failed' ? 'alert' : 'status'}
      >
        {state.status === 'failed' ? t('taskOverview.summary.groupFailed') : t('common.loading')}
      </Typography>
    );
  }

  const rows = state.view.groups.find((group) => group.id === groupId)?.rows ?? [];
  const titleOf = (taskId: string) =>
    state.view.taskTitles?.[taskId] ?? rows.find((row) => row.id === taskId)?.title;

  return (
    <InformationList aria-labelledby={headingId}>
      {rows.map((row) => (
        <TaskRow
          key={row.id}
          row={row}
          fullTaskHref={actions.fullTaskHref(row.id)}
          onOpen={(taskId) => actions.openTask(taskId)}
          specificationTitle={specificationTitle}
          titleOf={titleOf}
          inGroup
        />
      ))}
    </InformationList>
  );
}
