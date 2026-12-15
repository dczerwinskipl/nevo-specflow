import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { CommitInfo } from '@nevo/specflow-contracts/documents';
import type { CommitResult, PostAction } from './commitResult';

type FailedPostAction = Extract<PostAction, { status: 'failed' }>;
type HeldPostAction = Extract<PostAction, { status: 'completed' }> & {
  readonly held: NonNullable<Extract<PostAction, { status: 'completed' }>['held']>;
};

/** Reasons a commit does not apply at all: nothing to say about it. */
const NOT_APPLICABLE = new Set(['git-disabled', 'auto-commit-on']);

/**
 * What a workflow change's commit left to say, told apart from the change itself (which succeeded):
 * the commit failed, held some files back (edited outside SpecFlow, shared files with other changes,
 * earlier changes it cannot be separated from), or was not made (`no-operation`; a Retry commit with
 * nothing left to commit). Each note points to Repository → Commit for the rest. Nothing for a
 * commit that took everything. An owner write that is a document operation also reports that
 * operation's own commit (`operationCommit`): only `failed` is told, with the CLI retry of that
 * operation (the UI has none; a flush does not retry a failed batch and Close refuses while it
 * stays failed); `pending` is the Engine's queue settling in the background, as after a document's
 * Save.
 */
export function CommitResultNote(
  props:
    | { readonly result: CommitResult }
    /** Another owner write that reports its commit (a note change): its own "done" sentence. */
    | {
        readonly postActions: readonly PostAction[];
        readonly done: string;
        /** The write's document operation and its commit state, when it reports one. */
        readonly operationCommit?: { readonly operationId: string; readonly commit: CommitInfo };
      },
) {
  const { t } = useTranslation();
  const { postActions, done, kind, operationCommit } =
    'result' in props
      ? {
          postActions: props.result.postActions,
          done: t(`workflowExecution.now.postActionDone.${props.result.action}`),
          kind: props.result.action,
          operationCommit: undefined,
        }
      : {
          postActions: props.postActions,
          done: props.done,
          kind: undefined,
          operationCommit: props.operationCommit,
        };
  const failed = postActions.filter(
    (action): action is FailedPostAction => action.status === 'failed',
  );
  const held = postActions.filter(
    (action): action is HeldPostAction =>
      action.status === 'completed' && action.held !== undefined,
  );
  const noOperation = postActions.some(
    (action) =>
      action.action === 'commit-execution-state' &&
      action.status === 'skipped' &&
      action.reason === 'no-operation',
  );
  // A Retry commit that made no commit says so (its result shows no commit and nothing held).
  const nothingCommitted =
    kind === 'retry' &&
    failed.length === 0 &&
    held.length === 0 &&
    !noOperation &&
    !postActions.some(
      (action) =>
        (action.status === 'completed' && action.commit?.sha !== undefined) ||
        (action.status === 'skipped' && NOT_APPLICABLE.has(action.reason)),
    );

  return (
    <>
      {operationCommit?.commit.state === 'failed' ? (
        <InlineNote tone="attention" data-operation-commit="failed">
          {/* A commit that needs recovery cannot be retried; the operator recovers it (CLI). */}
          {t(
            operationCommit.commit.recoveryRequired === true
              ? 'workflowExecution.now.operationCommitRecovery'
              : 'workflowExecution.now.operationCommitFailed',
            {
              done,
              reason: operationCommit.commit.reason ?? 'commit-failed',
              operationId: operationCommit.operationId,
            },
          )}
        </InlineNote>
      ) : null}
      {failed.map((action) => (
        <InlineNote key={`failed-${action.action}`} tone="attention">
          {action.code === 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED'
            ? t('workflowExecution.now.postActionAttemptCommit')
            : t('workflowExecution.now.postActionFailed', { done, code: action.code })}
        </InlineNote>
      ))}
      {held.map((action) => (
        <Fragment key={`held-${action.action}`}>
          {action.held.inseparable && action.held.inseparable.length > 0 ? (
            <InlineNote tone="attention">
              {t('workflowExecution.now.postActionInseparable', {
                done,
                paths: action.held.inseparable.join(', '),
              })}
            </InlineNote>
          ) : null}
          {action.held.edited.length > 0 ? (
            <InlineNote tone="attention">
              {t('workflowExecution.now.postActionHeld', {
                done,
                edited: action.held.edited.join(', '),
              })}
            </InlineNote>
          ) : null}
          {action.held.shared && action.held.shared.length > 0 ? (
            <InlineNote tone="attention">
              {t('workflowExecution.now.postActionHeldShared', {
                done,
                paths: action.held.shared.join(', '),
              })}
            </InlineNote>
          ) : null}
        </Fragment>
      ))}
      {noOperation ? (
        <InlineNote tone="attention" role="status">
          {t('workflowExecution.now.postActionNoOperation', { done })}
        </InlineNote>
      ) : null}
      {nothingCommitted ? (
        <InlineNote tone="info" role="status">
          {t('workflowExecution.now.postActionNothingCommitted', { done })}
        </InlineNote>
      ) : null}
    </>
  );
}
