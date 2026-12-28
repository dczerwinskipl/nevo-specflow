import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { GitOperationLine } from '../../../git';
import { useGitOperationHolding } from '../../../git/read-model';
import { conflictingDecisionsText, openTasksText, transitionLabel } from '../presentation';
import { workflowRefusalOf } from '../refusal';
import { RejectResultDialog } from './ConfirmationParts';
import { useNowStale, useStaleReason } from '../now/nowStale';
import type { useAgentAttemptCommands } from './useAgentAttemptCommands';

/** Confirm and Reject of an agent's result that waits for the owner, wherever they are offered. */
export interface ResultConfirmation {
  /** The result as the workflow definition names it ("Design approved"). */
  readonly result: string;
  /**
   * Confirm and Reject wait for the commit of the agent's work (running or failed): both are
   * disabled, and the place that offers them says why.
   */
  readonly commitWaits: boolean;
  /**
   * Why Confirm alone is disabled or absent: the result enters a wait step while Tasks are undecided, or Tasks
   * changed and refuse its decisions. Reject stays; the place that offers them shows this text.
   */
  readonly confirmRefused?: string;
  /** What the result waits for when that is not the owner's Confirm; the row's title. */
  readonly status?: string;
  /**
   * The owner answered while an agent works in the checkout: the answer is saved and applied after it
   * (ADR 0049). Neither button is offered, and `status` says it.
   */
  readonly saved: boolean;
  /** Confirm can never succeed for this result: it is not offered, and Reject leads. */
  readonly onlyReject: boolean;
  /** A Confirm or Reject that was refused, for the place's alert (absent while Reject is open). */
  readonly failed: unknown;
  /** Absent when the projection does not offer it. */
  readonly confirm?: ReactNode;
  readonly reject?: ReactNode;
  /** Reject with the given feedback already written (the owner's undelivered messages). */
  readonly rejectWith?: (feedback: string) => void;
  readonly dialog: ReactNode;
}

/**
 * The owner's decision on an agent's result (workflow-execution.md "Pending owner confirmation"),
 * one owner for every place that offers it (the Now block, the agent's Session): Confirm names the
 * step, the attempt and the digest of what it applies as the owner was shown them (a changed
 * position or confirmation is refused, never applied to something else); Reject opens the dialog
 * that asks what should change. Both wait for the agent's commit; while an unfinished Git operation
 * refuses them, `confirm` is that operation's line. `commands` are the subject's
 * attempt commands of that place.
 */
