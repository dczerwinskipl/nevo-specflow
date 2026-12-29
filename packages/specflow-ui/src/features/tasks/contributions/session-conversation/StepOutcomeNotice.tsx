import { useId, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  InlineNote,
  Spinner,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { changesStack, GitOperationLine, useChangesViewerOffered } from '../../../git';
import { useAppServices } from '../../../../app/useAppServices';
import { productIcons } from '../../../../shared/product-icons';
import type { WorkflowSubjectRef } from '../../execution/api';
import { returnsWork } from '../../execution/presentation';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import { useManualStepStart } from '../../execution/useWorkflowCommands';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { ExecutionSplitButton } from '../../execution/agent/ExecutionSplitButton';
import { ExecutionTargetLine } from '../../execution/agent/ExecutionTargetLine';
import { useResultConfirmation } from '../../execution/agent/useResultConfirmation';
import { confirmGoesToLine } from '../../execution/agent/ConfirmationParts';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { attemptChangesIn } from '../../execution/changes/commitChanges';
import { attemptCommitIn, type HandoffModel } from './handoff/deriveHandoff';
import {
  HandoffCommitRow,
  HandoffCommitStateRow,
  HandoffNextRow,
  HandoffSkeletonRow,
  HandoffSummaryRow,
  type HandoffMenuRoute,
} from './handoff/HandoffRows';
import { nextStepOffer, type NextStepStart } from './nextStep';
import { nextStepPreviewStack, type NextStepPreviewRoot } from './NextStepPreview';
import { useCommitGitHold, useNextStepGitHolds } from './useNextStepGitHolds';
import { resultPreviewStack, type ResultPreviewRoot } from './ResultPreview';
import { StepNoticeCard } from './StepNoticeCard';
import {
  openSubjectLabel,
  sessionAttemptEnd,
  useShowStep,
  type NoticePlacement,
} from './sessionStepState';

/**
 * What Confirm does besides moving the run on, from the projection's `confirms` (what the Now
 * block's note says in full): "It also approves 3 tasks." and the agent's Task decisions it records,
 * as one line; none when Confirm does nothing more.
 */
function confirmAlsoLines(
  t: TFunction,
  confirmation: Extract<WorkflowActionProjection['position'], { kind: 'awaiting-confirmation' }>,
): string[] {
  const drafts = confirmation.confirms.approvesDrafts?.length ?? 0;
  const decisions = confirmation.confirms.taskDecisions?.length ?? 0;
  const parts = [
    drafts > 0 ? t('workflowExecution.sessionNotice.next.alsoApproves', { count: drafts }) : '',
    decisions > 0
      ? t('workflowExecution.sessionNotice.next.alsoRecords', { count: decisions })
      : '',
  ].filter(Boolean);

  return parts.length > 0 ? [parts.join(' ')] : [];
}

/**
 * The commit row of the attempt the notice is about (#418): its commit as the subject's workflow
 * history records it (the hand-off record's own source and rule), only for a committed sha, with
 * View changes where the viewer is offered. The viewer opens as the commit's tab beside the Session
 * from the split width (the same tab again on a second press), else over the Session, Back
 * returning to it.
 */
function useAttemptCommitRow(
  context: SessionWorkflowNoticeContext,
  attempt: { readonly step: string; readonly attempt: number } | undefined,
):
  | {
      readonly commit: NonNullable<HandoffModel['commit']>;
      readonly onViewChanges: ((sha: string) => void) | undefined;
    }
  /** The history is being read: the row's place is kept. */
  | 'loading'
  | undefined {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const offered = useChangesViewerOffered();
  const { specId, collection, step } = context;
  const { taskId } = step;
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, taskId),
    queryFn: ({ signal }) =>
      workflowExecutionApi.history(taskId === undefined ? { specId } : { specId, taskId }, signal),
    // An archived Specification's workflow is not read.
    enabled: attempt !== undefined && collection === 'current',
    retry: false,
  });
  if (attempt && history.isPending && history.fetchStatus !== 'idle') {
    return 'loading';
  }

  const commit = attempt
    ? attemptCommitIn(t, history.data, attempt.step, attempt.attempt)
    : undefined;
  if (!attempt || !commit) {
    return undefined;
  }

  const changes = offered
    ? attemptChangesIn(specId, history.data, attempt.step, attempt.attempt)
    : undefined;

  return {
    commit,
    onViewChanges: changes
      ? () => {
          const params = {
            ...changes,
            ...(context.openWorkspaceFile
              ? { onOpenCurrentVersion: context.openWorkspaceFile }
              : {}),
          };
          void (supportsSplit
            ? navigation.openTab(changesStack, params)
            : navigation.open(changesStack, params));
        }
      : undefined,
  };
}

