import { useRef } from 'react';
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

/**
 * Refused because nothing tells whether the answer was applied already: the workflow does not read. The
 * answer stays saved, and the page cannot read what stands in the way either, so the toast says it.
 */
const UNTOLD = {
  WORKFLOW_GIT_OPERATION_IN_PROGRESS: 'gitOperation',
  WORKFLOW_STATE_CORRUPT: 'unreadable',
} as const;

const untoldOf = (code: string | undefined) =>
  code !== undefined && Object.hasOwn(UNTOLD, code)
    ? UNTOLD[code as keyof typeof UNTOLD]
    : undefined;

/** Whether the toast says why, so that no alert repeats it. */
function isSaidInToast(error: unknown): boolean {
  const { resultDecision, code } = workflowRefusalOf(error);

  return resultDecision !== undefined || untoldOf(code) !== undefined;
}

const withdrawKey = ({ specId, taskId }: WorkflowSubjectRef) =>
  ['workflow', 'withdraw-answer', specId, taskId ?? null] as const;

/**
 * What the withdrawals of this visit say about the result of `step#attempt`, wherever Withdraw was
 * pressed: the feedback of the last Reject taken back, because SpecFlow keeps nothing of a withdrawn
 * answer (ADR 0049), and why the answer `requestId` could not be withdrawn, unless its toast says it.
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
    ...(last?.error && last.requestId === requestId && !isSaidInToast(last.error)
      ? { failed: last.error }
      : {}),
  };
}

/** Takes the owner's saved answer back (ADR 0049): the result waits for them again. */
export function WithdrawAnswer({
  subject,
  request,
  onSettled,
  focusId,
  size,
}: {
  readonly subject: WorkflowSubjectRef;
  readonly request: WithdrawRequest;
  /** Reads the subject again; the button waits for it. */
  readonly onSettled: () => Promise<unknown>;
  /** Takes the focus the button leaves when it goes; the Now block's `onSettled` does it itself. */
  readonly focusId?: string | undefined;
  readonly size?: 'sm' | undefined;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const notify = useNotify();
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const button = useRef<HTMLButtonElement>(null);
  const withdraw = useMutation({
    mutationKey: withdrawKey(subject),
    // Its variables hold the feedback for the whole visit (`useWithdrawal`).
    gcTime: Infinity,
    mutationFn: ({ feedback: _kept, ...sent }: WithdrawRequest) =>
      workflowExecutionApi.withdrawAnswer(subject, sent),
    // Too late: the answer was applied a moment before, and the page shows what followed.
    onError: (error) => {
      const { resultDecision, code } = workflowRefusalOf(error);
      const untold = untoldOf(code);
      if (resultDecision) {
        notify(t(`workflowExecution.answer.tooLate.${resultDecision}`));
      } else if (untold) {
        notify(t(`workflowExecution.answer.notWithdrawn.${untold}`));
      }
    },
    onSettled: async () => {
      const pressed = button.current;
      await onSettled();
      // Never away from where the person went meanwhile (the Composer, for example).
      const { activeElement } = document;
      if (focusId && (activeElement === document.body || activeElement === pressed)) {
        document.getElementById(focusId)?.focus({ preventScroll: true });
      }
    },
  });

  return (
    <Button
      ref={button}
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
