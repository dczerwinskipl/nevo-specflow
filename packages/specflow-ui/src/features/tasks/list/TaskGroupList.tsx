import { useState, type ReactNode } from 'react';
import { InformationList, cn } from '@nevo/ui';
import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { collectionContainer } from '../../../shared/operational-list';
import { useSupportSectionChoice } from '../authoring/supportSectionState';
import type { TaskStepTitle } from '../read-model';
import { getGroupTone } from './presentation';
import { TaskGroupHeader } from './TaskGroupHeader';
import { TaskRow } from './TaskRow';
import type { TaskListGroupView } from './taskListModel';

export interface TaskGroupListProps {
  readonly groups: readonly TaskListGroupView[];
  readonly fullTaskHref: (taskId: string) => string;
  readonly onOpenTask: (taskId: string) => void;
  readonly titleOf?: (taskId: string) => string | undefined;
  readonly specificationTitle?: string;
  readonly stepTitleOf?: TaskStepTitle;
  readonly workStateOf?: (taskId: string) => ActiveWorkState | undefined;
  /** The Tasks automation starts itself. */
  readonly queued?: ReadonlySet<string>;
  /**
   * Visit-scoped key prefix (e.g. `specId`) so group expand/collapse state persists across
   * Overview and Tasks navigation during the visit.
   */
  readonly choiceScope?: string;
  /** Active search forces matching groups expanded without overwriting remembered choices. */
  readonly searching?: boolean;
  /** When filtered to one group (`?group=<id>`), render its rows directly without a group header. */
  readonly focusGroup?: string;
  /** Whether to show the monospace Task key in each row's identity line. */
  readonly showTaskKey?: boolean;
  /** Element id prefix for group headings and lists. */
  readonly idPrefix?: string;
  /** Optional `data-*` attribute marker on each group wrapper (`data-task-group` or `data-summary-group`). */
  readonly groupDataAttr?: 'task' | 'summary';
}

function PersistedGroupDisclosure({
  choiceKey,
  defaultOpen,
  searching,
  children,
}: {
  readonly choiceKey: string;
  readonly defaultOpen: boolean;
  readonly searching: boolean;
  readonly children: (expanded: boolean, setExpanded: (open: boolean) => void) => ReactNode;
}) {
  const [choice, choose] = useSupportSectionChoice(choiceKey);
  const expanded = searching ? true : (choice ?? defaultOpen);

  return children(expanded, choose);
}

/**
 * Shared grouped Task inventory used by both Specification Overview (`TasksSummarySection`) and
 * the Tasks page (`TasksPage`). Keeps group headers, spacing, row rendering and visit-scoped
 * collapse memory consistent across both screens.
 */
export function TaskGroupList({
  groups,
  fullTaskHref,
  onOpenTask,
  titleOf,
  specificationTitle,
  stepTitleOf,
  workStateOf,
  queued,
  choiceScope,
  searching = false,
  focusGroup,
  showTaskKey = true,
  idPrefix = 'task-group',
  groupDataAttr = 'task',
}: TaskGroupListProps) {
  // Keep local collapse state at the list level so groups unmounted during search remember their state.
  const [localChoices, setLocalChoices] = useState<Readonly<Record<string, boolean>>>({});

  return (
    <div className={cn(collectionContainer, 'grid min-w-0 gap-2 @min-[40rem]/collection:gap-2.5')}>
      {groups.map((group) => {
        const headingId = `${idPrefix}-${group.id}-heading`;
        const listId = `${idPrefix}-${group.id}`;
        const rows = (
          <InformationList id={listId} aria-labelledby={focusGroup ? undefined : headingId}>
            {group.rows.map((row) => (
              <TaskRow
                key={row.id}
                row={row}
                fullTaskHref={fullTaskHref(row.id)}
                onOpen={onOpenTask}
                {...(specificationTitle ? { specificationTitle } : {})}
                {...(titleOf ? { titleOf } : {})}
                {...(stepTitleOf ? { stepTitleOf } : {})}
                {...(workStateOf ? { workStateOf } : {})}
                {...(queued?.has(row.id) ? { queued: true } : {})}
                inGroup={!showTaskKey}
              />
            ))}
          </InformationList>
        );

        if (focusGroup) {
          return (
            <div key={group.id} className="grid min-w-0" data-task-group={group.id}>
              {rows}
            </div>
          );
        }

        const groupAttr =
          groupDataAttr === 'summary'
            ? { 'data-summary-group': group.id }
            : { 'data-task-group': group.id };

        const renderGroup = (expanded: boolean, setExpanded: (open: boolean) => void) => (
          <section
            key={group.id}
            className="grid min-w-0 gap-1.5"
            aria-labelledby={headingId}
            {...groupAttr}
          >
            <div id={groupHeadingId(idPrefix, group.id)} data-group-header="">
              <TaskGroupHeader
                name={group.name}
                count={group.rows.length}
                isCollapsed={!expanded}
                tone={getGroupTone(group)}
                controlsId={listId}
                headingId={headingId}
                searching={searching}
                onToggle={() => setExpanded(!expanded)}
              />
            </div>
            {expanded ? rows : null}
          </section>
        );

        if (choiceScope) {
          return (
            <PersistedGroupDisclosure
              key={group.id}
              choiceKey={`tasks/${choiceScope}/${group.id}`}
              defaultOpen={!group.collapsed}
              searching={searching}
            >
              {renderGroup}
            </PersistedGroupDisclosure>
          );
        }

        const expanded = searching ? true : (localChoices[group.id] ?? !group.collapsed);

        return renderGroup(expanded, (open) =>
          setLocalChoices((previous) => ({ ...previous, [group.id]: open })),
        );
      })}
    </div>
  );
}

const groupHeadingId = (idPrefix: string, groupId: string) => `${idPrefix}-${groupId}-wrapper`;
