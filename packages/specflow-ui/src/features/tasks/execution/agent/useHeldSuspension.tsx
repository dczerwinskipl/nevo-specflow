import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import type { WorkflowSubjectRef } from '../api';
import { DiscardWorkDialog } from '../discarded-work/DiscardWorkDialog';
import type { RowCommand } from '../now/TaskWorkRow';
import { transitionLabel } from '../presentation';
import { RejectResultDialog } from './ConfirmationParts';
import { useNowStale, useStaleReason } from '../now/nowStale';
import { discardUnavailableText } from './SwitchAgentParts';
import type { useAgentAttemptCommands } from './useAgentAttemptCommands';

/** Confirm and Reject of a suspension the agent proposed with unfinished work (#328). */
export interface HeldSuspensionDecision {
  readonly held: NonNullable<WorkflowActionProjection['heldSuspension']>;
  /** The escalating result the agent proposed, as the workflow definition names it. */
  readonly result: string;
  /** A Confirm or Reject that was refused, for the place's alert (absent while Reject is open). */
  readonly failed: unknown;
  readonly confirm: ReactNode;
  readonly reject: ReactNode;
  /**
   * Discard work and suspend… (ADR 0037), the row's `⋯` item: the agent's files are set back and
   * kept recoverable instead of committed; disabled with why when the check says they cannot be.
   */
  readonly discard: RowCommand;
  readonly dialog: ReactNode;
}

/**
 * The owner's decision on a held suspension: Confirm names the attempt and the digest of the work
 * the owner was shown (it commits that work as work in progress and suspends the step); Reject asks
 * for the reason, which waits for the same attempt's next Turn. Reject and Continue stay two
 * requests; "Reject and continue" sends the Continue once the Reject went through. `undefined` when
 * the subject holds no suspension.
 */
export function useHeldSuspension({
  subject,
  projection,
  commands,
}: {
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection | undefined;
  readonly commands: ReturnType<typeof useAgentAttemptCommands>;
}): HeldSuspensionDecision | undefined {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const [rejecting, setRejecting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const held = projection?.heldSuspension;
  // Whether the work can be discarded, read before the click (explain before action).
  const discardCheck = useQuery({
    queryKey: [
      'workflow',
      'discard-check',
      subject.specId,
      subject.taskId ?? null,
      held?.step ?? null,
      held?.attempt ?? null,
      held?.confirmsDigest ?? null,
    ],
    queryFn: ({ signal }) =>
      workflowExecutionApi.checkHeldSuspensionDiscard(
        subject,
        { step: held!.step, attempt: held!.attempt },
        signal,
      ),
    enabled: held !== undefined,
  });
  if (!held) {
    return undefined;
  }

  const result = transitionLabel(held.transition);
  const sent = { step: held.step, attempt: held.attempt };
  const busy = commands.confirm.isPending || commands.reject.isPending;
  const discardOption = discardCheck.data;
  const discardingNow =
    commands.confirm.isPending && commands.confirm.variables?.work === 'discard';
  const failed = discarding
    ? undefined
    : commands.confirm.isError
      ? commands.confirm.error
      : commands.reject.isError
        ? commands.reject.error
        : undefined;

  return {
    held,
    result,
    failed: rejecting ? undefined : failed,
    confirm: (
      <Button
        size="sm"
        onClick={() => commands.confirm.mutate({ ...sent, confirmsDigest: held.confirmsDigest })}
        {...(stale ? { variant: 'secondary' as const } : {})}
        disabled={busy || stale}
        {...staleReason}
        aria-busy={commands.confirm.isPending}
      >
        {commands.confirm.isPending
          ? t('workflowExecution.confirmation.confirming')
          : t('workflowExecution.suspension.confirm')}
      </Button>
    ),
    discard: {
      id: 'discard',
      label: t('workflowExecution.work.discardAndSuspend'),
      icon: 'trash',
      onPress: () => {
        commands.confirm.reset();
        setDiscarding(true);
      },
      act: true,
      inMenu: true,
      disabled: busy || discardOption?.kind !== 'available',
      ...(discardOption?.kind === 'unavailable'
        ? { hint: discardUnavailableText(t, discardOption, held.attempt) }
        : discardCheck.isError
          ? { hint: t('workflowExecution.work.discardCheckFailed') }
          : discardOption === undefined
            ? { hint: t('workflowExecution.work.discardChecking') }
            : {}),
    },
    reject: (
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          commands.reject.reset();
          setRejecting(true);
        }}
        disabled={busy || stale}
        {...staleReason}
      >
        {t('workflowExecution.confirmation.reject')}
      </Button>
    ),
    dialog: (
      <>
        <DiscardWorkDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title={t('workflowExecution.work.discardDialog.suspendTitle', {
            step: held.stepTitle,
            result,
          })}
          count={discardOption?.kind === 'available' ? discardOption.count : 0}
          paths={discardOption?.kind === 'available' ? discardOption.paths : []}
          confirmLabel={t('workflowExecution.work.discardDialog.suspendConfirm')}
          pending={discardingNow}
          error={commands.confirm.isError ? commands.confirm.error : undefined}
          onConfirm={() =>
            commands.confirm.mutate(
              {
                ...sent,
                confirmsDigest: held.confirmsDigest,
                work: 'discard',
                confirmDestructive: true,
              },
              { onSuccess: () => setDiscarding(false) },
            )
          }
        />
        <RejectResultDialog
          open={rejecting}
          onOpenChange={setRejecting}
          stepTitle={held.stepTitle}
          result={result}
          keepsDrafts={false}
          pending={commands.reject.isPending || commands.continueAttempt.isPending}
          error={commands.reject.error}
          suspension={{
            onSubmitAndContinue: (feedback) =>
              commands.reject.mutate(
                { ...sent, feedback, rejectsDigest: held.confirmsDigest },
                {
                  onSuccess: () => {
                    setRejecting(false);
                    // The reason waits in the attempt; this Continue's Turn carries it.
                    commands.continueAttempt.mutate(sent);
                  },
                },
              ),
          }}
          onSubmit={(feedback) =>
            commands.reject.mutate(
              { ...sent, feedback, rejectsDigest: held.confirmsDigest },
              { onSuccess: () => setRejecting(false) },
            )
          }
        />
      </>
    ),
  };
}
