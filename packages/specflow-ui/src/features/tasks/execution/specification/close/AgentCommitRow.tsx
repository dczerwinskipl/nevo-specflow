import { useTranslation } from 'react-i18next';
import type { UncommittedAttempt } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../../../app/useAppServices';
import { MergeInProgressLine } from '../../../../git';
import { useCheckoutGitState } from '../../../../git/read-model';
import { useSpecificationWorkspace } from '../../../../specs/read-model';
import { commitReason } from '../../agent/AttemptCommitNote';
import { useAgentAttemptCommands } from '../../agent/useAgentAttemptCommands';
import { openTasksText } from '../../presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from '../../refusal';
import { PathList } from './PathList';
import { Row } from '../../../../../shared/dialog-status';

/**
 * Agent work whose commit failed (D15, D16), with Retry commit, the way forward; which step of which
 * Task, why its commit failed and its files are behind the name. The same attempts the CLI lists.
 */
export function AgentCommitRow({
  attempt,
  namesTask,
  onRetried,
  onOpenRepository,
}: {
  readonly attempt: UncommittedAttempt;
  /** Beside other attempts: whose work it is. */
  readonly namesTask: boolean;
  /** The commit was made: the Close is checked again. */
  readonly onRetried: () => void;
  /** Leaves the dialog for the Repository screen, where an unfinished merge ends. */
  readonly onOpenRepository?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const subject =
    attempt.taskId === undefined
      ? { specId: attempt.specId }
      : { specId: attempt.specId, taskId: attempt.taskId };
  const { retryCommit } = useAgentAttemptCommands(subject);
  const { specificationApi } = useAppServices();
  // The Task by its title, as everywhere else; its key while the title is not known.
  const tasks = useSpecificationWorkspace(attempt.specId, specificationApi).data?.taskGroups;
  const taskName =
    attempt.taskId === undefined
      ? undefined
      : (tasks?.flatMap((group) => group.tasks).find((task) => task.id === attempt.taskId)?.title ??
        attempt.taskId);
  const step = t(
    attempt.taskId === undefined
      ? 'workflowExecution.close.agentCommit.stepSpecification'
      : 'workflowExecution.close.agentCommit.stepTask',
    { step: attempt.stepTitle, task: taskName, attempt: attempt.attempt },
  );
  // Git refuses every commit until the merge ends.
  const merging = useCheckoutGitState(attempt.specId).state?.merging !== undefined;
  const refused = retryCommit.isError ? workflowRefusalOf(retryCommit.error) : undefined;

  return (
    <Row
      name={t('workflowExecution.close.uncommitted.files', {
        name: namesTask
          ? t('workflowExecution.close.agentCommit.nameOf', {
              subject: taskName ?? attempt.stepTitle,
            })
          : t('workflowExecution.close.agentCommit.name'),
        count: attempt.count,
      })}
      show={t('workflowExecution.close.showFiles')}
      action={
        merging
          ? undefined
          : {
              label: retryCommit.isPending
                ? t('workflowExecution.attemptCommit.retrying')
                : t('workflowExecution.attemptCommit.retry'),
              busy: retryCommit.isPending,
              onSelect: () =>
                retryCommit.mutate(
                  { step: attempt.step, attempt: attempt.attempt },
                  { onSuccess: onRetried },
                ),
            }
      }
      outcome={
        merging ? (
          <MergeInProgressLine specId={attempt.specId} onOpenRepository={onOpenRepository} />
        ) : refused ? (
          <p role="alert" className="text-body-sm text-content-secondary">
            {t(workflowRefusalKey(refused), { tasks: openTasksText(t, refusedTasks(refused)) })}
          </p>
        ) : null
      }
    >
      <p>{step}</p>
      <p>
        {t('workflowExecution.close.agentCommit.reason', {
          reason: commitReason(t, attempt.code),
          code: attempt.code,
        })}
      </p>
      <PathList paths={attempt.paths} count={attempt.count} />
    </Row>
  );
}
