import { useEffect, useRef, useState } from 'react';
import { DocumentAuthoringContext, useDocumentAuthoring } from '../authoring/useDocumentAuthoring';
import { DocumentTypeContext, useDocumentRetype } from '../type/useDocumentRetype';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import {
  AppWorkspace,
  AppWorkspaceProvider,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  WorkspaceHeader,
  getItemTabId,
  getItemTabPanelId,
  useWorkspaceCapabilities,
  useSecondaryNavigation,
} from '@nevo/ui';
import {
  ApplicationSessionBack,
  applicationLocationHeader,
  useApplicationCollection,
} from '../../../app/navigation/ApplicationLocation';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import {
  backByHistory,
  backParentTitleKey,
  documentBackParent,
  specificationParentTarget,
} from '../../../app/navigation/backParent';
import { documentGutterClassName } from '../../../shared/document-reading/DocumentReadingColumns';
import { useSessionReturn } from '../../sessions';
import { useDocumentsApi } from '../useDocumentsApi';
import { DocumentRouteGuard } from '../editor/DocumentRouteGuard';
import { useDocumentEditor } from '../editor/DocumentEditorProvider';
import { documentHeaderModel } from '../editor/documentHeaderModel';
import { documentRootActions, type DocumentTreeController } from '../explorer/documentRootActions';
import { documentTreeKeys } from '../read-model/queries';
import { DocumentTabStrip, documentTabsScope } from '../tabs/DocumentTabStrip';
import { DocumentTabsProvider, useDocumentTabs } from '../tabs/DocumentTabsProvider';
import { DocumentPane } from './DocumentPane';
import { DocumentsEmptyState } from './DocumentsEmptyState';
import { DocumentsIdleRailHeader } from './DocumentsIdleRailHeader';
import {
  DocumentsTreeActionsContext,
  assignTypeFor,
  type DocumentsTreeActions,
} from './DocumentsTreeActions';
import { DocumentsTreePanel } from './DocumentsTreePanel';
import { startDocument } from './startDocument';
import { useDocumentOpening } from './useDocumentOpening';
import { useDocumentTreeOperations } from './useDocumentTreeOperations';

/**
 * The Documents workspace of one specification: the tree in Primary and the open document in
 * Secondary. `DocumentsLayout` renders it for both `documents` and `documents/$documentId`, so a
 * document switch changes only `documentId`; the tree and everything it holds stay mounted.
 */
export function DocumentsWorkspace({
  specId,
  documentId,
}: {
  specId: string;
  documentId?: string;
}) {
  return (
    <AppWorkspaceProvider scopeKey={specId}>
      <DocumentTabsProvider specId={specId} documentId={documentId}>
        <Workspace specId={specId} documentId={documentId} />
      </DocumentTabsProvider>
    </AppWorkspaceProvider>
  );
}

