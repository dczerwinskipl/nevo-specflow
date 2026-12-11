import { Fragment, type MouseEvent, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Icon, InformationList, StatusIndicator, Typography, cn } from '@nevo/ui';
import {
  CollectionSupportingLine,
  SemanticSupportingLine,
  collectionPrimaryLink,
} from '../../../shared/operational-list';
import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { activeWorkLook } from '../execution/now/TaskWorkRow';
import { nowToneText, type NowMark } from '../execution/now/NowRows';
import { taskRequiresAttention, type TaskStepTitle } from '../read-model';
import type { TaskListRowView } from './taskListModel';
import { taskRowAttention, taskRowLines } from './taskRowLine';
// MOCK (#361): the task scope gate's mark on a row; without the mock's provider nothing changes.
import { useTaskScopeMock } from '../../../mocks/task-scope-readiness/TaskScopeMock.stories-support';

export interface TaskRowProps {
  readonly row: TaskListRowView;
  readonly fullTaskHref: string;
  readonly onOpen: (taskId: string) => void;
  /** The Specification's title, for "<specification> cannot continue until it moves". */
  readonly specificationTitle?: string;
  /** The titles of the Specification's Tasks the caller knows, for "Waiting for <title>". */
  readonly titleOf?: (taskId: string) => string | undefined;
  /** Names the step of the row's position ("UI · Design"), when the caller holds the step titles. */
  readonly stepTitleOf?: TaskStepTitle;
  /** The Overview's preview: the Task's key is left to the Tasks page. */
  readonly inGroup?: boolean;
  /** The state of the Task's open attempt (the workspace's `activeWorks`), when it has one. */
  readonly workStateOf?: (taskId: string) => ActiveWorkState | undefined;
}

/** A started Task's next step is ready: the start mark of Next. */
const readyToContinueMark: NowMark = { icon: 'circle-play', className: nowToneText.info };

/**
 * Where an In progress Task's started work is, in place of its kind (owner, 2026-12-11): its open
 * attempt's state with the NOW row's mark ("Implementation · Agent working", the spinner), or, with
 * no open attempt and its next step ready, "Review · Ready to continue" with the start mark.
 */
function startedWorkOf(
  row: TaskListRowView,
  t: TFunction,
  workStateOf: TaskRowProps['workStateOf'],
): { readonly mark: NowMark; readonly text: string; readonly tone?: string } | undefined {
  if (row.statusId !== 'in-progress') {
    return undefined;
  }

  const work = workStateOf?.(row.id);
  if (work) {
    const look = activeWorkLook[work];

    return {
      mark: look.mark,
      text: t(`workflowExecution.now.activeWorks.state.${work}`),
      ...(look.tone === 'attention' || look.tone === 'danger'
        ? { tone: nowToneText[look.tone] }
        : {}),
    };
  }

  return row.runState === 'ready'
    ? { mark: readyToContinueMark, text: t('taskOverview.row.readyToContinue') }
    : undefined;
}

/**
 * The Task row of the Overview's Tasks and the Tasks page (owner, 2026-12-11): the state mark, the
 * title as the row's link, then `type · step` (the key before them on the Tasks page) and a chevron;
 * an In progress Task's started work reads `step · state` instead, with its state's mark.
 * The group's heading says the state, so the row says it only when it adds something ("Waiting for
 * …"); the Engine's attention overlay and a hold reason or the dependencies follow under it. The
 * title is a real link to the Full Task (a new window from the browser's own link menu).
 */
