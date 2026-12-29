import { Fragment, useState, type ReactNode } from 'react';
import type {
  ActionReason,
  DocumentOperationStatus,
  DocumentTree,
} from '@nevo/specflow-contracts/documents';
import { isHttpClientError } from '@nevo/http-client';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DialogDismiss,
  InlineNote,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  type IconGlyph,
} from '@nevo/ui';
import { isApiError } from '../../../api';
import { message, useMessage } from '../../../i18n/message';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { reasonFragment } from '../catalogue/documentTypePolicy';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { UnlessGitOperation } from '../../git';
import { readAfterOperation, readCheckoutAgain, useAwaitedRead } from '../../git/read-model';
import { specificationActionsKey } from '../../tasks/read-model';
import type { DocumentCommitsApi } from '../api';
import { documentTreeKeys } from '../read-model/queries';
import {
  commitCommands,
  failedCommitsByBatch,
  failedCommitsOf,
  sharedOperations,
  type CommitCommand,
  type CommitCommandId,
  type FailedCommit,
} from './failedCommits';

const CODE = <code className="font-mono whitespace-nowrap text-content-primary" />;

/**
 * The reads of the failed commits, read again whenever the tree changes (its revision is in the key):
 * the operation list (which operations of this Specification failed) and each one's status.
 */
export const documentCommitKeys = {
  operations: (specId: string, treeRevision: string) =>
    ['specifications', specId, 'document-operations', treeRevision] as const,
  status: (specId: string, operationId: string, treeRevision: string) =>
    ['specifications', specId, 'document-operation', operationId, treeRevision] as const,
};

const ICONS: Readonly<Record<CommitCommandId, IconGlyph>> = {
  retry: productIcons.commit,
  resume: 'circle-play',
  adopt: 'circle-check',
  abandon: 'ban',
};

/**
 * The failed document commits of a Specification, above the tree (a failed commit refuses Close):
 * one attention Alert per commit with the documents it covers, why it failed and what to do. Which
 * operations failed is the operation list's (`GET /api/specs/document-operations`, this
 * Specification's `document-change` rows), so an operation the tree marks nothing for (a delete, a
 * rename) is listed too; the tree's counts only say whether to read it. The leading action is the one
 * the state allows (Retry commit, or Resume commit when it needs recovery); the other actions of the
 * state are in its `⋯`, Abandon commit last and red, behind a confirmation that states what
 * abandoning does. What is allowed is the operation status's `actions` (the Engine's rules and the
 * caller's permission), never decided here.
 */
export function FailedDocumentCommits({
  specId,
  tree,
  commitsApi,
}: {
  readonly specId: string;
  readonly tree: Pick<DocumentTree, 'documents' | 'revision' | 'commits'>;
  /** Absent where the Runtime serves no commit routes (the demo): nothing is listed then. */
  readonly commitsApi?: DocumentCommitsApi;
}) {
  const { t } = useTranslation();
  const counted = (tree.commits?.failed ?? 0) > 0;
  const operations = useQuery({
    queryKey: documentCommitKeys.operations(specId, tree.revision),
    queryFn: ({ signal }) => commitsApi!.failedOperations(specId, signal),
    enabled: commitsApi !== undefined && counted,
    retry: false,
  });
  const failed =
    counted && operations.data ? failedCommitsOf(specId, operations.data.items, tree) : [];
  const statuses = useQueries({
    queries: failed.map((commit) => ({
      queryKey: documentCommitKeys.status(specId, commit.operationId, tree.revision),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        commitsApi!.status(specId, commit.operationId, signal),
      enabled: commitsApi !== undefined,
      retry: false,
    })),
  });
  if (commitsApi && counted && operations.isError) {
    return (
      <Alert tone="attention" title={t('documents.commitRecovery.title')}>
        <p>
          {t('documents.commitRecovery.listUnavailable')}{' '}
          <TextAction onClick={() => void operations.refetch()}>
            {t('documents.commitRecovery.readAgain')}
          </TextAction>
        </p>
      </Alert>
    );
  }

  const statusOf = (operationId: string) =>
    statuses[failed.findIndex((commit) => commit.operationId === operationId)];
  const entries = failedCommitsByBatch(
    failed,
    (operationId) => statusOf(operationId)?.data?.batchMembers,
  );
  // The tree counts more than the list names (a list cut at its limit): say so, never hide them.
  const unlisted =
    counted && operations.data
      ? Math.max((tree.commits?.failed ?? 0) - failed.length, operations.data.truncated ? 1 : 0)
      : 0;
  if (entries.length === 0 && unlisted === 0) {
    return null;
  }

  return (
    <>
      {unlisted > 0 ? (
        <Alert tone="attention" title={t('documents.commitRecovery.title')}>
          <p>
            <Trans i18nKey="documents.commitRecovery.unlisted" components={{ code: CODE }} />
          </p>
        </Alert>
      ) : null}
      {entries.map((commit) => {
        const status = statusOf(commit.operationId);

        return (
          <FailedCommitAlert
            key={commit.operationId}
            specId={specId}
            commit={commit}
            {...(commitsApi ? { commitsApi } : {})}
            status={status?.data}
            statusFailed={status?.isError === true}
            onReadAgain={() => void status?.refetch()}
          />
        );
      })}
    </>
  );
}

