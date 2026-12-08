import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { useAppServices } from '../../../../app/useAppServices';
import type { WorkflowSubjectRef } from '../../execution/api';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { StepLead } from './StepOutcomeNotice';

/**
 * An earlier attempt of the Session, flat at the end of the Turn that finished it, once a later
 * attempt ran here (the owner continued the Session for the next step, or for the step again): what
 * it ended with, as the notice said it then ("Implementation · Done"), and what ran here after it.
 * Nothing here acts: the Session's latest attempt has the notice that does.
 */
export function EarlierAttemptEntry({
  context,
  attempt,
  next,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly attempt: SessionStepAttempt;
  /** The attempt that ran in this Session after it. */
  readonly next: SessionStepAttempt;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const { specId, collection } = context;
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

  return (
    <SessionNoticeLayout
      // Named with its attempt: the Session's later entries may be of the same step.
      label={t('workflowExecution.sessionNotice.history.label', {
        step: attempt.stepTitle,
        attempt: attempt.attempt,
      })}
      lead={<StepLead step={attempt.stepTitle} what={result} />}
      meta={[
        next.stepId === attempt.stepId
          ? t('workflowExecution.sessionNotice.history.nextAttemptHere', {
              step: next.stepTitle,
              attempt: next.attempt,
            })
          : t('workflowExecution.sessionNotice.history.nextHere', { step: next.stepTitle }),
      ]}
    />
  );
}
