import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { transitionLabel } from '../presentation';
import { RejectResultDialog } from './ConfirmationParts';
import { useNowStale, useStaleReason } from '../now/nowStale';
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
  projection,
  commands,
}: {
  readonly projection: WorkflowActionProjection | undefined;
  readonly commands: ReturnType<typeof useAgentAttemptCommands>;
}): HeldSuspensionDecision | undefined {
  const { t } = useTranslation();
  const [rejecting, setRejecting] = useState(false);
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const held = projection?.heldSuspension;
  if (!held) {
    return undefined;
  }

  const result = transitionLabel(held.transition);
  const sent = { step: held.step, attempt: held.attempt };
  const busy = commands.confirm.isPending || commands.reject.isPending;
  const failed = commands.confirm.isError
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
    ),
  };
}