function Workspace({ specId, documentId }: { specId: string; documentId?: string }) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(t('specification.viewDocuments'));
  const navigate = useNavigate();
  const router = useRouter();
  const { api: documentsApi } = useDocumentsApi();
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const secondary = useSecondaryNavigation();
  const [treeReturn, setTreeReturn] = useState<{ specId: string; documentId?: string }>();
  const tree = useQuery({
    queryKey: documentTreeKeys.tree(specId),
    queryFn: ({ signal }) => documentsApi.documentTree(specId, signal),
  });
  const editor = useDocumentEditor();
  const tabs = useDocumentTabs();
  // The Session the user came from (Context's Documents row), so the way back exists even while no
  // document is open; an open document shows the same link in its own pane.
  const sessionReturn = useSessionReturn(specId);
  const collection = useApplicationCollection();
  // The stacked document's parent: the Overview it was promoted from (this visit's router state),
  // else the Documents list (the tree under it), a deep link included.
  const returnTo = useRouterState({
    select: (routerState) => routerState.location.state.specflowDocumentReturnTo,
  });
  const backParent = documentBackParent({ returnTo, sessionReturn: Boolean(sessionReturn) });
  // Back to the Overview: a step back in history when the previous entry is that Overview visit
  // (it returns as it was left, at its scroll, also after a reload), else a navigation (a deep
  // link, or a document tab opened since, which pushed an entry) whose Overview focuses its title.
  const backToOverview = () => {
    const state = router.state.location.state;
    if (
      backByHistory({
        parentIndex: state.specflowDocumentReturnIndex,
        currentIndex: state.__TSR_index,
      })
    ) {
      router.history.back();

      return;
    }

    void navigate({
      ...specificationParentTarget('overview', specId, collection),
      state: { specflowFocusTitle: true },
    });
  };

  const [demoNotice, setDemoNotice] = useState(false);
  const treeController = useRef<DocumentTreeController>(null);
  useEffect(() => {
    if (!treeReturn) {
      return;
    }

    if (treeReturn.specId !== specId || treeReturn.documentId !== documentId || supportsSplit) {
      setTreeReturn(undefined);

      return;
    }

    if (secondary.isOpen) {
      return;
    }

    // Close may resolve before React commits Primary's interactive DOM. Observe that commit first.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const alreadyFocused =
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !active.closest('[inert], [aria-hidden="true"]') &&
        active.getClientRects().length > 0;
      if (!alreadyFocused) {
        treeController.current?.focusAfterReturn(treeReturn.documentId);
      }

      setTreeReturn(undefined);
    });

    return () => cancelAnimationFrame(frame);
  }, [treeReturn, specId, documentId, supportsSplit, secondary.isOpen]);
  const treeHeadingRef = useRef<HTMLHeadingElement>(null);
  // Stable: the callbacks read the controller only when the user acts.
  const [treeActions] = useState<DocumentsTreeActions>(() => ({
    assignType: (id) => treeController.current?.assignType(id),
    removeRegistration: (id) => treeController.current?.removeRegistration(id),
  }));
  const requestRef = useRef<(() => Promise<boolean>) | null>(null);
  const commitRef = useRef<(() => void) | null>(null);
  const takeDiscardedRef = useRef<(() => string[]) | null>(null);
  const operations = useDocumentTreeOperations({ specId });
  const authoring = useDocumentAuthoring(operations);
  const retype = useDocumentRetype(operations);
  const opening = useDocumentOpening({ specId, documentId, requestRef, commitRef });
  const documentHeader = documentHeaderModel(editor, t, {
    onCloseTab: documentId ? () => void tabs.requestClose(documentId) : undefined,
    onCloseAll: tabs.tabs.length > 0 ? () => opening.closeAll() : undefined,
    onAssignType: assignTypeFor(treeActions, tree.data, documentId),
  });
  // Decide once when the tree and layout are known. Closing a tab or resizing the tree after
  // entering on a stacked layout must not open the main document.
  const startDecided = useRef(false);
  const { show } = tabs;
  const openTabCount = tabs.tabs.length;
  useEffect(() => {
    if (startDecided.current || !tree.data || !measured) {
      return;
    }

    startDecided.current = true;
    const start = startDocument({
      tree: tree.data,
      documentId,
      openTabs: openTabCount,
      supportsSplit,
    });
    if (start) {
      void show(start, { replace: true });
    }
  }, [tree.data, measured, supportsSplit, documentId, openTabCount, show]);
  const rootActions = documentRootActions(
    treeController,
    tree.data?.capabilities,
    operations.busy,
    t,
  );
  const pane = documentId ? (
    <div
      role="tabpanel"
      id={getItemTabPanelId(documentTabsScope, documentId)}
      aria-labelledby={getItemTabId(documentTabsScope, documentId)}
      className="h-full min-h-0 w-full"
    >
      <DocumentPane data={{ specId, documentId }} />
    </div>
  ) : (
    <>
      {sessionReturn && supportsSplit && (
        <div className={`shrink-0 py-3 ${documentGutterClassName}`}>
          <ApplicationSessionBack
            specId={specId}
            sessionId={sessionReturn}
            collection={collection}
          />
        </div>
      )}
      <DocumentsEmptyState
        // The start actions the Specification allows; a running operation only disables them.
        actions={rootActions.filter((action) => {
          const capabilities = tree.data?.capabilities;
          if (action.id === 'documents-new-file') {
            return capabilities?.createFile.available === true;
          }

          if (action.id === 'documents-upload') {
            return capabilities?.import.available === true;
          }

          return false;
        })}
      />
    </>
  );

  return (
    <DocumentTypeContext.Provider value={retype}>
      <DocumentAuthoringContext.Provider value={authoring}>
        <DocumentsTreeActionsContext.Provider value={treeActions}>
          <DocumentRouteGuard
            specId={specId}
            requestRef={requestRef}
            commitRef={commitRef}
            takeDiscardedRef={takeDiscardedRef}
            fallbackFocusRef={treeHeadingRef}
          />
          <AppWorkspace
            scroll={supportsSplit ? 'content' : 'workspace'}
            fit="available"
            // The tree stops growing at 360 px; the document gets the rest on wide screens.
            primaryMaxPx={360}
            split="secondary"
            stackedRootBack={
              backParent === 'overview'
                ? backToOverview
                : () => {
                    void secondary.close().then((closed) => {
                      if (closed) {
                        setTreeReturn({ specId, documentId });
                      }
                    });
                  }
            }
            labels={{
              ...workspaceLabels,
              backToPrimary: t('navigation.backTo', { parent: t(backParentTitleKey[backParent]) }),
              closeSecondary: t('documents.closeDocument'),
            }}
          >
            <AppWorkspace.Primary
              header={applicationLocationHeader({
                title: t('specification.viewDocuments'),
                view: 'documents',
                specId,
                actions: [
                  ...rootActions,
                  // What the demo emulates; a project Runtime has nothing to explain here.
                  ...(documentsApi.emulated
                    ? [
                        {
                          id: 'demo-scope',
                          label: t('documents.demo.title'),
                          icon: 'info' as const,
                          onPress: () => setDemoNotice(true),
                        },
                      ]
                    : []),
                ],
              })}
            >
              <DocumentsTreePanel
                headingRef={treeHeadingRef}
                specId={specId}
                documentId={documentId}
                controllerRef={treeController}
                operations={operations}
                requestRef={requestRef}
                takeDiscardedRef={takeDiscardedRef}
                onSelect={opening.select}
              />
            </AppWorkspace.Primary>
            {documentId || tabs.tabs.length > 0 ? (
              <AppWorkspace.Secondary
                open
                // The region's close closes every tab, asking once about the unsaved documents.
                onOpenChange={(next) => {
                  if (!next) {
                    opening.closeAll();
                  }
                }}
                // The Session's editor-tab rail; the stacked document keeps its own 56px header.
                headerVariant="tab-rail"
                header={
                  <WorkspaceHeader
                    actions={documentHeader.actions}
                    menu="complete"
                    labels={{
                      moreActions: t('common.moreActions'),
                      menuActions: t('documents.menuActions'),
                      menuDisplay: t('documents.menuDisplay'),
                    }}
                    headingLevel={2}
                    // The tab label: the file name, also for a missing (dangling) document.
                    title={
                      tabs.tabs.find((tab) => tab.id === documentId)?.label ??
                      t('specification.documentPreviewTitle')
                    }
                    identityContent={<DocumentTabStrip density="rail" />}
                    tabRail
                  />
                }
              >
                {pane}
              </AppWorkspace.Secondary>
            ) : supportsSplit ? (
              // Idle placeholder: not dismissible, so closing it cannot bring back a full-width list.
              <AppWorkspace.Secondary
                headerVariant="tab-rail"
                header={<DocumentsIdleRailHeader title={t('specification.documentPreviewTitle')} />}
              >
                {pane}
              </AppWorkspace.Secondary>
            ) : null}
          </AppWorkspace>
          <Dialog open={demoNotice} onOpenChange={setDemoNotice}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('documents.demo.title')}</DialogTitle>
              </DialogHeader>
              <DialogBody>{t('documents.demo.body')}</DialogBody>
            </DialogContent>
          </Dialog>
        </DocumentsTreeActionsContext.Provider>
      </DocumentAuthoringContext.Provider>
    </DocumentTypeContext.Provider>
  );
}
