import { useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { Icon, Typography, cn, type IconName, type StatusTone } from '@nevo/ui';
import type { LucideIcon } from 'lucide-react';
import type { ActiveWork, ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { DisclosureToggle } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { invalidateSpecificationWorkspace } from '../../../specs/read-model';
import { getTaskStatePresentation } from '../../read-model';
import { usePolling } from '../agent/usePolling';

/** Rows shown before "Show N more" (owner decision 2026-11-30). */
export const ACTIVE_WORKS_VISIBLE = 4;

/** How often the Overview reads the workspace again while an agent's work changes by itself. */
export const ACTIVE_WORKS_REFRESH_MS = 10_000;

/** The shipped in-progress mark (the Now title's spinner): the same icon, class and motion. */
const inProgress = getTaskStatePresentation('in-progress');

/** The status tone of the state words, as the Now's executor line tones them (`NowExecutor`). */
const toneText: Record<StatusTone, string> = {
  neutral: 'text-content-secondary',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-content-error',
};

/**
 * Each state's mark and tone (interaction-model.md "Visual conventions"): working is the Now's
 * spinner in its active (info) tone, exactly as `NowExecutor` shows a working agent; stopping keeps
 * the motion in the neutral tone the executor gives it; the three that need the owner are in the
 * attention tone with the product's own mark: the Session (it asks), the review (a result to
 * confirm), the pause (it stopped without a result); an unknown outcome is the danger tone with
 * the alert mark, as the executor line shows it (its process may still run).
 */
const LOOK: Record<
  ActiveWorkState,
  {
    readonly icon: IconName | LucideIcon;
    readonly tone: StatusTone;
    readonly iconClassName: string;
  }
> = {
  working: {
    icon: inProgress.icon ?? 'loader',
    tone: inProgress.tone,
    iconClassName: inProgress.iconClassName ?? toneText[inProgress.tone],
  },
  stopping: {
    icon: 'loader',
    tone: 'neutral',
    iconClassName: cn(toneText.neutral, 'animate-spin motion-reduce:animate-none'),
  },
  'waiting-for-owner': {
    icon: productIcons.session.item,
    tone: 'attention',
    iconClassName: toneText.attention,
  },
  'awaiting-confirmation': {
    icon: productIcons.review,
    tone: 'attention',
    iconClassName: toneText.attention,
  },
  interrupted: { icon: 'circle-pause', tone: 'attention', iconClassName: toneText.attention },
  // As the Now's executor line says it: the danger tone, the outcome unknown, never "stopped".
  'outcome-unknown': { icon: 'circle-alert', tone: 'danger', iconClassName: toneText.danger },
};

/** The works whose state changes without the owner on this page: read again while any is listed. */
function changesByItself(work: ActiveWork): boolean {
  return (
    work.state === 'working' || work.state === 'stopping' || work.state === 'waiting-for-owner'
  );
}

/**
 * Keeps the Specification's workspace read fresh while an agent works in one of its Tasks: the list
 * (and the Task progress) update in place, without a loading state, as each read lands.
 */
function useActiveWorksRefresh(specId: string, works: readonly ActiveWork[] | undefined) {
  const queryClient = useQueryClient();
  usePolling(
    (works ?? []).some(changesByItself),
    () => invalidateSpecificationWorkspace(queryClient, specId),
    ACTIVE_WORKS_REFRESH_MS,
  );
}

function useTimeText() {
  const { i18n } = useTranslation();
  const now = useNow();

  return (work: ActiveWork) => {
    const at = Date.parse(work.activityAt);
    const minutes = Number.isNaN(at) ? 0 : Math.max(1, Math.floor((now - at) / 60_000));
    const duration =
      minutes < 60
        ? new Intl.NumberFormat(i18n.language, {
            style: 'unit',
            unit: 'minute',
            unitDisplay: 'short',
          }).format(minutes)
        : new Intl.NumberFormat(i18n.language, {
            style: 'unit',
            unit: 'hour',
            unitDisplay: 'short',
          }).format(Math.round(minutes / 60));

    return {
      duration,
      ago: formatRelativeTime(work.activityAt, now, i18n.language) ?? '',
    };
  };
}

function ActiveWorkRow({
  work,
  timeOf,
  taskHref,
  onOpenTask,
}: {
  readonly work: ActiveWork;
  readonly timeOf: ReturnType<typeof useTimeText>;
  readonly taskHref: (taskId: string) => string;
  readonly onOpenTask: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter({ warn: false });
  const look = LOOK[work.state];
  const step =
    work.attempt > 1
      ? t('workflowExecution.now.activeWorks.attempt', {
          step: work.step.title,
          attempt: work.attempt,
        })
      : work.step.title;
  const state = t(`workflowExecution.now.activeWorks.state.${work.state}`);
  const time = t(`workflowExecution.now.activeWorks.time.${work.state}`, timeOf(work));
  // The agent as every screen names it ("Claude Code · Opus 5.5 · high"): only in the row's
  // accessible name, after the visible text (so the name starts with what is seen).
  const agent = t(
    work.sessionId
      ? 'workflowExecution.now.activeWorks.rowAgent'
      : 'workflowExecution.now.activeWorks.rowAgentTask',
    { agent: agentDisplayName(work.actor) },
  );
  const className =
    'group -mx-2 flex min-w-0 items-start gap-3 rounded-md px-2 py-1.5 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring';
  const content: ReactNode = (
    <>
      <span className="flex h-6 shrink-0 items-center">
        <Icon name={look.icon} size="sm" aria-hidden="true" className={look.iconClassName} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span
          title={work.taskTitle}
          className="line-clamp-2 text-body-md font-medium text-content-primary [overflow-wrap:anywhere]"
        >
          {work.taskTitle}
        </span>
        <span className="text-body-sm [overflow-wrap:anywhere]">
          <span className="text-content-secondary">{step}</span>
          <span className="text-content-muted"> · </span>
          <span className={toneText[look.tone]} data-now-active-work-state={look.tone}>
            {state}
          </span>
          <span className="text-content-muted">
            {' · '}
            <span className="whitespace-nowrap">{time}</span>
          </span>
          <span className="sr-only">{agent}</span>
        </span>
      </span>
      <span className="flex h-6 shrink-0 items-center text-content-muted group-hover:text-content-primary">
        <Icon name="chevron-right" size="sm" aria-hidden="true" />
      </span>
    </>
  );

  return (
    <li data-now-active-work={work.state}>
      {work.sessionId && router ? (
        // The whole row opens the attempt's Session (owner review 2026-11-30).
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: work.sessionId }}
          search={{ collection: 'current' }}
          className={className}
        >
          {content}
        </Link>
      ) : (
        // Without a Session the caller may open, the row opens the Task, where its attempt is.
        <a
          href={taskHref(work.taskId)}
          className={className}
          onClick={(event: MouseEvent) => {
            event.preventDefault();
            onOpenTask(work.taskId);
          }}
        >
          {content}
        </a>
      )}
    </li>
  );
}

/**
 * "Active in Tasks" in the Specification's Now (owner review 2026-11-30, section 3): the Tasks'
 * open agent attempts and the results that wait for the owner, in the Runtime's order (those that
 * need the owner first, then the most recent activity). Each row is the Task, its step and the
 * state of the agent's work; the whole row opens the attempt's Session. Four rows, then "Show N
 * more" expands the list in place. Absent when nothing is active. What needs the owner is also in
 * Requires attention, with its action: this list is for getting there.
 */
export function NowActiveWorks({
  specId,
  works,
  taskHref,
  onOpenTask,
}: {
  readonly specId: string;
  readonly works: readonly ActiveWork[];
  readonly taskHref: (taskId: string) => string;
  readonly onOpenTask: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const timeOf = useTimeText();
  // While an agent works in a Task, the list (and the Task progress) update in place.
  useActiveWorksRefresh(specId, works);
  if (works.length === 0) {
    return null;
  }

  const visible = expanded ? works : works.slice(0, ACTIVE_WORKS_VISIBLE);
  const hidden = works.slice(ACTIVE_WORKS_VISIBLE);
  const hiddenNeedYou = hidden.filter((work) => work.needsOwner).length;
  const needYou = works.filter((work) => work.needsOwner).length;
  const heading = t('workflowExecution.now.activeWorks.heading');

  return (
    <section
      className="mt-1 grid w-full min-w-0 gap-1 md:max-w-[40rem]"
      aria-label={heading}
      data-now-active-works=""
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <Typography as="h3" variant="label-sm" className="text-content-secondary">
          {heading}
        </Typography>
        <Typography as="span" variant="body-sm" className="text-content-muted">
          {works.length}
          {needYou > 0
            ? ` · ${t('workflowExecution.now.activeWorks.needYou', { count: needYou })}`
            : null}
        </Typography>
      </div>
      <ul className="grid min-w-0">
        {visible.map((work) => (
          <ActiveWorkRow
            key={work.taskId}
            work={work}
            timeOf={timeOf}
            taskHref={taskHref}
            onOpenTask={onOpenTask}
          />
        ))}
      </ul>
      {hidden.length > 0 ? (
        <DisclosureToggle expanded={expanded} onClick={() => setExpanded((open) => !open)}>
          {expanded
            ? t('workflowExecution.now.showLess')
            : [
                t('workflowExecution.now.activeWorks.showMore', { count: hidden.length }),
                hiddenNeedYou > 0
                  ? t('workflowExecution.now.activeWorks.hiddenNeedYou', { count: hiddenNeedYou })
                  : undefined,
              ]
                .filter(Boolean)
                .join(' ')}
        </DisclosureToggle>
      ) : null}
    </section>
  );
}
