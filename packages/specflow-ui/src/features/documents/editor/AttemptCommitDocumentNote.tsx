import type { DocumentAttemptCommit } from '@nevo/specflow-contracts/documents';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import { useAppServices } from '../../../app/useAppServices';
import { FailedAttemptCommit, PendingAttemptCommit, RetryAttemptCommit } from '../../git';
import { readAfterOperation, readCheckoutAgain, useAwaitedRead } from '../../git/read-model';
import { specificationActionsKey } from '../../tasks/read-model';
import { readOnlyLine } from '../catalogue/documentTypePolicy';
import { documentTreeKeys } from '../read-model/queries';
import { useMessage } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';

const CODE = <span className="font-mono whitespace-nowrap text-content-primary" />;

/**
 * Why a document an agent attempt's commit still takes cannot be edited, before any edit (the
 * editor is read-only and Save unavailable meanwhile): the agent's work on it is not committed yet,
 * pending or failed, in the words of the workflow's notice of that attempt, and Retry commit makes that commit
 * again (Retry set aside or Retry discard, when what waits is a set-aside's or discard's snapshot, ADR 0037) (`POST .../workflow/attempt-commit/retry` of the attempt). The same action as the workflow's
 * notice of that attempt; after it the tree and the workflow are read again.
 */
export function AttemptCommitDocumentNote({
  specId,
  hold,
}: {
  readonly specId: string;
  readonly hold: DocumentAttemptCommit;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const { workflowExecutionApi } = useAppServices();
  const cache = useQueryClient();
  const subject = {
    specId: hold.subject.specId,
    ...(hold.subject.taskId !== undefined ? { taskId: hold.subject.taskId } : {}),
  };
  const retry = useMutation({
    mutationFn: () =>
      workflowExecutionApi.retryAttemptCommit(subject, { step: hold.step, attempt: hold.attempt }),
    onSettled: () =>
      readAfterOperation(cache, specId, () =>
        Promise.all([
          cache.invalidateQueries({ queryKey: documentTreeKeys.tree(specId), exact: true }),
          cache.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
          cache.invalidateQueries({ queryKey: ['workflow', 'history', hold.subject.specId] }),
          readCheckoutAgain(cache, specId),
        ]),
      ),
  });
  const waiting = useAwaitedRead(specId, documentTreeKeys.tree(specId))?.state === 'reading';
  const step = hold.stepTitle || hold.step;
  const failed = hold.reason === 'attempt-commit-failed';
  // A set-aside's or discard's snapshot is what waits (ADR 0037): Retry set aside or Retry
  // discard, never "commit".
  const setAside = hold.action === 'work-set-aside';
  const discard = hold.action === 'work-discard';
  // A suspension held for the owner (#328): its Confirm or Reject in the step decides, no retry.
  if (hold.reason === 'held-suspension') {
    return (
      <InlineNote
        tone="attention"
        icon={productIcons.commit}
        role="status"
        data-document-attempt-commit="held-suspension"
      >
        {t('documents.attemptCommit.heldSuspension', { step })}
      </InlineNote>
    );
  }

  const retrying = {
    specId,
    retrying: retry.isPending,
    waiting,
    onRetry: () => retry.mutate(),
  };
  const note = {
    tone: failed ? 'attention' : 'info',
    icon: productIcons.commit,
    role: failed ? 'alert' : 'status',
    'data-document-attempt-commit': failed ? 'failed' : 'pending',
  } as const;

  if (!setAside && !discard) {
    return (
      <InlineNote {...note}>
        <div className="grid gap-2">
          <span>{text(readOnlyLine('attempt-commit', 'document'))}</span>
          {failed ? (
            <FailedAttemptCommit specId={specId} step={step} code={hold.code ?? 'COMMIT_FAILED'}>
              {t('workflowExecution.attemptCommit.fixCause')}
            </FailedAttemptCommit>
          ) : (
            <div>
              <PendingAttemptCommit
                {...retrying}
                step={step}
                stalled={t('workflowExecution.attemptCommit.stalledWorkflow')}
              />
            </div>
          )}
          {retry.isError ? <span>{t('documents.attemptCommit.retryFailed')}</span> : null}
        </div>
        {failed ? (
          <div className="mt-3">
            <RetryAttemptCommit {...retrying} />
          </div>
        ) : null}
      </InlineNote>
    );
  }

  return (
    <InlineNote {...note}>
      {setAside
        ? t('documents.attemptCommit.heldSetAside', { step })
        : t('documents.attemptCommit.heldDiscard', { step })}{' '}
      {failed ? (
        <Trans
          i18nKey={
            setAside
              ? 'documents.attemptCommit.failedSetAside'
              : 'documents.attemptCommit.failedDiscard'
          }
          values={{ code: hold.code ?? 'COMMIT_FAILED' }}
          components={{ code: CODE }}
        />
      ) : setAside ? (
        t('documents.attemptCommit.pendingSetAside')
      ) : (
        t('documents.attemptCommit.pendingDiscard')
      )}
      {retry.isError ? (
        <>
          {' '}
          {setAside
            ? t('documents.attemptCommit.retryFailedSetAside')
            : t('documents.attemptCommit.retryFailedDiscard')}
        </>
      ) : null}
      <div className="mt-2">
        <RetryAttemptCommit {...retrying} secure={setAside ? 'set-aside' : 'discard'} />
      </div>
    </InlineNote>
  );
}