function FailedCommitAlert({
  specId,
  commit,
  commitsApi,
  status,
  statusFailed,
  onReadAgain,
}: {
  readonly specId: string;
  readonly commit: FailedCommit;
  readonly commitsApi?: DocumentCommitsApi;
  readonly status: DocumentOperationStatus | undefined;
  readonly statusFailed: boolean;
  readonly onReadAgain: () => void;
}) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const [confirming, setConfirming] = useState<CommitCommand | undefined>();
  const { operationId } = commit;
  // One owner operation for every trigger (button, menu item, confirmation); it acts on the
  // operation this Alert was rendered for, which is its key.
  const act = useMutation({
    mutationFn: (command: CommitCommand) => {
      if (!commitsApi) {
        throw new Error('The commit routes are not available.');
      }

      if (command.recoverMode) {
        return commitsApi.recover(specId, operationId, command.recoverMode);
      }

      return command.id === 'abandon'
        ? commitsApi.abandon(specId, operationId)
        : commitsApi.retry(specId, operationId);
    },
    onSuccess: () => setConfirming(undefined),
    onSettled: () =>
      readAfterOperation(cache, specId, () =>
        Promise.all([
          cache.invalidateQueries({ queryKey: documentTreeKeys.tree(specId), exact: true }),
          cache.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
          readCheckoutAgain(cache, specId),
        ]),
      ),
  });
  // This commit was read before the last action ended: another one waits for the read that is on.
  const waiting = useAwaitedRead(specId, documentTreeKeys.tree(specId))?.state === 'reading';
  const text = useMessage();
  const { primary, menu, operatorTakeover } = commitCommands(status);
  // The caller may run none of the actions: the body says who can, not what to press.
  const viewer =
    !primary && menu.length > 0 && menu.every((command) => command.reason === 'not-permitted');
  const unavailableReason = (reason: ActionReason) =>
    reason === 'not-permitted'
      ? t('documents.commitRecovery.notPermitted')
      : text(message('documents.reason.note', { reason: reasonFragment(reason) }));
  const label = (id: CommitCommandId) => t(`documents.commitRecovery.action.${id}`);
  const run = (command: CommitCommand) => {
    if (command.id === 'abandon') {
      act.reset();
      setConfirming(command);

      return;
    }

    act.mutate(command);
  };

  const groups = [
    menu.filter((command) => command.id !== 'abandon'),
    menu.filter((command) => command.id === 'abandon'),
  ].filter((group) => group.length > 0);
  const error =
    act.isError && !confirming ? <ActionError error={act.error} commit={commit} /> : null;

  const lead = primary ? (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon={ICONS[primary.id]}
      disabled={act.isPending || waiting}
      aria-busy={act.isPending ? true : undefined}
      onClick={() => run(primary)}
    >
      {label(primary.id)}
    </Button>
  ) : null;
  const actions =
    commitsApi && (primary || menu.length > 0) ? (
      <>
        {primary?.id === 'retry' ? (
          <UnlessGitOperation specId={specId}>{lead}</UnlessGitOperation>
        ) : (
          lead
        )}
        {menu.length > 0 ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton
                icon="ellipsis"
                size="sm"
                variant="ghost"
                aria-label={t('documents.commitRecovery.more')}
                disabled={act.isPending || waiting}
              />
            </MenuTrigger>
            {/* The shared row menu: icons, a separator between groups, the destructive item last
                and red, an unavailable item's reason on its second line, no heading. */}
            <MenuContent align="end" className="w-auto min-w-48 max-w-72">
              {groups.map((group, index) => (
                <Fragment key={group[0]!.id}>
                  {index > 0 ? <MenuSeparator /> : null}
                  {group.map((command) => (
                    <MenuItem
                      key={command.id}
                      leadingIcon={ICONS[command.id]}
                      {...(command.id === 'abandon' ? { tone: 'danger' as const } : {})}
                      {...(!command.available && command.reason
                        ? { description: unavailableReason(command.reason) }
                        : {})}
                      disabled={!command.available}
                      onSelect={() => run(command)}
                    >
                      {label(command.id)}
                    </MenuItem>
                  ))}
                </Fragment>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </>
    ) : null;

  return (
    <Alert
      tone="attention"
      title={t(
        operatorTakeover
          ? 'documents.commitRecovery.titleInterrupted'
          : commit.recoveryRequired
            ? 'documents.commitRecovery.titleRecovery'
            : 'documents.commitRecovery.title',
      )}
      actions={actions}
      data-failed-document-commit={operationId}
    >
      <CommitDocuments commit={commit} />
      <p className="mt-2">
        {operatorTakeover ? (
          <Trans i18nKey="documents.commitRecovery.nextInterrupted" components={{ code: CODE }} />
        ) : null}
        {!operatorTakeover && !commit.recoveryRequired && commit.reason ? (
          <>
            <Trans
              i18nKey="documents.commitRecovery.cause"
              values={{ reason: commit.reason }}
              components={{ code: CODE }}
            />{' '}
          </>
        ) : null}
        {operatorTakeover
          ? null
          : t(
              viewer
                ? 'documents.commitRecovery.nextViewer'
                : commit.recoveryRequired
                  ? 'documents.commitRecovery.nextRecovery'
                  : 'documents.commitRecovery.next',
            )}
      </p>
      {statusFailed ? (
        <p className="mt-2">
          {t('documents.commitRecovery.statusUnavailable')}{' '}
          <TextAction onClick={onReadAgain}>{t('documents.commitRecovery.readAgain')}</TextAction>
        </p>
      ) : null}
      {error ? <div className="mt-2">{error}</div> : null}
      <AbandonCommitDialog
        open={confirming !== undefined}
        commit={commit}
        shared={sharedOperations(status)}
        busy={act.isPending}
        waiting={waiting}
        error={act.isError ? <ActionError error={act.error} commit={commit} /> : null}
        onCancel={() => {
          act.reset();
          setConfirming(undefined);
        }}
        onConfirm={() => confirming && act.mutate(confirming)}
      />
    </Alert>
  );
}

/** The documents the commit covers, or that the tree no longer shows them (a delete, a rename). */
function CommitDocuments({ commit }: { readonly commit: FailedCommit }) {
  const { t } = useTranslation();
  if (commit.documents.length === 0) {
    return <p>{t('documents.commitRecovery.leadUnlisted')}</p>;
  }

  return (
    <>
      <p>{t('documents.commitRecovery.lead', { count: commit.documents.length })}</p>
      <ul className="mt-1 grid list-disc gap-1 pl-4">
        {commit.documents.map((document) => (
          <li key={document.id} className="break-words">
            {document.path}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The destructive confirmation of Abandon commit: before the owner confirms, what the Engine does
 * (ADR 0016 decision 15): the files stay as they are, every operation of the commit ends
 * uncommitted with it, and Close is refused until a commit holds them.
 */
function AbandonCommitDialog({
  open,
  commit,
  shared,
  busy,
  waiting,
  error,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly commit: FailedCommit;
  readonly shared: number;
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly error: ReactNode;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('documents.commitRecovery.abandon.title')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid gap-2">
              <p>{t('documents.commitRecovery.abandon.files')}</p>
              {commit.documents.length > 0 ? (
                <ul className="grid list-disc gap-1 pl-4 text-content-primary">
                  {commit.documents.map((document) => (
                    <li key={document.id} className="break-words">
                      {document.path}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t('documents.commitRecovery.leadUnlisted')}</p>
              )}
              {shared > 0 ? (
                <p>{t('documents.commitRecovery.abandon.shared', { count: shared })}</p>
              ) : null}
              <p>{t('documents.commitRecovery.abandon.close')}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <DialogDismiss disabled={busy}>{t('common.cancel')}</DialogDismiss>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy || waiting}
            aria-busy={busy ? true : undefined}
            onClick={onConfirm}
          >
            {t('documents.commitRecovery.abandon.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Why an action did not run, by its stable code; the server text is never shown. */
function ActionError({
  error,
  commit,
}: {
  readonly error: unknown;
  readonly commit: FailedCommit;
}) {
  const { t } = useTranslation();
  const code = apiErrorCode(error);
  const cause = errorCause(error);
  // DOCUMENT_RECOVERY_REQUIRED is the repository that does not show the commit (`recovery-unresolved`)
  // or a record SpecFlow cannot use (`journal-corrupt`, ...): only the first is resolved here.
  if (code === 'DOCUMENT_RECOVERY_REQUIRED' && cause !== 'recovery-unresolved') {
    return (
      <InlineNote role="alert" tone="danger">
        <Trans
          i18nKey="documents.commitRecovery.error.record"
          values={{ cause: cause ?? code, operationId: commit.operationId }}
          components={{ code: CODE }}
        />
      </InlineNote>
    );
  }

  const known = {
    DOCUMENT_RECOVERY_REQUIRED: 'unresolved',
    DOCUMENT_OPERATION_STATE_INVALID: 'moved',
    DOCUMENT_OPERATION_NOT_FOUND: 'moved',
    forbidden: 'forbidden',
    SPEC_BUSY: 'busy',
  } as const;
  const kind = code !== undefined && code in known ? known[code as keyof typeof known] : undefined;

  return (
    <InlineNote role="alert" tone="danger">
      {kind ? (
        t(`documents.commitRecovery.error.${kind}`)
      ) : (
        <Trans
          i18nKey="documents.commitRecovery.error.generic"
          values={{ code: code ?? 'NETWORK', operationId: commit.operationId }}
          components={{ code: CODE }}
        />
      )}
    </InlineNote>
  );
}

/** `details.cause` of a refused request, when the body carries one. */
function errorCause(error: unknown): string | undefined {
  const source = isApiError(error) ? error.cause : error;
  if (!isHttpClientError(source) || typeof source.data !== 'object' || source.data === null) {
    return undefined;
  }

  const details = (source.data as { details?: { cause?: unknown } }).details;

  return typeof details?.cause === 'string' ? details.cause : undefined;
}
