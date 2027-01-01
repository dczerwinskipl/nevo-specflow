import { DocumentAuthoringRecovery } from '../authoring/DocumentAuthoringRecovery';
import { DocumentTypeRecovery } from '../type/DocumentTypeRecovery';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  AppContent,
  Button,
  InlineNote,
  Separator,
  cn,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import {
  TreePane,
  treePaneBlockClassName,
  treePaneContentClassName,
  treePaneTextClassName,
} from '../../../shared/document-tree';
import {
  ApplicationSessionBack,
  useApplicationCollection,
} from '../../../app/navigation/ApplicationLocation';
import { useDocumentsApi } from '../useDocumentsApi';
import { useMessage } from '../../../i18n/message';
import {
  isLastingCause,
  unreadableCauseOf,
  unreadableCopy,
} from '../../../shared/unreadable/unreadable';
import { SessionRecoveryNotice, useSessionReturn } from '../../sessions';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSpecificationActions } from '../../tasks/read-model';
import {
  archetypeTitle,
  closeRefusingIssues,
  readOnlyLine,
  specificationReadOnlyReason,
  typeTitle,
  unmetRequirements,
} from '../catalogue/documentTypePolicy';
import { useDocumentCatalogue } from '../catalogue/useDocumentCatalogue';
import { useDirtyDocuments, useDocumentDraftStore } from '../editor/DocumentDraftProvider';
import { useDocumentEditor } from '../editor/DocumentEditorProvider';
import { useIsRefusedByClose } from '../editor/useIsRefusedByClose';
import { DocumentsExplorer } from '../explorer/DocumentsExplorer';
import type { DocumentTreeController } from '../explorer/documentRootActions';
import { documentRelations } from '../workflow/documentState';
import { documentTreeKeys } from '../read-model/queries';
import { CloseIssues } from './CloseIssues';
import { FailedDocumentCommits } from '../commits/FailedDocumentCommits';
import { createDiscardConsent } from './discardConsent';
import { ExpectedDocuments } from './ExpectedDocuments';
import type { DocumentTreeOperations } from './useDocumentTreeOperations';