/**
 * Where an outcome notice belongs (workflow-execution.md "Continue from the agent's Session"):
 * above the Composer (`composer`) while the owner can act on it here or it settles by itself (a
 * result to confirm, the attempt's commit, a next step to start here); else (`history`) a flat
 * entry at the end of the Turn that finished the attempt: what became of it, read on demand.
 * `undefined`: nothing to say.
 */
export function outcomePlacement(
  projection: WorkflowActionProjection,
  end: ReturnType<typeof sessionAttemptEnd>,
  canManage: boolean,
): NoticePlacement | undefined {
  if (end === 'confirmation' || end === 'commit') {
    return 'composer';
  }

  if (end !== 'handoff' || projection.handoff?.kind !== 'transition') {
    return undefined;
  }

  const offer = nextStepOffer(projection);
  if (offer) {
    return offer.held !== undefined || (canManage && offer.canRun) ? 'composer' : 'history';
  }

  return projection.position.kind === 'ready' || projection.position.kind === 'not-started'
    ? undefined
    : 'history';
}

/**
 * Above the Composer of a Session whose step attempt is over while the owner can act on it here or
 * it settles by itself (workflow-execution.md "Continue from the agent's Session", What comes
 * next), from the projection alone, in the hand-off record's rows (one card, the same row family):
 * 1, what happened ("Implementation · Done", or "· The agent finished" while its result is not the
 * workflow's yet), ⋯ with the subject's routes; 2, the attempt's commit (View changes), or in its
 * place that it is being saved or was not saved; 3, what comes next: "Result to confirm: Done ›"
 * (its preview) with where Confirm leads, or "Next: Review ›" (its preview) with who does it, or
 * why a start is held. Under the rows at most the notice's own actions: Reject and Confirm, the
 * next step's starts (at most two), or the subject's route where Retry commit is (its Now block).
 * Nothing starts without the owner's click; what the owner does themselves is in the Now block.
 */
