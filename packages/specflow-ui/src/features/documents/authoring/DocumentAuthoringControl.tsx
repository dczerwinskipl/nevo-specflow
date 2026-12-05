import { useContext, useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Button,
  InlineNote,
  hitAreaClassName,
  Menu,
  MenuContent,
  MenuNote,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { DocumentAuthoringContext } from './useDocumentAuthoring';
import { useDocumentsApi } from '../useDocumentsApi';
import { documentTreeKeys } from '../read-model/queries';
import { isTaskDocumentScope } from '../api';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { reasonFragment } from '../catalogue/documentTypePolicy';
import { useMessage } from '../../../i18n/message';
import type { DocumentEditorSession } from '../editor/DocumentEditorProvider';

export function DocumentAuthoringControl({
  session,
}: {
  session: Pick<DocumentEditorSession, 'specId' | 'document' | 'saving' | 'dirty'>;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const message = useMessage();
  const operation = useContext(DocumentAuthoringContext);
  const { api } = useDocumentsApi();
  const tree = useQuery({
    enabled: operation !== null && !isTaskDocumentScope(session.specId),
    queryKey: documentTreeKeys.tree(session.specId),
    queryFn: ({ signal }) => api.documentTree(session.specId, signal),
  });
  if (
    operation === null ||
    isTaskDocumentScope(session.specId) ||
    session.document.kind !== 'text' ||
    session.document.classification !== 'registered'
  ) {
    return null;
  }

  const document = tree.data?.documents.find((entry) => entry.id === session.document.id);
  const authoring = document?.authoring;
  const action = document?.actions.authoring;
  const label = tree.isError
    ? t('documents.authoring.unavailable')
    : tree.isPending
      ? t('common.loading')
      : authoring?.state === 'draft'
        ? t('documents.authoring.draft')
        : authoring?.state === 'ready'
          ? t('documents.authoring.ready')
          : t('documents.authoring.unspecified');
  const owned = operation?.documentId === session.document.id;
  const error = owned ? operation?.error : undefined;
  const reason = action?.reason
    ? message(reasonFragment(action.reason))
    : t('documents.authoring.unavailable');
  const available =
    !!authoring &&
    !!operation &&
    action?.available === true &&
    !session.saving &&
    !operation.locked;

  return (
    <div className="min-w-0" aria-live="polite">
      <Menu>
        <MenuTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            className={`${hitAreaClassName} focus-visible:bg-surface-hover focus-visible:text-content-primary data-[state=open]:bg-surface-hover data-[state=open]:text-content-primary`}
            leadingIcon={
              !tree.isError && authoring?.state === 'draft' ? productIcons.documentDraft : undefined
            }
            trailingIcon="chevron-down"
            disabled={!available}
            aria-label={t('documents.authoring.accessible', { state: label })}
            title={action?.available === false ? reason : undefined}
          >
            {label}
          </Button>
        </MenuTrigger>
        <MenuContent
          align="start"
          className={session.dirty ? 'w-44' : 'w-24'}
          aria-describedby={session.dirty ? noteId : undefined}
        >
          {session.dirty && (
            <MenuNote id={noteId}>{t('documents.authoring.unsavedWarning')}</MenuNote>
          )}
          <MenuRadioGroup
            value={authoring?.state ?? ''}
            onValueChange={(state) => {
              if (
                !available ||
                !authoring ||
                !operation ||
                state === authoring.state ||
                (state !== 'draft' && state !== 'ready')
              ) {
                return;
              }

              void operation.run({
                action: 'authoring',
                kind: 'document',
                documentId: session.document.id,
                state,
                expectedRevision: session.document.revision,
                expectedAuthoringRevision: authoring.revision,
              });
            }}
          >
            <MenuRadioItem value="draft">{t('documents.authoring.draft')}</MenuRadioItem>
            <MenuRadioItem value="ready">{t('documents.authoring.ready')}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      {owned && operation?.running && <InlineNote>{t('documents.authoring.changing')}</InlineNote>}
      {!owned && operation?.request && (
        <InlineNote>
          {t('documents.authoring.pendingElsewhere')}{' '}
          <Button size="sm" variant="ghost" onClick={operation.openPending}>
            {t('documents.authoring.returnToOperation')}
          </Button>
        </InlineNote>
      )}
      {error !== undefined && (
        <div role="alert" className="text-body-sm text-content-secondary">
          {apiErrorCode(error) === 'forbidden'
            ? t('documents.authoring.permission')
            : operation?.request
              ? t('documents.authoring.unknown')
              : apiErrorCode(error) === 'DOCUMENT_REVISION_CONFLICT'
                ? t('documents.authoring.conflict')
                : t('documents.authoring.refused')}
          {operation?.request && (
            <Button
              size="sm"
              variant="secondary"
              disabled={operation.running}
              onClick={() => void operation.resume()}
            >
              {t('documents.authoring.reconcile')}
            </Button>
          )}
        </div>
      )}
      {action?.available === false && <InlineNote>{reason}</InlineNote>}
      {tree.isError && (
        <InlineNote>
          {t('documents.authoring.unavailable')}{' '}
          <Button size="sm" variant="ghost" onClick={() => void tree.refetch()}>
            {t('common.retry')}
          </Button>
        </InlineNote>
      )}
    </div>
  );
}