/** The Primary pane: the document tree with its loading and error states. */
export function DocumentsTreePanel({
  specId,
  documentId,
  controllerRef,
  headingRef,
  operations,
  requestRef,
  takeDiscardedRef,
  onSelect,
}: {
  specId: string;
  /** The open document, shown as selected. */
  documentId?: string;
  controllerRef: RefObject<DocumentTreeController | null>;
  headingRef: RefObject<HTMLHeadingElement | null>;
  operations: DocumentTreeOperations;
  /** Asks to leave unsaved edits before a tree operation; resolves false to cancel it. */
  requestRef: RefObject<(() => Promise<boolean>) | null>;
  /** Takes over the drafts the user agreed to discard (removed only once the operation succeeded). */
  takeDiscardedRef?: RefObject<(() => string[]) | null>;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const { api: documentsApi } = useDocumentsApi();
  const cache = useQueryClient();
  const tree = useQuery({
    queryKey: documentTreeKeys.tree(specId),
    queryFn: ({ signal }) => documentsApi.documentTree(specId, signal),
  });
  const sessionReturn = useSessionReturn(specId);
  const collection = useApplicationCollection();
  const { supportsSplit } = useWorkspaceCapabilities();
  const catalogue = useDocumentCatalogue();
  const dirtyIds = useDirtyDocuments(specId);
  const specification = useSpecificationWorkspace(specId);
  const specificationCause = unreadableCauseOf(specification.error);
  // The read of the Specification says why its documents cannot be read either.
  const checkoutCopy = isLastingCause(specificationCause)
    ? unreadableCopy(specificationCause)
    : undefined;
  // How the workflow uses each document now (the shared document state label of every row).
  const workflow = useSpecificationActions(specId);
  const data = tree.data;
  const drafts = useDocumentDraftStore();
  // The drafts the user agreed to discard go only once the action is confirmed (see the helper).
  const [consent] = useState(() => createDiscardConsent((id) => drafts.remove(specId, id)));
  // Beside the tree the open document says it.
  const isReadOnlySaid = useIsRefusedByClose(useDocumentEditor()) && supportsSplit;
  // What needs the reader first, and only that: Close refusals, why nothing can be changed, and
  // the types the archetype expects that are missing.
  const issues = data ? closeRefusingIssues(data) : [];
  const readOnly = data && !isReadOnlySaid ? specificationReadOnlyReason(data) : undefined;
  const unmet = data ? unmetRequirements(data) : [];
  // A failed document commit refuses Close too: it is resolved here (#356). The tree only counts
  // them; which ones they are is read from the operation list.
  const failedCommits = (data?.commits?.failed ?? 0) > 0;
  const attention = issues.length > 0 || failedCommits || unmet.length > 0;

  const preamble =
    (sessionReturn && !supportsSplit) || (data && (attention || readOnly !== undefined)) ? (
      <div className={treePaneContentClassName}>
        {/* Stacked: the tree is the first view, so the way back to the Session sits above it (an open
            document shows its own link; on a split layout the document area carries it). */}
        {sessionReturn && !supportsSplit && (
          <div className={treePaneBlockClassName}>
            <ApplicationSessionBack
              specId={specId}
              sessionId={sessionReturn}
              collection={collection}
            />
          </div>
        )}
        {data && (attention || readOnly !== undefined) && (
          // Inside the tree's scroll area: it scrolls away with the tree and costs nothing when empty.
          <div className={cn('grid gap-4', treePaneBlockClassName)}>
            <CloseIssues issues={issues} />
            <FailedDocumentCommits
              specId={specId}
              tree={data}
              {...(documentsApi.commits ? { commitsApi: documentsApi.commits } : {})}
            />
            {readOnly && (
              <InlineNote className="px-2">{text(readOnlyLine(readOnly, 'tree'))}</InlineNote>
            )}
            <ExpectedDocuments
              requirements={unmet}
              archetype={archetypeTitle(data, catalogue.data)}
              typeTitle={(typeId) => typeTitle(catalogue.data, typeId)}
              canAdd={data.capabilities.createFile.available}
              onAdd={(typeId) => controllerRef.current?.newDocument(typeId)}
            />
            {attention && <Separator />}
          </div>
        )}
      </div>
    ) : null;

  return (
    <AppContent className="h-full w-full">
      {/* The location header is a breadcrumb trail; the page still needs its level-1 heading. */}
      <h1 ref={headingRef} tabIndex={-1} className="sr-only">
        {t('specification.viewDocuments')}
      </h1>
      <SessionRecoveryNotice specId={specId} />
      <DocumentTypeRecovery />
      <DocumentAuthoringRecovery />
      {tree.isPending || !tree.data ? (
        <TreePane>
          {preamble}
          {tree.isPending ? (
            <p role="status" className={treePaneTextClassName}>
              {t('documents.loadingDocuments')}
            </p>
          ) : (
            <div className={treePaneBlockClassName}>
              <Alert tone="attention" title={t(checkoutCopy?.title ?? 'documents.loadFailed')}>
                {checkoutCopy ? <p className="mb-3">{t(checkoutCopy.description)}</p> : null}
                <Button onClick={() => void tree.refetch()}>{t('common.retry')}</Button>
              </Alert>
            </div>
          )}
        </TreePane>
      ) : (
        <DocumentsExplorer
          preamble={preamble}
          tree={tree.data}
          catalogue={{
            data: catalogue.data,
            isPending: catalogue.isPending,
            retry: () => void catalogue.refetch(),
          }}
          specificationTitle={specification.data?.title ?? specId}
          // While the projection loads the rows show their content state only (same height).
          relations={documentRelations(workflow.data?.documentRelations, {
            kind: 'specification',
            specId,
          })}
          relationsUnavailable={workflow.isError}
          onRefresh={operations.refresh}
          dirtyIds={dirtyIds}
          controllerRef={controllerRef}
          active={documentId}
          onSelect={onSelect}
          onAdd={(documents, folders) => consent.after(() => operations.add(documents, folders))}
          onOperate={(operation) =>
            // Before the drafts follow a changed id: the agreed discard is about the old one.
            operations.operate(operation, { onConfirmed: consent.confirm })
          }
          beforeAction={async (options) => {
            consent.begin([]);
            // Create, classify and registration removal keep the drafts of open documents.
            if (!options?.keepDrafts) {
              if (requestRef.current && !(await requestRef.current())) {
                return false;
              }

              consent.begin(takeDiscardedRef?.current?.() ?? []);
            }

            const snapshot = await documentsApi.documentTree(specId);
            cache.setQueryData(documentTreeKeys.tree(specId), snapshot);

            return snapshot;
          }}
          onBusyChange={operations.setBusy}
        />
      )}
    </AppContent>
  );
}
