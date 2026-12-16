import { createContext, useState } from 'react';
import type { DocumentOperation } from '../explorer/operationTypes';
import { writeRetention } from '../writeRetention';

export interface DocumentRetypeOperations {
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly operate: (request: DocumentOperation) => Promise<unknown>;
  readonly refresh: () => Promise<unknown>;
}

/** Workspace lifetime: a tab change cannot lose an uncertain retype request or its exact body. */
export function useDocumentRetype(operations: DocumentRetypeOperations) {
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
  };
}

export const DocumentTypeContext = createContext<ReturnType<typeof useDocumentRetype> | null>(null);
