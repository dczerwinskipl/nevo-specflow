import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type { ResultAnswer, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { GitOperationLine } from '../../../git';
import { OpenRepository, useGitOperationHolding } from '../../../git/read-model';
import { conflictingDecisionsText, openTasksText, transitionLabel } from '../presentation';
import { workflowRefusalOf } from '../refusal';
import { RejectResultDialog } from './ConfirmationParts';
import { useNowStale, useStaleReason } from '../now/nowStale';
import { StateHint } from '../now/StateHint';
import { answerRefusalKey, isGitInTheWay, isRepairedInRepository } from './savedAnswer';
import type { useAgentAttemptCommands } from './useAgentAttemptCommands';
import { WithdrawAnswer, useWithdrawal } from './WithdrawAnswer';

type AnswerOf<State extends ResultAnswer['state']> = Extract<
  ResultAnswer,
  { readonly state: State }
>;

/** What a saved answer waits for; what the person can do about it, when they can, is beside it. */
function SavedAnswerLine({
  answer,
  specId,
}: {
  readonly answer: AnswerOf<'saved'>;
  readonly specId: string;
}) {
  const { t } = useTranslation();
  switch (answer.waitsFor) {
    // Whether that agent still works is checked at its own step; the notice there says so.
    case 'agent-turn':
    case 'agent-turn-unknown':
      return t('workflowExecution.answer.waits.agent');
    case 'git-operation':
      return (
        <>
          {t('workflowExecution.answer.waits.gitOperation')}
          <span className="block">
            <OpenRepository specId={specId} />
          </span>
        </>
      );
    case 'attempt-commit':
      return t('workflowExecution.answer.waits.commit');
    default:
      return isGitInTheWay(answer) ? (
        <>
          {t('workflowExecution.answer.waits.git')}
          <StateHint
            text={t('workflowExecution.answer.gitHint')}
            label={t('workflowExecution.answer.why')}
          />
        </>
      ) : (
        t('workflowExecution.answer.waits.next')
      );
  }
}

/** Why the owner decides again: what they confirmed changed, or the answer was refused. */
function RefusedAnswerLine({
  answer,
  specId,
}: {
  readonly answer: AnswerOf<'needs-review'>;
  readonly specId: string;
}) {
  const { t } = useTranslation();

  return answer.reason.code === 'WORKFLOW_CONFIRMATION_CHANGED' ? (
    t('workflowExecution.answer.changed')
  ) : (
    <>
      {t(`workflowExecution.answer.failed.${answer.decision}`)}
      <span className="mr-1.5">
        <StateHint
          text={t(answerRefusalKey(answer.reason))}
          label={t('workflowExecution.answer.why')}
        />
      </span>
      {isRepairedInRepository(answer.reason) ? (
        <>
          {' '}
          <OpenRepository specId={specId} />
        </>
      ) : null}
    </>
  );
}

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
   * (ADR 0049). Nothing waits for the owner: `withdraw` stands in place of the two buttons, and
   * `status` says which answer it is.
   */
  readonly saved: boolean;
  /** The answer came back to the owner, and `status` says so ("Decide again", attention tone). */
  readonly decideAgain: boolean;
  /**
   * One line about the owner's answer in place of the row's facts, with its (i): what a saved one
   * waits for, or why they decide again.
   */
  readonly line?: ReactNode;
  /** Takes the saved answer back. */
  readonly withdraw?: ReactNode;
  /** Confirm can never succeed for this result: it is not offered, and Reject leads. */
  readonly onlyReject: boolean;
  /** A command that was refused, for the place's alert (absent while Reject is open). */
  readonly failed: unknown;
  /** Absent when the projection does not offer it. */
  readonly confirm?: ReactNode;
  readonly reject?: ReactNode;
  /** Reject with the given feedback already written (the owner's undelivered messages). */
  readonly rejectWith?: (feedback: string) => void;
  readonly dialog: ReactNode;
}

/** The Reject the owner writes, of one result: it never opens for another one, or by itself. */
interface RejectDraft {
  /** `step#attempt` */
  readonly result: string;
  readonly open: boolean;
  /** What the field starts with; in a closed one, what the owner could not send. */
  readonly feedback?: string | undefined;
}

/**
 * The refusal of a Confirm or a Reject while it is still true. Once an answer is saved, withdrawn or
 * comes back, an earlier refusal speaks about what is gone; while one is saved, the row says what
 * became of a request whose answer was lost, and only that another answer was first is still said.
 */
function useCurrentRefusal(saved: AnswerOf<'saved'> | undefined, errors: readonly unknown[]) {
  const savedId = saved?.requestId;
  const [past, setPast] = useState<{
    readonly savedId: string | undefined;
    readonly errors: readonly unknown[];
  }>({ savedId, errors: [] });
  if (past.savedId !== savedId) {
    setPast({ savedId, errors });
  }

  return errors.find(
    (error) =>
      error != null &&
      !past.errors.includes(error) &&
      (saved === undefined || workflowRefusalOf(error).code === 'WORKFLOW_ANSWER_SAVED'),
  );
}

/**
 * The owner's decision on an agent's result (workflow-execution.md "Pending owner confirmation"),
 * one owner for every place that offers it (the Now block, the agent's Session): Confirm names the
 * step, the attempt and the digest of what it applies as the owner was shown them (a changed
 * position or confirmation is refused, never applied to something else); Reject opens the dialog
 * that asks what should change. Both wait for the agent's commit; while an unfinished Git operation
 * refuses them, `confirm` is that operation's line. A saved answer has Withdraw in their place, and
 * what a withdrawn or refused Reject said is in the dialog again. An answer saved elsewhere while the
 * dialog is open keeps the dialog and its text, and says why it cannot be sent. `commands` are the subject's
 * attempt commands of that place.
 */