export function TaskRow({
  row,
  fullTaskHref,
  onOpen,
  specificationTitle,
  titleOf,
  stepTitleOf,
  inGroup = false,
  workStateOf,
}: TaskRowProps) {
  const { t } = useTranslation();
  const scopeMock = useTaskScopeMock()?.gate;
  const scopeMissing =
    scopeMock?.variant === 'rows' && scopeMock.failing.some((task) => task.taskId === row.id);
  const lines = taskRowLines(row, t, specificationTitle, titleOf);
  // Two supporting lines (an overlay and the hold reason) share the two-line budget.
  const both = lines.overlay !== undefined && lines.text !== undefined;
  const step = row.stepId ? (stepTitleOf?.(row.typeId, row.stepId) ?? undefined) : undefined;
  // Without the step's title (a type the projection no longer lists) the state stands alone.
  const started = startedWorkOf(row, t, workStateOf);
  const state = started ? (
    <span className={started.tone} data-task-work-state="">
      {started.text}
    </span>
  ) : undefined;
  // `type · step`, or for started work `step · state` (the kind gives way to what is happening).
  const identity: ReactNode[] = [
    inGroup ? undefined : row.id,
    started ? undefined : row.typeTitle,
    step,
    state,
  ].filter(Boolean);
  const { status } = lines;
  const mark = started ? (
    <Icon name={started.mark.icon} size="sm" className={cn('shrink-0', started.mark.className)} />
  ) : status.icon ? (
    <Icon name={status.icon} size="sm" className={cn('shrink-0', status.iconClassName)} />
  ) : status.indicator ? (
    <StatusIndicator tone={status.indicator} />
  ) : null;

  return (
    <InformationList.Item
      interactive
      className="py-3"
      data-row-task={row.id}
      data-task-status={row.statusId}
      {...(taskRequiresAttention(taskRowAttention(row)) ? { 'data-task-attention': 'true' } : {})}
    >
      <InformationList.Content>
        <div className="flex min-w-0 items-start gap-3">
          <span
            className="flex h-[1lh] w-4 shrink-0 items-center justify-center text-title-sm"
            aria-hidden="true"
            data-task-mark=""
          >
            {mark}
          </span>
          <div className="grid min-w-0 flex-1 gap-1">
            <Typography as="h3" variant="title-sm" className="min-w-0 text-content-primary">
              <a
                href={fullTaskHref}
                className={collectionPrimaryLink}
                data-focus-ring="delegated"
                onClick={(event: MouseEvent) => {
                  // A modified click keeps the browser's own behaviour (a new tab or window).
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
                    return;
                  }

                  event.preventDefault();
                  onOpen(row.id);
                }}
              >
                {row.title ?? row.id}
              </a>
            </Typography>
            {identity.length > 0 ? (
              <Typography
                as="div"
                variant="body-sm"
                className="min-w-0 text-content-secondary [overflow-wrap:anywhere]"
                data-task-identity
              >
                {inGroup ? null : (
                  <>
                    <span className="font-mono">{row.id}</span>
                    {identity.length > 1 ? ' · ' : null}
                  </>
                )}
                {identity.slice(inGroup ? 0 : 1).map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 ? ' · ' : null}
                    {part}
                  </Fragment>
                ))}
              </Typography>
            ) : null}
            <div className="grid min-w-0 content-start gap-1 empty:hidden" data-task-status-cell>
              {scopeMissing ? (
                <Typography as="p" variant="body-sm" className="min-w-0">
                  <SemanticSupportingLine
                    line={{
                      text: t('taskOverview.row.scopeInitialOnly'),
                      icon: 'circle-alert',
                      tone: 'attention',
                    }}
                    clamp
                  />
                </Typography>
              ) : null}
              {lines.statusAddsDetail ? (
                <CollectionSupportingLine>{status.text}</CollectionSupportingLine>
              ) : null}
              {lines.overlay ? (
                <Typography
                  as="p"
                  variant="body-sm"
                  className="min-w-0"
                  data-task-overlay
                  {...(both ? { title: lines.overlay.text } : {})}
                >
                  <SemanticSupportingLine
                    line={{
                      text: lines.overlay.text,
                      icon: lines.overlay.icon,
                      tone: lines.overlay.tone,
                    }}
                    clamp={both ? 1 : true}
                  />
                </Typography>
              ) : null}
              {lines.text ? (
                <CollectionSupportingLine
                  {...(both ? { className: 'line-clamp-1', title: lines.text } : {})}
                >
                  {lines.text}
                </CollectionSupportingLine>
              ) : null}
            </div>
          </div>
          <span className="flex h-[1lh] shrink-0 items-center text-title-sm" aria-hidden="true">
            <Icon name="chevron-right" size="sm" className="text-content-muted" />
          </span>
        </div>
      </InformationList.Content>
    </InformationList.Item>
  );
}
