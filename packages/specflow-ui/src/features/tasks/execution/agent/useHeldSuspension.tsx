import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { GitOperationLine } from '../../../git';
import { useGitOperationHolding } from '../../../git/read-model';
import type { WorkflowSubjectRef } from '../api';
import { SecureWorkDialog } from '../secured-work/SecureWorkDialog';
import type { RowCommand } from '../now/TaskWorkRow';
import { transitionLabel } from '../presentation';
import { DecisionActions, RejectResultDialog } from './ConfirmationParts';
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
  /** Confirm and Reject in their one order ({@link DecisionActions}). */
  readonly actions: ReactNode;
  /**
   * The row's `⋯` items: the dispositions other than the preselected one (Commit & suspend,
   * Stash & suspend…, Discard & suspend…, ADR 0037); a set-aside or discard is
   * disabled with why when the check says it cannot be done.
   */
  readonly secure: readonly RowCommand[];
  /** What the agent proposed (`workflow finish --work`), preselected as Confirm; commit if none. */
  readonly proposed: 'commit' | SecureDisposition;
  /**
   * The files the proposed stash or discard takes, once checked (SpecFlow's documents are always
   * committed, so they can be fewer than the unfinished work); the unfinished work until then.
   */
  readonly proposalFiles: { readonly count: number; readonly paths: readonly string[] };
  /** Why the preselected set-aside or discard cannot be done now, if it cannot (or could not be checked). */
  readonly proposalUnavailable?: string;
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
  // Whatever happens to the work (commit, stash, discard) is refused during a Git operation.
  const workHeld = useGitOperationHolding(subject.specId, 'commit', {
    enabled: held !== undefined,
  });
  const rejectHeld = useGitOperationHolding(subject.specId, 'confirm', {
    enabled: held !== undefined,
  });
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
    retryOnMount: true,
  });
  // Decided, also when the response to its Reject was lost: a later one does not open the dialog.
  if (projection && !held && rejecting) {
    setRejecting(false);
  }

  if (!held) {
    return undefined;
  }

  const result = transitionLabel(held.transition);
  const sent = { step: held.step, attempt: held.attempt };
  // The agent's proposal is the preselected Confirm; the owner chooses another from `⋯`.
  const proposed = held.proposedWork ?? 'commit';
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
  const commitCommand: RowCommand = {
    id: 'commit',
    label: t('workflowExecution.suspension.commitAndSuspend'),
    icon: 'circle-check',
    onPress: () =>
      commands.confirm.mutate({ ...sent, confirmsDigest: held.confirmsDigest, work: 'commit' }),
    act: true,
    inMenu: true,
    disabled: busy || stale,
  };
  const proposalUnavailable =
    proposed === 'commit'
      ? undefined
      : secureOption?.kind === 'unavailable'
        ? secureUnavailableText(t, secureOption, held.attempt, proposed)
        : secureOption === undefined && secureCheck.isError
          ? t('workflowExecution.work.discardCheckFailed')
          : undefined;
  const failed =
    securing !== undefined
      ? undefined
      : commands.confirm.isError
        ? commands.confirm.error
        : commands.reject.isError
          ? commands.reject.error
          : undefined;

  const confirm = workHeld ? (
    <GitOperationLine specId={subject.specId} operation={workHeld} size="sm" />
  ) : proposed === 'commit' ? (
    <Button
      size="sm"
      onClick={() =>
        commands.confirm.mutate({
          ...sent,
          confirmsDigest: held.confirmsDigest,
          // Named when the agent proposed commit, so the owner's choice is explicit.
          ...(held.proposedWork !== undefined ? { work: 'commit' as const } : {}),
        })
      }
      {...(stale ? { variant: 'secondary' as const } : {})}
      disabled={busy || stale}
      {...staleReason}
      aria-busy={commands.confirm.isPending}
    >
      {commands.confirm.isPending
        ? t('workflowExecution.confirmation.confirming')
        : t('workflowExecution.suspension.confirm')}
    </Button>
  ) : (
    // The proposed set-aside or discard opens its own confirmation, as from `⋯`.
    <Button
      size="sm"
      {...(stale ? { variant: 'secondary' as const } : {})}
      onClick={() => {
        commands.confirm.reset();
        setSecuring(proposed);
      }}
      disabled={busy || stale || secureOption?.kind !== 'available'}
      {...staleReason}
    >
      {proposed === 'set-aside'
        ? t('workflowExecution.work.setAsideAndSuspend')
        : t('workflowExecution.work.discardAndSuspend')}
    </Button>
  );
  const reject = rejectHeld ? null : (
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
  );

  return {
    held,
    result,
    failed: rejecting ? undefined : failed,
    proposed,
    proposalFiles:
      secureOption?.kind === 'available'
        ? { count: secureOption.count, paths: secureOption.paths }
        : { count: held.count, paths: held.paths },
    ...(proposalUnavailable !== undefined ? { proposalUnavailable } : {}),
    actions: <DecisionActions confirm={confirm} reject={reject} />,
    secure: workHeld
      ? []
      : [
          ...(proposed !== 'commit' ? [commitCommand] : []),
          ...(['set-aside', 'discard'] as const)
            .filter((disposition) => disposition !== proposed)
            .map(secureCommand),
        ],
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
              ? t('workflowExecution.work.setAsideDialog.suspendTitle')
              : t('workflowExecution.work.discardDialog.suspendTitle')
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
          specId={subject.specId}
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
          specId={subject.specId}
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
