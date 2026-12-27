import type { DocumentAttemptCommit } from '@nevo/specflow-contracts/documents';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import { useAppServices } from '../../../app/useAppServices';
import { CommitUnlessMerging } from '../../git';
import { specificationActionsKey } from '../../tasks/read-model';
import { documentTreeKeys } from '../read-model/queries';
import { productIcons } from '../../../shared/product-icons';

const CODE = <span className="font-mono whitespace-nowrap text-content-primary" />;

/**
 * Why a document an agent attempt's commit still takes cannot be edited, before any edit (the
 * editor is read-only and Save unavailable meanwhile): the agent's work on it is not committed yet,
 * pending (SpecFlow is committing it) or failed (with its code), and Retry commit makes that commit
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
      Promise.all([
        cache.invalidateQueries({ queryKey: documentTreeKeys.tree(specId), exact: true }),
        cache.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
        cache.invalidateQueries({ queryKey: ['workflow', 'history', hold.subject.specId] }),
      ]),
  });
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

  const button = (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon={productIcons.commit}
      onClick={() => retry.mutate()}
      disabled={retry.isPending}
      aria-busy={retry.isPending}
    >
      {retry.isPending
        ? t('workflowExecution.attemptCommit.retrying')
        : setAside
          ? t('workflowExecution.attemptCommit.retrySetAside')
          : discard
            ? t('workflowExecution.attemptCommit.retryDiscard')
            : t('workflowExecution.attemptCommit.retry')}
    </Button>
  );

  return (
    <InlineNote
      tone={failed ? 'attention' : 'info'}
      icon={productIcons.commit}
      role={failed ? 'alert' : 'status'}
      data-document-attempt-commit={failed ? 'failed' : 'pending'}
    >
      {setAside
        ? t('documents.attemptCommit.heldSetAside', { step })
        : discard
          ? t('documents.attemptCommit.heldDiscard', { step })
          : t('documents.attemptCommit.held', { step })}{' '}
      {failed ? (
        <Trans
          i18nKey={
            setAside
              ? 'documents.attemptCommit.failedSetAside'
              : discard
                ? 'documents.attemptCommit.failedDiscard'
                : 'documents.attemptCommit.failed'
          }
          values={{ code: hold.code ?? 'COMMIT_FAILED' }}
          components={{ code: CODE }}
        />
      ) : (
        t(
          setAside
            ? 'documents.attemptCommit.pendingSetAside'
            : discard
              ? 'documents.attemptCommit.pendingDiscard'
              : 'documents.attemptCommit.pending',
        )
      )}
      {retry.isError ? (
        <>
          {' '}
          {t(
            setAside
              ? 'documents.attemptCommit.retryFailedSetAside'
              : discard
                ? 'documents.attemptCommit.retryFailedDiscard'
                : 'documents.attemptCommit.retryFailed',
          )}
        </>
      ) : null}
      <div className="mt-2">
        {setAside || discard ? (
          button
        ) : (
          <CommitUnlessMerging specId={specId}>{button}</CommitUnlessMerging>
        )}
      </div>
    </InlineNote>
  );
}
