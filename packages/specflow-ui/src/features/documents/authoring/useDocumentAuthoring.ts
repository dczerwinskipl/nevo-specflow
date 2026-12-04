import { createContext, useState } from 'react';
import type { DocumentOperation } from '../explorer/operationTypes';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import { writeRetention } from '../writeRetention';

/** Workspace lifetime: a tab change cannot lose an uncertain declaration or its exact request. */
export function useDocumentAuthoring(
  operations: DocumentTreeOperations,
  openDocument?: (id: string) => void,
) {
  const [state, setState] = useState<{
    documentId?: string;
    request?: DocumentOperation;
    error?: unknown;
    running: boolean;
  }>({ running: false });

  const run = async (request: DocumentOperation) => {
    setState({ documentId: request.documentId, request, running: true });
    operations.setBusy(true);
    try {
      await operations.operate(request);
      setState({ documentId: request.documentId, running: false });
      operations.setBusy(false);
    } catch (error) {
      const retained = writeRetention(error) !== undefined;
      setState({
        documentId: request.documentId,
        ...(retained ? { request } : {}),
        error,
        running: false,
      });
      operations.setBusy(retained);
      if (!retained) {
        void operations.refresh().catch(() => undefined);
      }
    }
  };

  return {
    ...state,
    locked: operations.busy,
    run,
    resume: () => (state.request ? run(state.request) : Promise.resolve()),
    openPending: () => {
      if (state.documentId) {
        openDocument?.(state.documentId);
      }
    },
  };
}

export const DocumentAuthoringContext = createContext<ReturnType<
  typeof useDocumentAuthoring
> | null>(null);
