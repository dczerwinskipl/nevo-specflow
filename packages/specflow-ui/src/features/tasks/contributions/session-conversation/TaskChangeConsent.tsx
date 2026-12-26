import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, InlineNote } from '@nevo/ui';
import type { AgentTaskChange } from '@nevo/specflow-contracts/sessions';
import type { AnswerAgentTaskChangeRequest } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { LoadingPresentation } from '../../../../app/loading/LoadingPresentation';
import { DiffPane } from '../../../git';
import { InteractionCard } from '../../../sessions';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import {
  TASK_DOCUMENT,
  taskChangeFailureKey,
  taskChangePatch,
} from '../../execution/agent/taskChange';

const LINE_HEIGHT = 20;

/**
 * The agent asks to change the text of its own Task: the reason and the difference, for the owner to
 * allow or deny. Nobody else answers it, whatever the work mode. Allowing waits for the difference;
 * one answer is sent at a time, and the card stays busy until what it changed is read again.
 */
export function TaskChangeConsent({
  specId,
  attemptId,
  change,
  canAnswer,
  refreshSession,
}: {
  readonly specId: string;
  readonly attemptId: string;
  readonly change: AgentTaskChange;
  readonly canAnswer: boolean;
  /** Reads the Session's changes and messages again. */
  readonly refreshSession: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const queryClient = useQueryClient();
  const { taskId, proposalId } = change;
  const subject = { specId, taskId };
  const texts = useQuery({
    queryKey: ['workflow', 'task-change', specId, taskId, attemptId, proposalId],
    queryFn: ({ signal }) =>
      workflowExecutionApi.taskChange(subject, { attemptId, proposalId }, signal),
    // A proposed change never changes: another one has its own id.
    staleTime: Infinity,
    retry: false,
  });
  const answer = useMutation({
    // The same answer sent again is replayed, so a lost one is safe to repeat.
    mutationFn: (value: AnswerAgentTaskChangeRequest['answer']) =>
      workflowExecutionApi.answerTaskChange(subject, { attemptId, proposalId, answer: value }),
    // The Session last: the card goes once the rest of the screen no longer says that it waits.
    onSettled: async () => {
      await invalidateAfterTaskChange(queryClient, specId);
      await refreshSession();
    },
  });
  const { data } = texts;
  const patch = useMemo(() => data && taskChangePatch(data.before, data.after), [data]);
  // Nobody allows what they have not seen. While it loads, the button's place is kept, so nothing
  // moves under the pointer.
  const loading = patch === undefined && !texts.isError;
  // Answered: nothing to press, also while the Session still shows the change as open.
  const answered = answer.isPending || answer.isSuccess;

  return (
    <InteractionCard
      footer={
        <>
          {answer.isError ? (
            <InlineNote tone="attention" role="alert">
              {t(taskChangeFailureKey(answer.error))}
            </InlineNote>
          ) : null}
          {canAnswer ? (
            <div className="flex gap-2">
              {patch !== undefined || loading ? (
                <Button
                  className={loading ? 'invisible' : undefined}
                  // Never a disabled primary while an answer is sent.
                  variant={answered ? 'secondary' : 'primary'}
                  disabled={answered || loading}
                  aria-busy={answer.isPending && answer.variables === 'allow'}
                  onClick={() => answer.mutate('allow')}
                >
                  {t('managedSession.allow')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                disabled={answered}
                aria-busy={answer.isPending && answer.variables === 'deny'}
                onClick={() => answer.mutate('deny')}
              >
                {t('managedSession.deny')}
              </Button>
            </div>
          ) : (
            <InlineNote tone="info">{t('workflowExecution.taskChange.whoAnswers')}</InlineNote>
          )}
        </>
      }
    >
      <div className="grid gap-1">
        <p className="text-body-sm">{t('workflowExecution.taskChange.asks')}</p>
        <p className="whitespace-pre-wrap text-body-sm text-content-secondary [overflow-wrap:anywhere]">
          {change.reason}
        </p>
      </div>
      {patch !== undefined ? (
        <DiffPane
          path={TASK_DOCUMENT}
          patch={patch}
          mode="unified"
          wrap
          narrow
          label={t('workflowExecution.taskChange.diff')}
          estimatedHeight={patch.split('\n').length * LINE_HEIGHT}
        />
      ) : texts.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <InlineNote tone="attention" role="alert">
            {t('workflowExecution.taskChange.unread')}
          </InlineNote>
          <Button
            size="sm"
            variant="secondary"
            disabled={texts.isFetching}
            onClick={() => void texts.refetch()}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <LoadingPresentation shape="detail" label={t('workflowExecution.taskChange.loading')} />
      )}
    </InteractionCard>
  );
}
