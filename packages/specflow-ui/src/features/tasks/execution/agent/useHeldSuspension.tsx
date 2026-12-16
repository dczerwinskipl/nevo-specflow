import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import type { WorkflowSubjectRef } from '../api';
import { SecureWorkDialog } from '../secured-work/SecureWorkDialog';
import type { RowCommand } from '../now/TaskWorkRow';
import { transitionLabel } from '../presentation';
import { RejectResultDialog } from './ConfirmationParts';
import { useNowStale, useStaleReason } from '../now/nowStale';
import { secureUnavailableText } from './SwitchAgentParts';
import type { SecureDisposition } from './switchAgent';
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
   * Set aside work and suspend… and Discard work and suspend… (ADR 0037), the row's `⋯` items: the
   * agent's files are set back and kept recoverable instead of committed; disabled with why when
   * the check says they cannot be.
   */
  readonly secure: readonly RowCommand[];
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
  const [securing, setSecuring] = useState<SecureDisposition | undefined>();
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const held = projection?.heldSuspension;
  // Whether the work can be set aside or discarded, read before the click (explain before action).
  const secureCheck = useQuery({
    queryKey: [
      'workflow',
      'secure-check',
      subject.specId,
      subject.taskId ?? null,
      held?.step ?? null,
      held?.attempt ?? null,
      held?.confirmsDigest ?? null,
    ],
    queryFn: ({ signal }) =>
      workflowExecutionApi.checkHeldSuspensionSecure(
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
  const secureOption = secureCheck.data;
  const securingNow =
    commands.confirm.isPending &&
    (commands.confirm.variables?.work === 'set-aside' ||
      commands.confirm.variables?.work === 'discard');
  const secureCommand = (disposition: SecureDisposition): RowCommand => ({
    id: disposition,
    label:
      disposition === 'set-aside'
        ? t('workflowExecution.work.setAsideAndSuspend')
        : t('workflowExecution.work.discardAndSuspend'),
    icon: disposition === 'set-aside' ? 'archive' : 'trash',
    onPress: () => {
      commands.confirm.reset();
      setSecuring(disposition);
    },
    act: true,
    inMenu: true,
    disabled: busy || secureOption?.kind !== 'available',
    ...(secureOption?.kind === 'unavailable'
      ? { hint: secureUnavailableText(t, secureOption, held.attempt, disposition) }
      : secureCheck.isError
        ? { hint: t('workflowExecution.work.discardCheckFailed') }
        : secureOption === undefined
          ? { hint: t('workflowExecution.work.discardChecking') }
          : {}),
  });
  const failed =
    securing !== undefined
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
    secure: [secureCommand('set-aside'), secureCommand('discard')],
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
        <SecureWorkDialog
          disposition={securing ?? 'discard'}
          open={securing !== undefined}
          onOpenChange={(open) => {
            if (!open) {
              setSecuring(undefined);
            }
          }}
          title={
            securing === 'set-aside'
              ? t('workflowExecution.work.setAsideDialog.suspendTitle', {
                  step: held.stepTitle,
                  result,
                })
              : t('workflowExecution.work.discardDialog.suspendTitle', {
                  step: held.stepTitle,
                  result,
                })
          }
          count={secureOption?.kind === 'available' ? secureOption.count : 0}
          paths={secureOption?.kind === 'available' ? secureOption.paths : []}
          confirmLabel={
            securing === 'set-aside'
              ? t('workflowExecution.work.setAsideDialog.suspendConfirm')
              : t('workflowExecution.work.discardDialog.suspendConfirm')
          }
          pending={securingNow}
          error={commands.confirm.isError ? commands.confirm.error : undefined}
          onConfirm={() =>
            commands.confirm.mutate(
              {
                ...sent,
                confirmsDigest: held.confirmsDigest,
                work: securing ?? 'discard',
                // Only a discard is destructive; a set-aside loses nothing.
                ...(securing === 'set-aside' ? {} : { confirmDestructive: true }),
              },
              { onSuccess: () => setSecuring(undefined) },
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
