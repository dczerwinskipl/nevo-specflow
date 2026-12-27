import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { RUNNING_WORK_STATES, type ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { useTranslation } from 'react-i18next';
import { ProgressDistribution, Typography, cn, type ProgressDistributionPart } from '@nevo/ui';
import { collectionWide } from '../../../../shared/operational-list';
import type { TaskProgressData } from '../../../specs/read-model';
import { progressBlockMeasure } from './measure';

/**
 * The Tasks by state, done first so the bar reads as progress, never as Task order (owner,
 * 2026-11-30): done (success), in progress (info), ready to start (the lighter neutral), the rest
 * waiting or blocked (the track), then ended without completing (muted). Cancelled Tasks are left
 * out: they are no part of what is left (owner, 2026-12-23). Counts the Runtime does not give on a
 * surface (in progress, ready) fall into the waiting part; nothing is recounted.
 */
export function taskProgressParts(
  progress: TaskProgressData,
  states: { readonly ready?: number | undefined; readonly inProgress?: number | undefined } = {},
): readonly ProgressDistributionPart[] {
  const open = Math.max(0, progress.total - progress.completed);
  const inProgress = Math.min(states.inProgress ?? 0, open);
  const ready = Math.min(states.ready ?? 0, open - inProgress);

  return [
    { tone: 'success', count: progress.completed },
    { tone: 'info', count: inProgress },
    { tone: 'neutral', count: ready },
    { tone: 'track', count: open - inProgress - ready },
    { tone: 'muted', count: progress.ended ?? 0 },
  ];
}

/** What the bar shows, in words: "1 of 11 tasks done: 1 in progress, 2 ready to start, 7 waiting". */
function taskProgressSummary(
  t: TFunction,
  count: string,
  parts: readonly ProgressDistributionPart[],
) {
  const of = (tone: ProgressDistributionPart['tone']) =>
    parts.find((part) => part.tone === tone)?.count ?? 0;
  const words = [
    ...(of('info') ? [t('taskOverview.progress.inProgress', { count: of('info') })] : []),
    ...(of('neutral') ? [t('taskOverview.progress.readyToStart', { count: of('neutral') })] : []),
    ...(of('track') ? [t('taskOverview.progress.waiting', { count: of('track') })] : []),
    ...(of('muted') ? [t('taskOverview.progress.ended', { count: of('muted') })] : []),
  ];

  return words.length
    ? t('taskOverview.progress.summary', { done: count, parts: words.join(', ') })
    : count;
}

/**
 * The Tasks' work by state, as NOW's Task bar counts it: agent work that runs now (`working`,
 * `stopping`), work the owner is doing themself (`owner-working`), and Tasks started but idle
 * (the rest of the Runtime's "In progress" group).
 */
export function taskWorkStatesOf(
  activeWorks: readonly ActiveWork[],
  inProgress: number | undefined,
): { readonly running: number; readonly ownerWorking: number; readonly started: number } {
  const running = activeWorks.filter((work) => RUNNING_WORK_STATES.has(work.state)).length;
  const ownerWorking = activeWorks.filter((work) => work.state === 'owner-working').length;

  return {
    running,
    ownerWorking,
    started: Math.max(0, (inProgress ?? 0) - running - ownerWorking),
  };
}

/**
 * The Task bar of NOW at the wait step: done (success), agent work running now (info), owner work
 * and started but not running (the lighter blue: owner-working, waiting for the owner, ready to
 * continue), the rest one track, then ended (muted); cancelled Tasks are left out.
 */
export function taskWorkParts(
  progress: TaskProgressData,
  states: { readonly running: number; readonly ownerWorking?: number; readonly started: number },
): readonly ProgressDistributionPart[] {
  const open = Math.max(0, progress.total - progress.completed);
  const running = Math.min(states.running, open);
  const started = Math.min(states.started + (states.ownerWorking ?? 0), open - running);

  return [
    { tone: 'success', count: progress.completed },
    { tone: 'info', count: running },
    { tone: 'info-subtle', count: started },
    { tone: 'track', count: open - running - started },
    { tone: 'muted', count: progress.ended ?? 0 },
  ];
}

/**
 * The Tasks of a Specifications list row: "Tasks: 5 of 9" and what else matters about them on one
 * line, over the bar. In columns the header says "Tasks". The bar's name says it in full, so the
 * short line is not read out as well.
 */
function CompactTaskProgress({
  progress,
  side,
  parts,
  summary,
}: {
  readonly progress: TaskProgressData;
  readonly side: string;
  readonly parts: readonly ProgressDistributionPart[];
  readonly summary: string;
}) {
  const { t } = useTranslation();

  return (
    <span className="flex min-w-0 flex-col gap-1" data-task-progress="">
      <span
        aria-hidden="true"
        className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3"
      >
        <span className="min-w-0 text-content-secondary">
          <span className={collectionWide.hidden}>{t('taskOverview.progress.tasksLabel')} </span>
          {t('taskOverview.progress.completedOf', {
            completed: progress.completed,
            total: progress.total,
          })}
        </span>
        {side ? (
          <span className="min-w-0 text-content-muted" data-task-progress-side="">
            {side}
          </span>
        ) : null}
      </span>
      <ProgressDistribution parts={parts} size="compact" aria-label={summary} />
    </span>
  );
}

/** The counts of a line that ends with an action: beside it, and under both where it is narrow. */
const besideAction =
  'order-last basis-full @min-[40rem]/app-content:order-none @min-[40rem]/app-content:ml-auto @min-[40rem]/app-content:basis-auto';

/**
 * NOW's Task progress at the wait step (owner, 2026-12-11): "5 of 12 tasks done" and, at its right,
 * "1 running · 4 ready"; the bar over the full width of NOW, the same width as the phase bar above
 * it. `ready` counts every Task Next may start (started ones ready to continue included).
 *
 * `compact`: the same states and bar on a Specifications list row ({@link CompactTaskProgress}); `label` names the Specification for assistive
 * technology, which does not see the row. The list's `ready` is the Runtime's Ready to start group.
 */
export function NowTaskProgress({
  progress,
  running,
  ownerWorking = 0,
  started,
  ready,
  variant = 'block',
  label,
  action,
}: {
  readonly progress: TaskProgressData;
  readonly running: number;
  readonly ownerWorking?: number;
  readonly started: number;
  readonly ready: number;
  readonly variant?: 'block' | 'compact';
  /** Block only: what can be done with the Tasks as a whole, at the end of the line. */
  readonly action?: ReactNode;
  /** Compact only: names the Specification in the bar's accessible summary. */
  readonly label?: string;
}) {
  const { t } = useTranslation();
  const count = t('taskOverview.progress.tasksDone', {
    completed: progress.completed,
    total: progress.total,
  });
  const side = [
    ...(running ? [t('taskOverview.progress.running', { count: running })] : []),
    ...(ownerWorking ? [t('taskOverview.progress.ownerWorking', { count: ownerWorking })] : []),
    ...(started ? [t('taskOverview.progress.started', { count: started })] : []),
    ...(ready ? [t('taskOverview.progress.ready', { count: ready })] : []),
  ].join(' · ');
  const parts = taskWorkParts(progress, { running, ownerWorking, started });
  const summary = [count, side].filter(Boolean).join(' · ');

  if (variant === 'compact') {
    return (
      <CompactTaskProgress
        progress={progress}
        side={side}
        parts={parts}
        summary={label ? `${label}. ${summary}` : summary}
      />
    );
  }

  return (
    <div className="grid min-w-0 gap-2 border-t border-divider pt-3" data-now-tasks-progress="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <Typography as="p" variant="body-md" className="min-w-0 text-content-primary">
          {count}
        </Typography>
        {side ? (
          <Typography
            as="p"
            variant="body-sm"
            className={cn('min-w-0 text-content-secondary', action && besideAction)}
          >
            {side}
          </Typography>
        ) : null}
        {action}
      </div>
      <ProgressDistribution parts={parts} aria-label={summary} />
    </div>
  );
}

/**
 * A Specification's Task progress: "0 of 12 tasks done", then one segment per Task coloured by its
 * state (`ProgressDistribution`, the step track's style; one continuous stacked bar of the same
 * colours above 24 Tasks). The counts are the Runtime's. Shared by the Specification's Now and the
 * Specifications list.
 *
 * Both variants: the count with what else matters about its Tasks ("5 ready to start · 1 on hold")
 * on one line, the bar across the full width under it.
 *
 * - `block` (the Now): the count as the region's primary content (`title-sm`), at most
 *   {@link progressBlockMeasure} wide once the workspace pane is 48rem wide (container query
 *   `@min-[48rem]/app-content`), as the step track above it;
 * - `compact` (a list row): {@link CompactTaskProgress}, in the grammar of the row's workflow
 *   (`StepProgress` compact); `label` names the Specification for assistive technology, which does
 *   not see the row.
 */
export function TaskProgress({
  progress,
  ready,
  inProgress,
  variant = 'block',
  label,
  action,
}: {
  readonly progress: TaskProgressData;
  /** Tasks that can start now (the Runtime's "Ready to start" group), when known. */
  readonly ready?: number;
  /** Tasks being worked on (the Runtime's "In progress" group), when known. */
  readonly inProgress?: number;
  /** `lead`: the block with the done count as a large number ("**6** of 16 tasks done"). */
  readonly variant?: 'block' | 'lead' | 'compact';
  /** Not compact: what can be done with the Tasks as a whole, at the end of the line. */
  readonly action?: ReactNode;
  /** Compact only: names the Specification in the bar's accessible summary. */
  readonly label?: string;
}) {
  const { t } = useTranslation();
  const count = t('taskOverview.progress.tasksDone', {
    completed: progress.completed,
    total: progress.total,
  });
  const parts = taskProgressParts(progress, { ready, inProgress });
  const summary = taskProgressSummary(t, count, parts);
  // The Task states the bar colours, in the bar's order (F8), then the Tasks set apart.
  const side = [
    ...(inProgress ? [t('taskOverview.progress.inProgress', { count: inProgress })] : []),
    ...(ready ? [t('taskOverview.progress.readyToStart', { count: ready })] : []),
    ...(progress.ended ? [t('taskOverview.progress.ended', { count: progress.ended })] : []),
    ...(progress.onHold ? [t('taskOverview.progress.onHold', { count: progress.onHold })] : []),
  ].join(' · ');

  if (variant === 'compact') {
    return (
      <CompactTaskProgress
        progress={progress}
        side={side}
        parts={parts}
        summary={label ? `${label}. ${summary}` : summary}
      />
    );
  }

  return (
    <div className={cn('grid min-w-0 gap-2', progressBlockMeasure)} data-now-tasks-progress="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        {variant === 'lead' ? (
          <p className="min-w-0 text-body-md text-content-secondary">
            <span className="text-title-md font-semibold text-content-primary">
              {progress.completed}
            </span>{' '}
            {t('workflowExecution.nowGrammar.ofTasksDone', { count: progress.total })}
          </p>
        ) : (
          <Typography as="p" variant="title-sm" className="min-w-0">
            {count}
          </Typography>
        )}
        {side ? (
          <Typography
            as="p"
            variant="body-sm"
            className={cn('min-w-0 text-content-secondary', action && besideAction)}
          >
            {side}
          </Typography>
        ) : null}
        {action}
      </div>
      <ProgressDistribution parts={parts} aria-label={summary} />
    </div>
  );
}
