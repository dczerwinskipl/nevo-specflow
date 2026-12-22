import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Spinner, useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { changesStack, useChangesViewerOffered } from '../../../git';
import { useAppServices } from '../../../../app/useAppServices';
import { productIcons } from '../../../../shared/product-icons';
import type { WorkflowSubjectRef } from '../../execution/api';
import { isFailResult } from '../../execution/presentation';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import { useWorkflowCommands } from '../../execution/useWorkflowCommands';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { ExecutionAlternativesMenu } from '../../execution/agent/ExecutionAlternativesMenu';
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
import { NextStepStartButtons } from './NextStepStartButtons';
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
  // Confirm and Reject of this Session's result: the Now block's own owner of them.
  const workflowCommands = useWorkflowCommands(subject);
  const confirmation = useResultConfirmation({
    projection,
    commands: useAgentAttemptCommands(subject),
    size: 'sm',
  });

  const end = sessionAttemptEnd(projection, {
    sessionId,
    specId,
    taskId,
    stepId: session.stepId,
    attempt: session.attempt,
  });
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
  const savingRow = (
    <HandoffCommitStateRow state="saving">
      {t('workflowExecution.sessionNotice.next.saving')}
    </HandoffCommitStateRow>
  );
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

    return (
      <>
        {notice({
          summary: { mark: 'waiting', step: position.step.title, result: agentFinished },
          commitRow: !commitWaits ? committedRow : committing ? savingRow : saveFailedRow,
          // The result's name opens its preview: its feedback, files, commit, and where Confirm
          // and Reject lead.
          next: (
            <HandoffNextRow
              icon={productIcons.review}
              prefix={t('workflowExecution.sessionNotice.next.confirmLabel')}
              label={result}
              // Beside the Session from the split width (the same tab again on a second click), a
              // screen over the Session below it, as the next step's preview.
              onOpen={() =>
                void (supportsSplit
                  ? navigation.openTab(resultPreviewStack, root)
                  : navigation.open(resultPreviewStack, root))
              }
              wrapSecondary
              // Where Confirm leads, and what else it does only when it does more (the preview has
              // the drafts and decisions themselves).
              secondary={
                !commitWaits ? (
                  <>
                    <span className="block">{confirmGoesToLine(t, position)}</span>
                    {confirmAlsoLines(t, position).map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                  </>
                ) : undefined
              }
            />
          ),
          // Secondary left, primary right, as every start in this notice.
          actions: !commitWaits ? (
            <>
              {confirmation.reject}
              {confirmation.confirm}
            </>
          ) : committing ? undefined : (
            subjectButton
          ),
          subjectAction: commitWaits && !committing,
          alert: confirmation.failed ? <WorkflowRefusalAlert error={confirmation.failed} /> : null,
        })}
        {confirmation.dialog}
      </>
    );
  }

  // Every write waits for the attempt's commit: nothing to offer until it ran (it is read again).
  if (end === 'commit' && attemptCommit) {
    const pending = attemptCommit.reason === 'attempt-commit-pending';

    return notice({
      summary: { mark: 'waiting', step: attemptCommit.stepTitle ?? label, result: agentFinished },
      commitRow: pending ? savingRow : saveFailedRow,
      actions: pending ? undefined : subjectButton,
      subjectAction: !pending,
    });
  }

  // (c), (d): the step is done; the workflow took its result.
  if (handoff?.kind !== 'transition') {
    return null;
  }

  const offer = nextStepOffer(projection, sessionId);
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
    const executeManual = () => {
      if (projection.actions.start?.firstStart) {
        (taskId === undefined ? openSpecification : openTask)();

        return;
      }

      workflowCommands.start.mutate({});
    };

    return notice({
      // The step and the result its definition names ("Implementation · Done"), as configured.
      summary: {
        mark: isFailResult(handoff.result) ? 'blocking' : 'done',
        step: handoff.from.title,
        result: handoff.label ?? handoff.transition,
      },
      commitRow: committedRow,
      // The step's name opens its preview; its compact target (Session + Provider/Model) is
      // shown directly, and alternatives live in the trailing contextual menu.
      next: (
        <HandoffNextRow
          icon={productIcons.workflowStep}
          prefix={t('workflowExecution.sessionNotice.next.then')}
          label={title}
          onOpen={() =>
            void (supportsSplit
              ? navigation.openTab(nextStepPreviewStack, root)
              : navigation.open(nextStepPreviewStack, root))
          }
          trailingMenu={
            canRun && canManage ? (
              <ExecutionAlternativesMenu
                specId={specId}
                target={target}
                stepTitle={title}
                viewedSessionId={sessionId}
                hasAgentOption={hasAgent}
                manualDisabled={workflowCommands.start.isPending}
                onSelectAgent={(selection) =>
                  onRun({ ...offer.start, ...(selection ? { session: selection } : {}) })
                }
                onExecuteManual={executeManual}
              />
            ) : undefined
          }
          secondary={
            held === 'attempt-commit-pending' ? (
              <span className="inline-flex items-center gap-2">
                {t('workflowExecution.sessionNotice.next.heldPending')}
                <Spinner size="sm" />
              </span>
            ) : held === 'attempt-commit-failed' ? (
              t('workflowExecution.sessionNotice.next.heldFailed')
            ) : held === 'held-suspension' ? (
              t('workflowExecution.sessionNotice.next.heldSuspension')
            ) : (
              <ExecutionTargetLine specId={specId} target={target} />
            )
          }
        />
      ),
      actions: canRun ? (
        <NextStepStartButtons
          offer={offer}
          onRun={onRun}
          onExecuteManual={executeManual}
          manualBusy={workflowCommands.start.isPending}
        />
      ) : held === 'attempt-commit-failed' ? (
        subjectButton
      ) : undefined,
      subjectAction: !canRun && held === 'attempt-commit-failed',
      alert: workflowCommands.start.isError ? (
        <WorkflowRefusalAlert error={workflowCommands.start.error} />
      ) : undefined,
    });
  }

  // The rest is the attempt's hand-off record in the transcript (`AttemptHandoffEntry`), never
  // where the workflow is now.
  return null;
}
