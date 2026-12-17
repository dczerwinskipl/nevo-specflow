import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { useAppServices } from '../../../../app/useAppServices';
import { TextAction } from '../../../../shared/actions';
import { useChangesEntryPreview } from '../../../../shared/changes-entry';
import type { WorkflowSubjectRef } from '../../execution/api';
import { archetypeTitle } from '../../execution/agent/agentOption';
import { useAgentTitles } from '../../execution/agent/modelTitles';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { actorLabel, personLabel } from '../../execution/presentation';
import { useViewer } from '../../execution/useViewer';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { SubjectRoutes } from './SubjectRoutes';
import { StepLead } from './StepOutcomeNotice';

type HistoryItem = WorkflowHistory['items'][number];

/** The subject's record right after `sequence` in its history, `undefined` while there is none. */
function successorOf(items: readonly HistoryItem[], sequence: number): HistoryItem | undefined {
  return items.reduce<HistoryItem | undefined>(
    (found, item) =>
      item.sequence > sequence && (found === undefined || item.sequence < found.sequence)
        ? item
        : found,
    undefined,
  );
}

/** A line and the link at its end; where the line has no room, the link goes under it. */
function withLink(line: ReactNode, link: ReactNode) {
  return (
    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
      <span className="min-w-0">{line}</span>
      {link}
    </span>
  );
}

/**
 * One attempt of the Session as the record of its hand-off, flat at the end of the Turn that
 * finished it (workflow-execution.md "Continue from the agent's Session"), for the Session's latest
 * attempt and its earlier ones alike. Every part is a fact of the subject's workflow history, never
 * where the workflow is now, so it reads the same however far the workflow moved since:
 * - what finished, with what result: the attempt ("Implementation · Done");
 * - who the work was handed to: the target of the transition it performed ("Handed off to:
 *   Review"), or the end of the workflow it completed (with the way to the subject);
 * - where it goes on: the executor of that step's attempt right after it, once it started: its role
 *   and the agent that ran it with the way to its Session, its role "in this session", or the owner.
 * A result held for confirmation, or rejected, hands nothing off; an owner's Return is said as such.
 */