export function useResultConfirmation({
  projection,
  commands,
  size,
  enabled = true,
}: {
  readonly projection: WorkflowActionProjection;
  readonly commands: ReturnType<typeof useAgentAttemptCommands>;
  /** The buttons' size: the Now block's own, or `sm` in a compact notice. */
  readonly size?: 'sm';
  /** False where the decision is not offered (a Session of another attempt): nothing is read for it. */
  readonly enabled?: boolean;
}): ResultConfirmation | undefined {
  const { t } = useTranslation();
  const [rejecting, setRejecting] = useState(false);
  /** The feedback a Reject starts with (the owner messages the agent never got), if any. */
  const [rejectFeedback, setRejectFeedback] = useState<string | undefined>();
  // A stale page decides nothing: both wait for a read that succeeds (F6).
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const { position, actions } = projection;
  const { specId } = projection.subject;
  const operation = useGitOperationHolding(specId, 'confirm', {
    enabled: enabled && position.kind === 'awaiting-confirmation',
  });
  if (position.kind !== 'awaiting-confirmation') {
    return undefined;
  }

  const { attempt, proposal } = position;
  const result = transitionLabel(proposal.transition);
  const refusedConfirm = actions.confirm?.unavailable;
  const confirmRefused =
    refusedConfirm?.reason === 'tasks-undecided'
      ? t('workflowExecution.confirmation.tasksUndecided', {
          tasks: openTasksText(t, refusedConfirm.undecidedTasks),
        })
      : refusedConfirm?.reason === 'task-decisions-conflict'
        ? t('workflowExecution.confirmation.decisionsConflict', {
            tasks: conflictingDecisionsText(t, refusedConfirm.conflictingDecisions),
          })
        : undefined;
  const commitWaits =
    (refusedConfirm !== undefined && confirmRefused === undefined) ||
    actions.reject?.unavailable !== undefined;
  // An unfinished Git operation refuses both; it stands in their place. A commit that waits says it.
  const heldByGit = commitWaits ? undefined : operation;
  // A Confirm refused because the commit is not made yet is answered by the re-read, not an alert.
  const confirmError =
    commands.confirm.isError &&
    workflowRefusalOf(commands.confirm.error).code !== 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED'
      ? commands.confirm.error
      : undefined;
  const failed = confirmError ?? (commands.reject.isError ? commands.reject.error : undefined);
  const openReject = (feedback?: string) => {
    commands.reject.reset();
    setRejectFeedback(feedback);
    setRejecting(true);
  };

  const onlyReject = refusedConfirm?.reason === 'task-decisions-conflict';
  const saved = position.answer?.state === 'saved';
  const status = saved
    ? t('workflowExecution.now.activeWorks.state.answer-saved')
    : onlyReject
      ? t('workflowExecution.confirmation.statusReject')
      : refusedConfirm?.reason === 'tasks-undecided'
        ? t('workflowExecution.confirmation.statusTasks')
        : undefined;
  const sizeProps = size ? { size } : {};

  return {
    result,
    commitWaits,
    ...(confirmRefused !== undefined ? { confirmRefused } : {}),
    ...(status !== undefined ? { status } : {}),
    saved,
    onlyReject,
    failed: rejecting ? undefined : failed,
    ...(heldByGit
      ? {
          confirm: <GitOperationLine specId={specId} operation={heldByGit} size={size ?? 'md'} />,
        }
      : actions.confirm && !onlyReject
        ? {
            confirm: (
              <Button
                {...sizeProps}
                onClick={() =>
                  commands.confirm.mutate({
                    step: position.step.id,
                    attempt: attempt.number,
                    confirmsDigest: position.confirmsDigest,
                  })
                }
                {...(stale || confirmRefused !== undefined
                  ? { variant: 'secondary' as const }
                  : {})}
                disabled={
                  commands.confirm.isPending || commitWaits || confirmRefused !== undefined || stale
                }
                {...staleReason}
                aria-busy={commands.confirm.isPending}
              >
                {commands.confirm.isPending
                  ? t('workflowExecution.confirmation.confirming')
                  : t('workflowExecution.confirmation.confirm')}
              </Button>
            ),
          }
        : {}),
    ...(actions.reject && !heldByGit
      ? {
          reject: (
            <Button
              {...sizeProps}
              variant={onlyReject && !stale ? 'primary' : 'secondary'}
              onClick={() => openReject()}
              disabled={commands.confirm.isPending || commitWaits || stale}
              {...staleReason}
            >
              {t('workflowExecution.confirmation.reject')}
            </Button>
          ),
          rejectWith: (feedback: string) => openReject(feedback),
        }
      : {}),
    dialog: actions.reject ? (
      <RejectResultDialog
        open={rejecting}
        onOpenChange={setRejecting}
        stepTitle={position.step.title}
        result={result}
        keepsDrafts={(position.confirms.approvesDrafts ?? []).length > 0}
        pending={commands.reject.isPending}
        error={commands.reject.error}
        specId={specId}
        {...(rejectFeedback !== undefined ? { initialFeedback: rejectFeedback } : {})}
        onSubmit={(feedback) =>
          commands.reject.mutate(
            { step: position.step.id, attempt: attempt.number, feedback },
            { onSuccess: () => setRejecting(false) },
          )
        }
      />
    ) : null,
  };
}
