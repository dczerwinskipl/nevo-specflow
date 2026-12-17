import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import { DisclosureToggle, TextAction } from '../../../../shared/actions';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { useAgentTitles } from '../agent/modelTitles';
import { useOpenSession } from '../agent/useOpenSession';
import { isFailResult, personLabel, transitionLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { ViewChangesAction, useChangesViewerOffered } from '../changes/ViewChangesAction';
import type { CommitChangesTarget, OpenCommitChanges } from '../changes/commitChanges';
import { NowFacts, NowRow, nowToneText } from './NowRows';

/**
 * Last completed (B1): the newest completed result, its outcome and "subject · step · actor · time",
 * with View changes (a committed result), View feedback and Session only when they exist; "N earlier results" on the label line
 * expands the others in place. A rejection reads "Rejected by ‹person›" (SD1), never as done; a
 * `fail` result in the attention tone. Not rendered without a result. Results pending confirmation
 * never reach it (the record rule).
 */
export function NowLastCompleted({
  items,
  specId,
  showSubject,
  taskHref,
  onOpenTask,
  onOpenFeedback,
  changesOf,
  onViewChanges,
}: {
  readonly items: readonly RecentResult[];
  /** The Specification whose Sessions name the agents. */
  readonly specId: string;
  /** The Specification spans its Tasks: each row names its subject (the Task screen does not). */
  readonly showSubject: boolean;
  readonly taskHref?: (taskId: string) => string;
  readonly onOpenTask?: (taskId: string) => void;
  /** View feedback of a result that has feedback. */
  readonly onOpenFeedback?: (item: RecentResult) => void;
  /** The result's committed attempt (its full sha, from the subject's history); none: no commit. */
  readonly changesOf?: (item: RecentResult) => CommitChangesTarget | undefined;
  /** Opens a result's changes ("View changes", the row's first link). */
  readonly onViewChanges?: OpenCommitChanges;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const viewer = useViewer();
  const titles = useAgentTitles(specId);
  const openSession = useOpenSession();
  const [expanded, setExpanded] = useState(false);
  // The demo has no checkout to read: it offers no View changes.
  const changesOffered = useChangesViewerOffered();
  if (items.length === 0) {
    return null;
  }

  const actorName = (actor: RecentResult['actor']) =>
    'actorId' in actor
      ? personLabel(t, actor.actorId, viewer)
      : (agentNameParts({ ...actor, catalogue: titles.catalogue }).provider ?? '');
  const heading = t('workflowExecution.nowGrammar.lastCompleted');
  const visible = expanded ? items : items.slice(0, 1);

  const row = (item: RecentResult) => {
    const rejected = item.confirmation?.state === 'rejected' ? item.confirmation : undefined;
    const fail = !rejected && isFailResult(item.transition.result);
    const outcome = rejected
      ? t('workflowExecution.nowGrammar.rejectedBy', { actor: actorName(rejected.actor) })
      : transitionLabel(item.transition);
    const step = item.step.title || item.step.id;
    const subject =
      item.subject.kind === 'task'
        ? item.subject.taskTitle
        : t('workflowExecution.nowGrammar.specification');
    const taskId = item.subject.kind === 'task' ? item.subject.taskId : undefined;
    // View changes (O1), View result (its feedback) and the run's Session, each only when it exists.
    const target = changesOffered && onViewChanges ? changesOf?.(item) : undefined;
    const changes =
      target && onViewChanges ? (
        <ViewChangesAction sha={target.source.sha} onOpen={() => onViewChanges(target)} />
      ) : undefined;
    const links =
      changes || (item.sessionId && openSession) || (item.hasFeedback && onOpenFeedback) ? (
        <span className="flex flex-wrap justify-end gap-x-5 text-body-sm">
          {changes}
          {item.hasFeedback && onOpenFeedback ? (
            <TextAction chevron="navigate" onClick={() => onOpenFeedback(item)}>
              {t('workflowExecution.nowGrammar.viewResult')}
            </TextAction>
          ) : null}
          {item.sessionId && openSession ? (
            <TextAction chevron="navigate" onClick={() => openSession(item.sessionId!)}>
              {t('workflowExecution.nowGrammar.session')}
            </TextAction>
          ) : null}
        </span>
      ) : undefined;

    return (
      <NowRow
        key={`${taskId ?? ''}:${item.step.id}#${item.attempt}`}
        data={rejected ? 'rejected' : fail ? 'fail' : 'done'}
        mark={
          rejected || fail
            ? { icon: 'circle-alert', className: nowToneText.attention }
            : { icon: 'circle-check', className: nowToneText.success }
        }
        // The Task (the Specification's NOW) or the step (the Task's own), then one line:
        // `step · result · executor · age` on both screens (owner, 2026-12-11); a rejection
        // already names who rejected it.
        title={showSubject ? subject : step}
        facts={
          <NowFacts
            parts={[
              showSubject ? step : undefined,
              rejected || fail ? { text: outcome, tone: 'attention' } : outcome,
              rejected ? undefined : actorName(item.actor),
              formatRelativeTime(item.at, now, i18n.language),
            ]}
          />
        }
        commands={links}
        {...(showSubject && taskId && taskHref && onOpenTask
          ? { open: { href: taskHref(taskId), onOpen: () => onOpenTask(taskId) } }
          : {})}
      />
    );
  };

  return (
    <section
      className="grid min-w-0 gap-1.5 border-t border-divider pt-3"
      aria-label={heading}
      data-now-last-completed=""
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Typography as="h3" variant="label-sm" className="text-content-secondary">
          {heading}
        </Typography>
        {items.length > 1 ? (
          <DisclosureToggle
            className="ml-auto w-fit text-body-sm"
            expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded
              ? t('workflowExecution.nowGrammar.hideEarlier')
              : t('workflowExecution.nowGrammar.earlierResults', { count: items.length - 1 })}
          </DisclosureToggle>
        ) : null}
      </div>
      <ul className="grid min-w-0 gap-2">{visible.map(row)}</ul>
    </section>
  );
}