export function AttemptHandoffEntry({
  context,
  attempt,
  latest = false,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly attempt: SessionStepAttempt;
  /**
   * The Session's latest attempt, its record the end of what the Session did: an ordinary hand-off
   * to the next step leads on to the Specification and the Task (spec §5.7).
   */
  readonly latest?: boolean;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const openSession = useOpenSession();
  const viewer = useViewer();
  const { sessionId, specId, collection, canManage } = context;
  const titles = useAgentTitles(specId);
  const { commitAction, handoffRecord } = useChangesEntryPreview();
  const { taskId } = attempt;
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // The subject's history (shared with the result's commit line): the facts of the record.
  const enabled = collection === 'current';
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(subject, signal),
    enabled,
    retry: false,
  });
  // Nothing until the history answered: a record never says less first and more later.
  if (enabled && history.isPending) {
    return null;
  }

  // #418's redesigned record while it is a presentation mock: no application provides it.
  if (handoffRecord) {
    return handoffRecord({
      sessionId,
      specId,
      taskId,
      collection,
      attempt,
      latest,
      history: history.data,
    });
  }

  const items = history.data?.items ?? [];
  const item = items.find(
    (candidate): candidate is Extract<HistoryItem, { kind: 'attempt' }> =>
      candidate.kind === 'attempt' &&
      candidate.step === attempt.stepId &&
      candidate.attempt === attempt.attempt,
  );
  // A result the owner rejected, or not decided yet, was not taken: said so, and nothing handed off.
  // The history names a decided confirmation only; a transition of the definition with neither a
  // decision nor a target is one still held for confirmation.
  const decision =
    item?.confirmation?.state ??
    (item?.outcome?.kind === 'transition' &&
    item.transitionLabel !== undefined &&
    item.transitionTarget === undefined
      ? 'pending'
      : undefined);
  const result =
    item?.outcome?.kind === 'transition'
      ? [
          item.transitionLabel ?? item.outcome.transition,
          ...(decision === 'rejected'
            ? [t('workflowExecution.attemptHistory.outcome.rejected')]
            : decision === 'pending'
              ? [t('workflowExecution.attemptHistory.outcome.awaitingConfirmation')]
              : []),
        ].join(' · ')
      : t('workflowExecution.sessionNotice.history.ended', { attempt: attempt.attempt });

  /** "Returned to Implementation": the step as the history names it. */
  const returnedTo = (step: string) => {
    const to = items.find((candidate) => candidate.kind === 'attempt' && candidate.step === step);

    return t('workflowExecution.attemptHistory.outcome.returned', {
      step: to?.kind === 'attempt' ? to.stepTitle : step,
    });
  };

  const record = (): { readonly title?: ReactNode; readonly meta?: readonly ReactNode[] } => {
    if (!item) {
      return {};
    }

    const { outcome, transitionTarget: target } = item;
    // The owner returned the work during the attempt: where to, as its record names it.
    if (outcome?.kind === 'returned') {
      return { title: returnedTo(outcome.to) };
    }

    if (!target) {
      // Not over: the attempt went on in another Session, as its own record names it.
      const own = item.actor?.class === 'agent' ? item.actor.details.sessionId : undefined;
      if (outcome === undefined && own !== undefined && own !== sessionId && openSession) {
        return {
          title: withLink(
            t('workflowExecution.sessionNotice.history.goesOnElsewhere'),
            <TextAction className="text-body-sm" onClick={() => openSession(own)}>
              {t('workflowExecution.sessionNotice.history.openSession')}
            </TextAction>,
          ),
        };
      }

      return {};
    }

    if (target.kind === 'terminal') {
      const forTask = taskId !== undefined;
      const completed = target.outcome === 'completed';
      const line = forTask
        ? completed
          ? t('workflowExecution.sessionNotice.next.completedTask')
          : t('workflowExecution.sessionNotice.next.abandonedTask')
        : completed
          ? t('workflowExecution.sessionNotice.next.completedSpecification')
          : t('workflowExecution.sessionNotice.next.abandonedSpecification');

      return {
        // The run ended and nothing waits here: the Specification leads, its Task is a link
        // (spec §5.7 "Finished Task Session").
        title: withLink(
          line,
          <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-2">
            <SubjectRoutes
              specId={specId}
              taskId={taskId}
              collection={collection}
              emphasis={canManage ? 'specification' : 'links'}
            />
          </span>,
        ),
      };
    }

    // The record right after this one: the target step's attempt (its executor, once it
    // started), or the owner's Return before it.
    const next = successorOf(items, item.sequence);
    const actor = next?.kind === 'attempt' && next.step === target.step ? next.actor : undefined;
    const handedTo = t('workflowExecution.sessionNotice.history.handedTo', {
      step: target.stepTitle,
    });
    if (next?.kind === 'return') {
      return { title: handedTo, meta: [returnedTo(next.to)] };
    }

    if (!actor) {
      return { title: handedTo };
    }

    if (actor.class === 'human') {
      const person = personLabel(t, actor.details.actorId, viewer);

      return person === t('workflowExecution.actor.you')
        ? {
            title: t('workflowExecution.sessionNotice.history.handedToYou', {
              step: target.stepTitle,
            }),
          }
        : { title: handedTo, meta: [person] };
    }

    const role = actor.details.archetype
      ? archetypeTitle(actor.details.archetype)
      : t('workflowExecution.sessionNotice.next.roleFallback');
    const other = actor.details.sessionId;
    if (other === sessionId) {
      return {
        title: handedTo,
        meta: [`${role} · ${t('workflowExecution.sessionNotice.history.inThisSession')}`],
      };
    }

    // The agent that really ran it, as its record (or its Session) names it.
    const recipient = `${role} · ${actorLabel(t, actor, viewer, titles)}`;

    return {
      title: handedTo,
      meta: [
        other !== undefined && openSession
          ? withLink(
              recipient,
              <TextAction className="text-body-sm" onClick={() => openSession(other)}>
                {t('workflowExecution.sessionNotice.history.openSession')}
              </TextAction>,
            )
          : recipient,
      ],
    };
  };

  const { title, meta = [] } = record();
  // #418's commit line (Committed · sha, View changes) while it is a presentation mock: no
  // application provides `commitAction`, so the record stays as it is there.
  const commit = item?.agent?.work.commit;
  const committed =
    commitAction && commit?.state === 'committed' && commit.sha
      ? withLink(
          <>
            {commit.suspended !== undefined || commit.interrupted !== undefined
              ? t('workflowExecution.attemptHistory.committedSuspended')
              : commit.by === 'owner'
                ? t('workflowExecution.attemptHistory.committedByOwner')
                : t('workflowExecution.attemptHistory.committed')}
            {' · '}
            <span className="font-mono">{commit.sha.slice(0, 7)}</span>
          </>,
          commitAction({ sha: commit.sha, placement: 'session-conversation' }),
        )
      : undefined;
  // The Session's last attempt handed its work to the next step and nothing waits here (the notice
  // above the Composer would hold an action): the Specification leads, its Task is a link.
  const routes =
    latest && item?.transitionTarget?.kind === 'step' && item.outcome?.kind !== 'returned' ? (
      <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubjectRoutes
          specId={specId}
          taskId={taskId}
          collection={collection}
          emphasis={canManage ? 'specification' : 'links'}
        />
      </span>
    ) : undefined;

  return (
    <SessionNoticeLayout
      // Named with its attempt: the Session's later entries may be of the same step.
      label={t('workflowExecution.sessionNotice.history.label', {
        step: attempt.stepTitle,
        attempt: attempt.attempt,
      })}
      lead={<StepLead step={attempt.stepTitle} what={result} />}
      afterLead={committed}
      title={routes ? withLink(title, routes) : title}
      meta={meta}
    />
  );
}
