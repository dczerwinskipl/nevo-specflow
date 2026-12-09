import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { useAppServices } from '../../../../app/useAppServices';
import { TextAction } from '../../../../shared/actions';
import type { WorkflowSubjectRef } from '../../execution/api';
import { archetypeTitle } from '../../execution/agent/agentOption';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { StepLead } from './StepOutcomeNotice';

type HistoryItem = WorkflowHistory['items'][number];

/**
 * Where the workflow went right after an attempt: the subject's next record in its history (the
 * next attempt, or the owner's Return), whichever Session it ran in. `undefined` while the history
 * does not hold it.
 */
function successorOf(items: readonly HistoryItem[], sequence: number): HistoryItem | undefined {
  return items.reduce<HistoryItem | undefined>(
    (found, item) =>
      item.sequence > sequence && (found === undefined || item.sequence < found.sequence)
        ? item
        : found,
    undefined,
  );
}

/**
 * An earlier attempt of the Session, flat at the end of the Turn that finished it, once a later
 * attempt ran here (the owner continued the Session for the next step, or for the step again): what
 * it ended with, as the notice said it then ("Implementation · Done"), and where the workflow
 * handed the work right after it (its next record in the subject's history, not the next attempt
 * this Session ran): to a step whose agent worked in another Session (the step, its role and the
 * way there), back to the owner, or to an earlier step by a Return. When the next attempt ran in
 * this Session, nothing more: the brief below says what comes now.
 */
export function EarlierAttemptEntry({
  context,
  attempt,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly attempt: SessionStepAttempt;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const openSession = useOpenSession();
  const { sessionId, specId, collection } = context;
  const { taskId } = attempt;
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // The subject's history (shared with the result's commit line): the transition it took.
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(subject, signal),
    enabled: collection === 'current',
    retry: false,
  });
  const item = history.data?.items.find(
    (candidate) =>
      candidate.kind === 'attempt' &&
      candidate.step === attempt.stepId &&
      candidate.attempt === attempt.attempt,
  );
  const result =
    item?.kind === 'attempt' && item.outcome?.kind === 'transition'
      ? (item.transitionLabel ?? item.outcome.transition)
      : t('workflowExecution.sessionNotice.history.ended', { attempt: attempt.attempt });
  const after = item && history.data ? successorOf(history.data.items, item.sequence) : undefined;
  const handoff = (): { readonly lines: string[]; readonly session?: string } => {
    if (after?.kind === 'return') {
      const to = history.data?.items.find(
        (candidate) => candidate.kind === 'attempt' && candidate.step === after.to,
      );

      return {
        lines: [
          t('workflowExecution.attemptHistory.outcome.returned', {
            step: to?.kind === 'attempt' ? to.stepTitle : after.to,
          }),
        ],
      };
    }

    if (after?.kind !== 'attempt') {
      return { lines: [] };
    }

    const { actor } = after;
    if (actor?.class === 'human') {
      return {
        lines: [
          t('workflowExecution.sessionNotice.history.handedToYou', { step: after.stepTitle }),
        ],
      };
    }

    const other = actor?.details.sessionId;
    if (other === undefined || other === sessionId) {
      return { lines: [] };
    }

    return {
      lines: [
        t('workflowExecution.sessionNotice.history.handedTo', { step: after.stepTitle }),
        actor?.details.archetype
          ? archetypeTitle(actor.details.archetype)
          : t('workflowExecution.sessionNotice.next.roleFallback'),
      ],
      session: other,
    };
  };

  const { lines, session } = handoff();

  return (
    <SessionNoticeLayout
      // Named with its attempt: the Session's later entries may be of the same step.
      label={t('workflowExecution.sessionNotice.history.label', {
        step: attempt.stepTitle,
        attempt: attempt.attempt,
      })}
      lead={<StepLead step={attempt.stepTitle} what={result} />}
      meta={lines}
      actions={
        session !== undefined && openSession ? (
          <TextAction className="text-body-sm" onClick={() => openSession(session)}>
            {t('workflowExecution.sessionNotice.history.openSession')}
          </TextAction>
        ) : undefined
      }
    />
  );
}