export function useResultConfirmation({
  projection,
  commands,
  size,
  enabled = true,
  focusId,
}: {
  readonly projection: WorkflowActionProjection;
  readonly commands: ReturnType<typeof useAgentAttemptCommands>;
  /** The buttons' size: the Now block's own, or `sm` in a compact notice. */
  readonly size?: 'sm';
  /** False where the decision is not offered (a Session of another attempt): nothing is read for it. */
  readonly enabled?: boolean;
  /** What takes the focus after Withdraw, where `commands` moves it nowhere. */
  readonly focusId?: string;
}): ResultConfirmation | undefined {
  const { t } = useTranslation();
  const [rejectDraft, setRejectDraft] = useState<RejectDraft | undefined>();
  const typed = useRef('');
  // A stale page decides nothing: both wait for a read that succeeds (F6).
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const { position, actions } = projection;
  const { subject } = projection;
  const { specId } = subject;
  const confirming = position.kind === 'awaiting-confirmation' ? position : undefined;
  const answer = confirming?.answer;
  const saved = answer?.state === 'saved' ? answer : undefined;
  const withdrawal = useWithdrawal(
    subject,
    confirming && { step: confirming.step.id, attempt: confirming.attempt.number },
    saved?.requestId,
  );
  const operation = useGitOperationHolding(specId, 'confirm', {
    enabled: enabled && position.kind === 'awaiting-confirmation',
  });
  // A Confirm refused because the commit is not made yet is answered by the re-read, not an alert.
  const refusal = useCurrentRefusal(saved, [
    commands.confirm.isError &&
    workflowRefusalOf(commands.confirm.error).code !== 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED'
      ? commands.confirm.error
      : undefined,
    commands.reject.error,
  ]);
  const resultKey = confirming && `${confirming.step.id}#${String(confirming.attempt.number)}`;
  const draft = rejectDraft?.result === resultKey ? rejectDraft : undefined;
  const rejecting = draft?.open === true;
  // The Reject sent from here is the saved answer, also when its response was lost: it is done.
  if (
    rejecting &&
    saved?.decision === 'reject' &&
    commands.reject.variables !== undefined &&
    commands.reject.variables.feedback === saved.feedback
  ) {
    setRejectDraft(undefined);
  }

  if (position.kind !== 'awaiting-confirmation' || resultKey === undefined) {
    return undefined;
  }

  const { attempt, proposal } = position;
  const refused = answer?.state === 'needs-review' ? answer : undefined;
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
  // An unfinished Git operation refuses both; it stands in their place. A commit that waits says it,
  // and a saved answer waits for it by itself.
  const heldByGit = commitWaits || saved ? undefined : operation;
  const failed = refusal ?? withdrawal.failed;
  const openReject = (given?: string) => {
    const feedback = given ?? draft?.feedback ?? answer?.feedback ?? withdrawal.feedback;
    commands.reject.reset();
    typed.current = feedback ?? '';
    setRejectDraft({ result: resultKey, open: true, feedback });
  };

  // Cancel drops what was written; what a saved answer kept from being sent is there again later.
  const closeReject = () =>
    setRejectDraft(
      saved && typed.current.trim() !== ''
        ? { result: resultKey, open: false, feedback: typed.current }
        : undefined,
    );

  const onlyReject = refusedConfirm?.reason === 'task-decisions-conflict';
  const decideAgain =
    refused !== undefined && !onlyReject && refusedConfirm?.reason !== 'tasks-undecided';
  const status = saved
    ? t(`workflowExecution.answer.saved.${saved.decision}`)
    : onlyReject
      ? t('workflowExecution.confirmation.statusReject')
      : refusedConfirm?.reason === 'tasks-undecided'
        ? t('workflowExecution.confirmation.statusTasks')
        : decideAgain
          ? t('workflowExecution.answer.again')
          : undefined;
  const line = saved ? (
    <SavedAnswerLine answer={saved} specId={specId} />
  ) : refused ? (
    <RefusedAnswerLine answer={refused} specId={specId} />
  ) : undefined;
  const sizeProps = size ? { size } : {};

  return {
    result,
    commitWaits,
    ...(confirmRefused !== undefined ? { confirmRefused } : {}),
    ...(status !== undefined ? { status } : {}),
    saved: saved !== undefined,
    decideAgain,
    ...(line !== undefined ? { line } : {}),
    ...(saved && actions.withdrawAnswer
      ? {
          withdraw: (
            <WithdrawAnswer
              subject={subject}
              request={{ ...actions.withdrawAnswer, feedback: saved.feedback }}
              onSettled={commands.settle}
              focusId={focusId}
              size={size}
            />
          ),
        }
      : {}),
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
    dialog:
      actions.reject || rejecting ? (
        <RejectResultDialog
          open={rejecting}
          onOpenChange={(open) => (open ? undefined : closeReject())}
          stepTitle={position.step.title}
          result={result}
          keepsDrafts={(position.confirms.approvesDrafts ?? []).length > 0}
          pending={commands.reject.isPending}
          error={refusal}
          held={saved ? t('workflowExecution.answer.held') : undefined}
          onFeedbackChange={(feedback) => {
            typed.current = feedback;
          }}
          specId={specId}
          {...(draft?.feedback !== undefined ? { initialFeedback: draft.feedback } : {})}
          onSubmit={(feedback) =>
            commands.reject.mutate(
              { step: position.step.id, attempt: attempt.number, feedback },
              { onSuccess: () => setRejectDraft(undefined) },
            )
          }
        />
      ) : null,
  };
}
