import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { useAppServices } from '../../../../app/useAppServices';
import type { WorkflowSubjectRef } from '../../execution/api';
import { useAgentTitles } from '../../execution/agent/modelTitles';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { useOpenSession } from '../../execution/agent/useOpenSession';
import { useViewer } from '../../execution/useViewer';
import { changesStack } from '../../../git';
import { attemptChangesIn } from '../../execution/changes/commitChanges';
import { useChangesViewerOffered } from '../../execution/changes/ViewChangesAction';
import { deriveHandoff, type HandoffHistory } from './handoff/deriveHandoff';
import { HandoffRecord } from './handoff/HandoffRecord';
import { HandoffSkeleton } from './handoff/HandoffRows';
import { useShowStep } from './sessionStepState';

/**
 * One attempt of the Session as the record of its hand-off, flat at the end of the Turn that
 * finished it (workflow-execution.md "Continue from the agent's Session"), for the Session's latest
 * attempt and its earlier ones alike: what happened ("Implementation · Done"), the commit it left,
 * and what's next ("Handed off to Review", the agent that ran it). Every part is a fact of the
 * subject's workflow history ({@link deriveHandoff}), never where the workflow is now, so it reads
 * the same however far the workflow moved since.
 */
export function AttemptHandoffEntry({
  context,
  attempt,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly attempt: SessionStepAttempt;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const openSession = useOpenSession();
  const viewer = useViewer();
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const changesOffered = useChangesViewerOffered();
  const { sessionId, specId, collection } = context;
  const titles = useAgentTitles(specId);
  const { taskId } = attempt;
  const openSpecification = useShowStep(specId, undefined, collection);
  const openTask = useShowStep(specId, taskId, collection);
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // The subject's history (shared with the result's commit line): the facts of the record. An
  // archived Specification's workflow is not read.
  const enabled = collection === 'current';
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(subject, signal),
    enabled,
    retry: false,
  });
  // Named with its attempt: the Session's later entries may be of the same step.
  const label = t('workflowExecution.sessionNotice.history.label', {
    step: attempt.stepTitle,
    attempt: attempt.attempt,
  });
  // Its rows in place until the history answered: a record never says less first and more later.
  if (enabled && history.isPending) {
    return <HandoffSkeleton label={label} />;
  }

  const read: HandoffHistory = !enabled
    ? { state: 'archived' }
    : history.data
      ? { state: 'read', history: history.data }
      : { state: 'failed' };
  // View changes: the commit's root tab beside the conversation (the same tab again on a
  // second press); without a split the viewer is pushed over the conversation, Back returns to it.
  const changes =
    changesOffered && history.data
      ? attemptChangesIn(specId, history.data, attempt.stepId, attempt.attempt)
      : undefined;
  const onViewChanges = changes
    ? () => {
        const params = {
          ...changes,
          ...(context.openWorkspaceFile ? { onOpenCurrentVersion: context.openWorkspaceFile } : {}),
        };
        void (supportsSplit
          ? navigation.openTab(changesStack, params)
          : navigation.open(changesStack, params));
      }
    : undefined;
  const model = deriveHandoff(t, {
    attempt,
    sessionId,
    taskId,
    history: read,
    viewer,
    titles,
  });

  return (
    <HandoffRecord
      model={model}
      label={label}
      taskId={taskId}
      onOpenSpecification={openSpecification}
      onOpenTask={openTask}
      onOpenSession={openSession}
      onViewChanges={onViewChanges}
    />
  );
}