export function StepOutcomeNotice({
  context,
  projection,
  onRun,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly projection: WorkflowActionProjection;
  /** Run with agent: the Session's notice opens the start dialog for this step (and keeps it). */
  readonly onRun: (next: NextStepStart) => void;
}) {
  const { t } = useTranslation();
  const { sessionId, specId, collection, step: session, canManage } = context;
  const { taskId } = session;
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const openSpecification = useShowStep(specId, undefined, collection);
  const openTask = useShowStep(specId, taskId, collection);
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  const manualStart = useManualStepStart(
    subject,
    projection,
    taskId === undefined ? openSpecification : openTask,
  );
  const end = sessionAttemptEnd(projection, {
    sessionId,
    specId,
    taskId,
    stepId: session.stepId,
    attempt: session.attempt,
  });
  // Confirm and Reject of this Session's result: the Now block's own owner of them.
  const attemptCommands = useAgentAttemptCommands(subject);
  const resultRowId = useId();
  const confirmation = useResultConfirmation({
    projection,
    commands: attemptCommands,
    size: 'sm',
    enabled: end === 'confirmation',
    focusId: resultRowId,
  });
  const gitHolds = useNextStepGitHolds(specId, projection, {
    enabled: end === 'handoff',
    refresh: attemptCommands.refresh,
  });
  const commitHold = useCommitGitHold(specId, projection, { enabled: end !== undefined });
  const { position, attemptCommit, handoff } = projection;
  // The attempt whose commit row the notice shows: the result's, or the hand-off's.
  const shownAttempt =
    end === 'confirmation' && position.kind === 'awaiting-confirmation'
      ? { step: position.step.id, attempt: position.attempt.number }
      : end === 'handoff' && handoff?.kind === 'transition'
        ? { step: handoff.from.step, attempt: handoff.from.attempt }
        : undefined;
  const committed = useAttemptCommitRow(context, shownAttempt);
  if (!end || outcomePlacement(projection, end, canManage) !== 'composer') {
    return null;
  }

  const label = session.title;
  const fullMenu: readonly HandoffMenuRoute[] =
    taskId === undefined ? ['specification'] : ['specification', 'task'];
  // Where Retry commit is (the subject's Now block): its route is the notice's one button, and the
  // ⋯ keeps only the other route.
  const subjectRoute: HandoffMenuRoute = taskId === undefined ? 'specification' : 'task';
  const subjectButton = (
    <Button
      size="sm"
      variant="secondary"
      onClick={subjectRoute === 'task' ? openTask : openSpecification}
    >
      {openSubjectLabel(t, taskId)}
    </Button>
  );
  // Only the owner who manages the Session gets actions; a viewer has the rows and the ⋯.
  const notice = (parts: {
    readonly summary: {
      readonly mark: HandoffModel['mark'];
      readonly step: string;
      readonly result: string;
    };
    readonly commitRow?: ReactNode;
    readonly next?: ReactNode;
    readonly actions?: ReactNode;
    /** The action is the subject's route: the ⋯ keeps the other one. */
    readonly subjectAction?: boolean;
    readonly alert?: ReactNode;
  }) => {
    const actions = canManage ? parts.actions : undefined;
    const menu =
      actions && parts.subjectAction
        ? fullMenu.filter((route) => route !== subjectRoute)
        : fullMenu;

    return (
      <StepNoticeCard
        label={label}
        kind={end}
        rows={
          <>
            <HandoffSummaryRow
              {...parts.summary}
              menu={menu}
              taskId={taskId}
              onOpenSpecification={openSpecification}
              onOpenTask={openTask}
            />
            {parts.commitRow}
            {parts.next}
          </>
        }
        actions={actions}
        alert={parts.alert}
      />
    );
  };

  const agentFinished = t('workflowExecution.sessionNotice.next.agentFinished');
  const committedRow =
    committed === 'loading' ? (
      <HandoffSkeletonRow width="w-1/3" />
    ) : committed ? (
      <HandoffCommitRow commit={committed.commit} onViewChanges={committed.onViewChanges} />
    ) : null;
  const savingRow = (step: string) =>
    commitHold ? (
      <HandoffCommitStateRow state="waiting">
        {t('workflowExecution.attemptCommit.waits', { step })}
      </HandoffCommitStateRow>
    ) : (
      <HandoffCommitStateRow state="saving">
        {t('workflowExecution.sessionNotice.next.saving')}
      </HandoffCommitStateRow>
    );
  const commitHoldLine = commitHold ? (
    <GitOperationLine specId={specId} operation={commitHold} size="sm" />
  ) : undefined;
  const saveFailedRow = (
    <HandoffCommitStateRow state="failed">
      {t('workflowExecution.sessionNotice.next.saveFailed')}
    </HandoffCommitStateRow>
  );

  // (a), (b): the agent finished; its result is not the workflow's yet. Never "done" here.
  if (end === 'confirmation' && position.kind === 'awaiting-confirmation' && confirmation) {
    const { result, commitWaits } = confirmation;
    const root: ResultPreviewRoot = {
      sessionId,
      specId,
      taskId,
      collection,
      stepId: position.step.id,
      attempt: position.attempt.number,
      result,
    };
    // Confirm and Reject wait for the commit of the agent's work: while it runs (it is read again),
    // or once it failed (its retry is in the Now block).
    const committing = projection.actions.confirm?.unavailable?.reason === 'attempt-commit-pending';

    // Retry commit is in the subject's Now block, also for the commit a saved answer waits for.
    const retriedInNow = confirmation.saved
      ? attemptCommit?.reason === 'attempt-commit-failed'
      : commitWaits && !committing;

    const openResultPreview = () =>
      void (supportsSplit
        ? navigation.openTab(resultPreviewStack, root)
        : navigation.open(resultPreviewStack, root));

    return (
      <>
        {notice({
          summary: { mark: 'waiting', step: position.step.title, result: agentFinished },
          commitRow: !commitWaits
            ? committedRow
            : committing
              ? savingRow(position.step.title)
              : saveFailedRow,
          // The result's name opens its preview; Confirm and Reject sit inline beside it when wide
          // and wrap together when narrow.
          next: (
            <HandoffNextRow
              icon={productIcons.review}
              id={resultRowId}
              prefixTone={confirmation.decideAgain ? 'attention' : undefined}
              prefix={
                position.answer && confirmation.status
                  ? `${confirmation.status}:`
                  : t('workflowExecution.sessionNotice.next.confirmLabel')
              }
              label={result}
              onLabelClick={openResultPreview}
              wrapSecondary
              secondary={
                confirmation.saved || commitWaits || confirmation.onlyReject ? (
                  confirmation.line
                ) : (
                  <>
                    {confirmation.line ? <span className="block">{confirmation.line}</span> : null}
                    <span className="block">{confirmGoesToLine(t, position)}</span>
                    {confirmAlsoLines(t, position).map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                  </>
                )
              }
              actions={
                !commitWaits && canManage ? (
                  <>
                    {confirmation.withdraw}
                    {confirmation.reject}
                    {confirmation.confirm}
                  </>
                ) : undefined
              }
            />
          ),
          actions: retriedInNow
            ? subjectButton
            : commitWaits && committing
              ? commitHoldLine
              : undefined,
          subjectAction: retriedInNow,
          alert: confirmation.failed ? (
            <WorkflowRefusalAlert error={confirmation.failed} specId={specId} />
          ) : confirmation.confirmRefused ? (
            <InlineNote tone="attention">{confirmation.confirmRefused}</InlineNote>
          ) : null,
        })}
        {confirmation.dialog}
      </>
    );
  }

  // Every write waits for the attempt's commit: nothing to offer until it ran (it is read again).
  if (end === 'commit' && attemptCommit) {
    const pending = attemptCommit.reason === 'attempt-commit-pending';
    const step = attemptCommit.stepTitle ?? label;

    return notice({
      summary: { mark: 'waiting', step, result: agentFinished },
      commitRow: pending ? savingRow(step) : saveFailedRow,
      actions: pending ? commitHoldLine : subjectButton,
      subjectAction: !pending,
    });
  }

  // (c), (d): the step is done; the workflow took its result.
  if (handoff?.kind !== 'transition') {
    return null;
  }

  const offer = nextStepOffer(projection, sessionId, gitHolds);
  if (offer) {
    const { next, title, canRun, hasAgent, held, target } = offer;
    const root: NextStepPreviewRoot = {
      sessionId,
      specId,
      taskId,
      collection,
      sessionStep: { stepId: session.stepId, attempt: session.attempt },
      nextStepId: next.step.id,
      nextStepTitle: title,
      canManage,
    };

    const openStepPreview = () =>
      void (supportsSplit
        ? navigation.openTab(nextStepPreviewStack, root)
        : navigation.open(nextStepPreviewStack, root));

    return notice({
      // The step and the result its definition names ("Implementation · Done"), as configured.
      summary: {
        mark: returnsWork(handoff.verdict) ? 'blocking' : 'done',
        step: handoff.from.title,
        result: handoff.label ?? handoff.transition,
      },
      commitRow: committedRow,
      // Next step proposal sits alongside its primary SplitButton (wrapping naturally when narrow),
      // without a navigation chevron on an unstarted step.
      next: (
        <HandoffNextRow
          icon={productIcons.workflowStep}
          prefix={t('workflowExecution.sessionNotice.next.then')}
          label={title}
          secondary={
            held === 'attempt-commit-pending' && commitHold && attemptCommit ? (
              t('workflowExecution.attemptCommit.waits', {
                step: attemptCommit.stepTitle ?? attemptCommit.step,
              })
            ) : held === 'attempt-commit-pending' ? (
              <span className="inline-flex items-center gap-2">
                {t('workflowExecution.sessionNotice.next.heldPending')}
                <Spinner size="sm" />
              </span>
            ) : held === 'attempt-commit-failed' ? (
              t('workflowExecution.sessionNotice.next.heldFailed')
            ) : held === 'held-suspension' ? (
              t('workflowExecution.sessionNotice.next.heldSuspension')
            ) : (
              <ExecutionTargetLine specId={specId} target={target} linkSession={false} />
            )
          }
          actions={
            canRun ? (
              <ExecutionSplitButton
                specId={specId}
                target={target}
                viewedSessionId={sessionId}
                hasAgentOption={hasAgent}
                {...(target.gitOperation ? { primaryVariant: 'secondary' as const } : {})}
                manualDisabled={manualStart.isPending}
                manualBusy={manualStart.isPending}
                onSelectAgent={(selection) =>
                  onRun({ ...offer.start, ...(selection ? { session: selection } : {}) })
                }
                onExecuteManual={manualStart.execute}
                onPreviewStep={openStepPreview}
              />
            ) : undefined
          }
        />
      ),
      actions: canRun
        ? undefined
        : held === 'attempt-commit-failed'
          ? subjectButton
          : held === 'attempt-commit-pending'
            ? commitHoldLine
            : undefined,
      subjectAction: !canRun && held === 'attempt-commit-failed',
      alert: manualStart.isError ? (
        <WorkflowRefusalAlert error={manualStart.error} specId={specId} />
      ) : undefined,
    });
  }

  // The rest is the attempt's hand-off record in the transcript (`AttemptHandoffEntry`), never
  // where the workflow is now.
  return null;
}
