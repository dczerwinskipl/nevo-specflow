import { useMutation, useMutationState } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WithdrawAnswerRequest } from '@nevo/specflow-contracts/workflow';
import { Button } from '@nevo/ui';
import { useAppServices } from '../../../../app/useAppServices';
import { useNotify } from '../../../../shared/notifications/notifications';
import type { WorkflowSubjectRef } from '../api';
import { useNowStale, useStaleReason } from '../now/nowStale';
import { workflowRefusalOf } from '../refusal';

/** Withdraws a saved answer. `feedback`: what a saved Reject said, which only this client keeps. */
interface WithdrawRequest extends WithdrawAnswerRequest {
  readonly feedback?: string | undefined;
}

const withdrawKey = ({ specId, taskId }: WorkflowSubjectRef) =>
  ['workflow', 'withdraw-answer', specId, taskId ?? null] as const;

/**
 * What the withdrawals of this visit say about the result of `step#attempt`, wherever Withdraw was
 * pressed: the feedback of the last Reject taken back, because SpecFlow keeps nothing of a withdrawn
 * answer (ADR 0049), and why the answer `requestId` could not be withdrawn. One that came too late
 * is said by its toast.
 */
export function useWithdrawal(
  subject: WorkflowSubjectRef,
  result: { readonly step: string; readonly attempt: number } | undefined,
  requestId: string | undefined,
): { readonly feedback?: string | undefined; readonly failed?: unknown } {
  const sent = useMutationState({
    filters: { mutationKey: withdrawKey(subject), exact: true },
    select: ({ state }) => ({
      request: state.variables as WithdrawRequest | undefined,
      error: state.status === 'error' ? state.error : undefined,
    }),
  });
  const ofResult = sent.flatMap(({ request, error }) =>
    request && request.step === result?.step && request.attempt === result.attempt
      ? [{ ...request, error }]
      : [],
  );
  const last = ofResult.at(-1);

  return {
    feedback: ofResult.findLast((request) => request.feedback !== undefined)?.feedback,
    ...(last?.error && last.requestId === requestId && !workflowRefusalOf(last.error).resultDecision
      ? { failed: last.error }
      : {}),
  };
}

/** Takes the owner's saved answer back (ADR 0049): the result waits for them again. */
export function WithdrawAnswer({
  subject,
  request,
  onSettled,
  size,
}: {
  readonly subject: WorkflowSubjectRef;
  readonly request: WithdrawRequest;
  /** Reads the subject again; the button waits for it. */
  readonly onSettled: () => Promise<unknown>;
  readonly size?: 'sm' | undefined;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const notify = useNotify();
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const withdraw = useMutation({
    mutationKey: withdrawKey(subject),
    // Its variables hold the feedback for the whole visit (`useWithdrawal`).
    gcTime: Infinity,
    mutationFn: ({ feedback: _kept, ...sent }: WithdrawRequest) =>
      workflowExecutionApi.withdrawAnswer(subject, sent),
    // Too late: the answer was applied a moment before, and the page shows what followed.
    onError: (error) => {
      const { resultDecision } = workflowRefusalOf(error);
      if (resultDecision) {
        notify(t(`workflowExecution.answer.tooLate.${resultDecision}`));
      }
    },
    onSettled,
  });

  return (
    <Button
      {...(size ? { size } : {})}
      variant="secondary"
      onClick={() => withdraw.mutate(request)}
      disabled={withdraw.isPending || stale}
      {...staleReason}
      aria-busy={withdraw.isPending}
    >
      {withdraw.isPending
        ? t('workflowExecution.answer.withdrawing')
        : t('workflowExecution.answer.withdraw')}
    </Button>
  );
}
