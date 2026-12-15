import { Fragment, useState, type ReactNode } from 'react';
import type { DocumentOperationStatus, DocumentTree } from '@nevo/specflow-contracts/documents';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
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
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  type IconGlyph,
} from '@nevo/ui';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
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

/** The status of one operation, read again whenever the tree changes (its revision is in the key). */
export const documentCommitKeys = {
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
 * one attention Alert per commit with the documents it covers, why it failed and what to do. The
 * leading action is the one the state allows (Retry commit, or Resume commit when it needs
 * recovery); the other actions of the state are in its `⋯`, Abandon commit last and red, behind a
 * confirmation that states what abandoning does. What is allowed is the operation status's
 * `actions` (the Engine's rules and the caller's permission), never decided here.
 */
export function FailedDocumentCommits({
  specId,
  tree,
  commitsApi,
}: {
  readonly specId: string;
  readonly tree: Pick<DocumentTree, 'documents' | 'revision'>;
  /** Absent where the Runtime serves no commit routes (the demo); the Alerts then have no actions. */
  readonly commitsApi?: DocumentCommitsApi;
}) {
  const failed = failedCommitsOf(tree);
  const statuses = useQueries({
    queries: failed.map((commit) => ({
      queryKey: documentCommitKeys.status(specId, commit.operationId, tree.revision),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        commitsApi!.status(specId, commit.operationId, signal),
      enabled: commitsApi !== undefined,
      retry: false,
    })),
  });
  const statusOf = (operationId: string) =>
    statuses[failed.findIndex((commit) => commit.operationId === operationId)];
  const entries = failedCommitsByBatch(
    failed,
    (operationId) => statusOf(operationId)?.data?.batchMembers,
  );
  if (entries.length === 0) {
    return null;
  }

  return (
    <>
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
      Promise.all([
        cache.invalidateQueries({ queryKey: documentTreeKeys.tree(specId), exact: true }),
        cache.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
      ]),
  });
  const { primary, menu } = commitCommands(status);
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

  const actions =
    commitsApi && (primary || menu.length > 0) ? (
      <>
        {primary ? (
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={ICONS[primary.id]}
            disabled={act.isPending}
            aria-busy={act.isPending ? true : undefined}
            onClick={() => run(primary)}
          >
            {label(primary.id)}
          </Button>
        ) : null}
        {menu.length > 0 ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton
                icon="ellipsis"
                size="sm"
                variant="ghost"
                aria-label={t('documents.commitRecovery.more')}
                disabled={act.isPending}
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
                      {...(!command.available && command.reason === 'not-permitted'
                        ? { description: t('documents.commitRecovery.notPermitted') }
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
        commit.recoveryRequired
          ? 'documents.commitRecovery.titleRecovery'
          : 'documents.commitRecovery.title',
      )}
      actions={actions}
      data-failed-document-commit={operationId}
    >
      <p>{t('documents.commitRecovery.lead', { count: commit.documents.length })}</p>
      <ul className="mt-1 grid list-disc gap-1 pl-4">
        {commit.documents.map((document) => (
          <li key={document.id} className="break-words">
            {document.path}
          </li>
        ))}
      </ul>
      <p className="mt-2">
        {!commit.recoveryRequired && commit.reason ? (
          <>
            <Trans
              i18nKey="documents.commitRecovery.cause"
              values={{ reason: commit.reason }}
              components={{ code: CODE }}
            />{' '}
          </>
        ) : null}
        {t(
          commit.recoveryRequired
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
      {error}
      <AbandonCommitDialog
        open={confirming !== undefined}
        commit={commit}
        shared={sharedOperations(status)}
        busy={act.isPending}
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
  error,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly commit: FailedCommit;
  readonly shared: number;
  readonly busy: boolean;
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
              <ul className="grid list-disc gap-1 pl-4 text-content-primary">
                {commit.documents.map((document) => (
                  <li key={document.id} className="break-words">
                    {document.path}
                  </li>
                ))}
              </ul>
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
            <Button variant="secondary" disabled={busy}>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy}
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
  const known = {
    DOCUMENT_RECOVERY_REQUIRED: 'unresolved',
    DOCUMENT_OPERATION_STATE_INVALID: 'moved',
    DOCUMENT_OPERATION_NOT_FOUND: 'moved',
    forbidden: 'forbidden',
    SPEC_BUSY: 'busy',
  } as const;
  const kind = code !== undefined && code in known ? known[code as keyof typeof known] : undefined;

  return (
    <p role="alert" className="mt-2 text-body-sm text-content-error">
      {kind ? (
        t(`documents.commitRecovery.error.${kind}`)
      ) : (
        <Trans
          i18nKey="documents.commitRecovery.error.generic"
          values={{ code: code ?? 'NETWORK', operationId: commit.operationId }}
          components={{ code: CODE }}
        />
      )}
    </p>
  );
}
